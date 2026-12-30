// The simulation world: owns terrain, units, projectiles, smoke and runs the fixed-step update.
// Has no knowledge of rendering. Renderer/UI read its state and consume `events`.
import { Terrain } from '../terrain/terrain';
import { PathFinder } from '../terrain/pathfind';
import { Rng } from '../core/rng';
import { Operation } from './operations';
import { updateGates } from './gates';
import { Unit, type Soldier } from './unit';
import { UNIT_TYPES } from '../data/units';
import { SpatialHash } from './spatial';
import { SmokeField } from './smoke';
import { updateMovement, countFoes } from './movement';
import { updateFire } from './combat';
import { updateArtillery, updateProjectiles, type Projectile } from './artillery';
import { updateMelee } from './melee';
import { updateMorale, onSoldierKilled } from './morale';
import { updateUnitAI } from './unitAI';
import { CommandPost } from './command';
import { updateInitiative } from './initiative';
import { updatePurpose } from './purpose';
import { updateAfterCharge } from './aftercharge';
import { Scouts } from './scouts';
import { raiseDust, Viewshed } from './sight';
import { updateVisibility } from './visibility';
import { DAY, goingTable, aiFlares, STAR_SHELLS, FLARE_LIFE, FLARE_R, type Conditions, type Flare } from './conditions';
import { Objectives } from './objectives';
import { initSupply, updateSupply } from './supply';
import { Rear, updateThirst, updateDrivers } from './rear';
import { updateAbatis } from './abatis';
import { updateOccupation } from './occupy';
import { EnemyAI } from '../ai/enemyAI';
import type { ScenarioDef, MapResult, Zone } from '../scenario/types';
import { zonesCentre } from '../scenario/types';
import { otherSide } from '../scenario/types';
import type { Side } from '../data/units';

export type EventType = 'command' | 'shot' | 'volley' | 'cannon' | 'burst' | 'impact' | 'dust' | 'charge' | 'death' | 'melee' | 'hit' | 'collapse';
export interface GameEvent {
  type: EventType; x: number; y: number; z: number;
  dx?: number; dz?: number; side?: Side; n?: number; shell?: string; big?: boolean;
  /** shot: fired from a jezail or matchlock (its own sound); charge, command: the player can see the unit */
  old?: boolean; seen?: boolean;
}
export interface Message { text: string; side: Side | 'neutral'; t: number; }

export const SIM_DT = 1 / 30;

/** share of casualties killed outright, by cause (interpretation: period returns ran about 1:3 killed to wounded
 *  for fire; close combat and round shot killed more) */
const KILL_SHARE: Record<string, number> = { fire: 0.25, shell: 0.3, shrapnel: 0.25, case: 0.35, roundshot: 0.55, heat: 0.1, melee: 0.5, charge: 0.45, bayonet: 0.5 };

export class World {
  /** time of day and weather */
  cond: Conditions;
  /** light balls burning over the field */
  flares: Flare[] = [];
  lastAiFlare?: number;
  time = 0;
  tick = 0;
  terrain: Terrain;
  map: MapResult;
  pf: PathFinder;
  hash: SpatialHash;
  units: Unit[] = [];
  rng = new Rng(4242);
  /** for what is only seen, so that the settings do not change the luck of the battle */
  rng2 = new Rng(99);
  /** realism settings (ui/realism.ts), off unless the page turns them on: orders carried by messenger, and sight only
   *  as far as the player's men can see */
  realism = { couriers: false, sight: false };
  /** the player's orders on their way to his units */
  cmd: CommandPost = new CommandPost(this);
  /** mules, water and the wounded (sim/rear.ts) */
  rearward: Rear = new Rear(this);
  private shed?: Viewshed;
  /** the ground the player's men can see, when sight is limited to it */
  get viewshed(): Viewshed | null { if (!this.realism.sight) return null; if (!this.shed) { this.shed = new Viewshed(this); this.shed.update(true); } return this.shed; }
  smoke: SmokeField;
  projectiles: Projectile[] = [];
  events: GameEvent[] = [];
  messages: Message[] = [];
  objectives: Objectives;
  /** convoy / relief / rearguard aims (sim/operations.ts) */
  op?: Operation;
  ai: EnemyAI;
  /** the player's own army under the same army AI, while he rides the field and leaves the command to it */
  ownAI: EnemyAI;
  autoCommand = false;
  playerSide: Side;
  result: { winner: Side; reason: string } | null = null;
  /** set when units join the battle mid-way, so the interface can add their cards */
  rosterChanged = false;
  /** casualties by side and cause, for tuning and the end screen */
  casualties: Record<string, Record<string, number>> = { british: {}, french: {} };
  /** key events for the after-action report (not limited by visibility) */
  chronicle: { t: number; side: Side; kind: 'broke' | 'destroyed' | 'officer' | 'commander' | 'objective' | 'dry' | 'left' | 'arrived' | 'standard' | 'plunder' | 'falter' | 'gaveway' | 'pressed' | 'fellback' | 'misread'; unit?: string; text: string; reasons?: string[] }[] = [];
  note(side: Side, kind: World['chronicle'][number]['kind'], text: string, unit?: string, reasons?: string[]) { if (this.phase === 'battle' && this.chronicle.length < 400) this.chronicle.push({ t: this.time, side, kind, unit, text, reasons }); }
  /** reserve small-arms ammunition per side (rounds) */
  reserve: Record<Side, number> = { british: 0, french: 0 };
  /** 'deploy': units may be placed freely inside their zone; no combat. 'battle': normal play. */
  phase: 'deploy' | 'battle' = 'deploy';
  zones: Record<Side, Zone[]>;
  /** scouts sent out before the battle, and what they report */
  scouts!: Scouts;
  private losCache = new Map<number, { t: number; v: number }>();

  constructor(public scenario: ScenarioDef) {
    this.map = scenario.buildMap();
    this.terrain = this.map.terrain;
    this.playerSide = scenario.playerSide;
    this.cond = scenario.conditions ?? DAY;
    // snow means winter: the grain is in and the green crops lie under the snow (vineyards' ridges stand all year)
    if (this.cond.weather === 'snow') this.terrain.winterFields();
    this.pf = new PathFinder(this.terrain);
    this.pf.prebuild();
    this.hash = new SpatialHash(this.terrain.minX, this.terrain.minZ, this.terrain.width, this.terrain.depth);
    this.smoke = new SmokeField(this.terrain, scenario.wind);
    this.terrain.going = goingTable(this.cond);
    const rng = new Rng(77);
    this.zones = scenario.deployZones(this.map);
    const spB = scenario.forces.british(this.map), spA = scenario.forces.french(this.map);
    for (const sp of [...spB, ...spA]) {
      if (sp.seekHigh) {
        let best = { x: sp.x, z: sp.z, h: -1e9 };
        for (let k = 0; k < 60; k++) {
          const a = k * 2.4, r = sp.seekHigh * Math.sqrt(k / 60);
          const x = sp.x + Math.cos(a) * r, z = sp.z + Math.sin(a) * r;
          if (!this.terrain.passable(x, z, 'hillfoot') || !this.pf.isPassable(x, z, UNIT_TYPES[sp.type]?.mobility ?? 'hillfoot')) continue;
          const h = this.terrain.heightAt(x, z);
          if (h > best.h) best = { x, z, h };
        }
        sp.x = best.x; sp.z = best.z;
      }
      // never start a unit inside a lone qala: step it out past the walls
      for (const q of this.terrain.qalas) {
        const dx = sp.x - q.x, dz = sp.z - q.z, d = Math.hypot(dx, dz);
        if (d < q.r + 12) { const k = (q.r + 14) / Math.max(1, d); sp.x = q.x + (d < 1 ? 0 : dx * k); sp.z = q.z + (d < 1 ? q.r + 14 : dz * k); }
      }
      const mob = UNIT_TYPES[sp.type]?.mobility ?? 'foot', dug = sp.formation === 'deployed' || UNIT_TYPES[sp.type]?.defaultFormation === 'deployed';
      if (!dug && (mob === 'mounted' || mob === 'guns' || scenario.campaign)) {
        // (a campaign battle is placed by rule, so its foot also keeps off cut-off ledges)
        // horse and field guns start on the open battlefield, never on a ledge or hilltop they cannot ride off
        let p = this.pf.nearestMain(sp.x, sp.z, mob);
        // (a campaign body moved off a ledge must not land on another body of its side: 2026-12-20, Kotal defile)
        const side = spB.includes(sp) ? "british" : 'french', crowded = (q: { x: number; z: number }) => this.units.some(o => o.side === side && Math.hypot(o.ax - q.x, o.az - q.z) < 30);
        if (scenario.campaign && crowded(p)) {
          const p0 = p;
          search: for (const lim of [mob === 'hillfoot' ? 0.7 : 0.45, 9]) for (let r = 8; r < 240; r += 8) for (let k = 0, n = Math.max(8, Math.round(r * 0.8)); k < n; k++) {
            const a = k / n * Math.PI * 2, c = this.pf.nearestMain(p0.x + Math.cos(a) * r, p0.z + Math.sin(a) * r, mob);
            if (Math.hypot(c.x - p0.x - Math.cos(a) * r, c.z - p0.z - Math.sin(a) * r) < 6 && !crowded(c) && this.terrain.slopeAt(c.x, c.z) <= lim) { p = c; break search; }
          }
        }
        sp.x = p.x; sp.z = p.z;
      } else if ((!this.terrain.passable(sp.x, sp.z, mob) || (scenario.campaign && !this.pf.isPassable(sp.x, sp.z, mob))) && !dug) {
        // (a campaign battle, placed by rule rather than by hand, also keeps off cells its routes cannot use)
        const p = this.pf.nearestPassable(sp.x, sp.z, mob);
        sp.x = p.x; sp.z = p.z;
      }
      const u = new Unit(sp, rng);
      u.ai.home = { x: sp.x, z: sp.z, facing: sp.facing };
      if (sp.occupy) u.occupy = true;
      if (sp.arriveT) { u.ai.pending = true; u.ai.dueT = sp.arriveT; u.ai.entry = { x: sp.x, z: sp.z, facing: sp.facing }; u.ai.arriveAt = sp.arriveAt; u.removed = true; }
      this.units.push(u);
    }
    // a campaign battle's zones are drawn round where the bodies were meant to stand: take in where they ended up
    if (scenario.campaign) for (const u of this.units) {
      if (this.inZone(u.side, u.ax, u.az)) continue;
      // stretch the nearest of the side's zones (a detached picquet has its own)
      const dz = (q: Zone) => Math.hypot(Math.max(q.x0 - u.ax, 0, u.ax - q.x1), Math.max(q.z0 - u.az, 0, u.az - q.z1));
      const z = this.zones[u.side].reduce<Zone | undefined>((b, q) => !b || dz(q) < dz(b) ? q : b, undefined);
      if (z) { z.x0 = Math.min(z.x0, u.ax - 40); z.x1 = Math.max(z.x1, u.ax + 40); z.z0 = Math.min(z.z0, u.az - 40); z.z1 = Math.max(z.z1, u.az + 40); }
    }
    // British guns carry a few star shells into a fight in the dark
    if (this.cond.light === 'dusk' || this.cond.light === 'night') for (const u of this.units) if (u.art && u.side === 'british') u.starShells = STAR_SHELLS;
    this.hash.register(this.units);
    for (const u of this.units) this.updateHeights(u);
    this.objectives = new Objectives(this, scenario.objectives(this.map));
    if (scenario.op) this.op = new Operation(this);
    this.ai = new EnemyAI(this, otherSide(this.playerSide));
    this.ownAI = new EnemyAI(this, this.playerSide);
    this.scouts = new Scouts(this);
    if (scenario.noDeployment) this.beginBattle();
  }

  private rearV: Partial<Record<Side, { x: number; z: number }>> = {};
  /** unit vector pointing to this side's own rear: from the enemy's deployment zones towards its own.
   *  (Before 2026-11-18 the British rear was always +z and the Afghan -z, so with random deployment
   *  routing and retiring units could run towards the enemy's end of the field.) */
  rear(side: Side) {
    const c = this.rearV[side];
    if (c) return c;
    const a = zonesCentre(this.zones[side]), b = zonesCentre(this.zones[otherSide(side)]);
    let dx = a.x - b.x, dz = a.z - b.z; const L = Math.hypot(dx, dz);
    if (L < 1) { dx = 0; dz = side === 'british' ? 1 : -1; } else { dx /= L; dz /= L; }
    return (this.rearV[side] = { x: dx, z: dz });
  }
  /** the facing of a unit looking towards the enemy's end of the field */
  frontYaw(side: Side) { const r = this.rear(side); return Math.atan2(-r.x, -r.z); }
  /** distance from (x, z) to the map edge behind this side, measured along its rear direction */
  toRearEdge(side: Side, x: number, z: number) {
    const r = this.rear(side), t = this.terrain;
    let d = Infinity;
    if (r.x > 1e-3) d = Math.min(d, (-t.minX - x) / r.x); else if (r.x < -1e-3) d = Math.min(d, (t.minX - x) / r.x);
    if (r.z > 1e-3) d = Math.min(d, (-t.minZ - z) / r.z); else if (r.z < -1e-3) d = Math.min(d, (t.minZ - z) / r.z);
    return d;
  }

  /** where a unit may be placed in deployment: its side's zones; in a rearguard an outpost only shifts within 80 m
   *  of its post and the main body stays in the camp (the first zone), so no one is spirited across the map */
  deployOk(u: Unit, x: number, z: number) {
    if (u.ai.stranded) return false;
    if (this.scenario.op?.kind === 'rearguard' && !this.scenario.op.stand && u.side === 'british') {
      if (u.opTag === 'outpost') { const h = u.ai.home as { x: number; z: number }; return Math.hypot(x - h.x, z - h.z) < 80; }
      const z0 = this.zones.british[0]; return !!z0 && x >= z0.x0 && x <= z0.x1 && z >= z0.z0 && z <= z0.z1;
    }
    if ((this.scenario.campaign || (this.scenario.op?.stand && u.side === 'british')) && this.zones[u.side].length > 1 && u.ai.home) {
      // a campaign battle with a detached post, or a line of battle with its baggage behind it: each body stays in the zone it started in
      const h = u.ai.home as { x: number; z: number }, inz = (q: Zone, px: number, pz: number) => px >= q.x0 && px <= q.x1 && pz >= q.z0 && pz <= q.z1;
      return this.zones[u.side].some(q => inz(q, h.x, h.z) && inz(q, x, z));
    }
    return this.inZone(u.side, x, z);
  }
  /** a defender standing inside the place that is being stormed: its walls let the enemy in only a few at a time */
  strongpoint(u: Unit) {
    const s = this.scenario.storm;
    return !!s && u.side !== this.scenario.victory.attacker && u.def.category === 'infantry' && !u.isRouting && Math.hypot(u.cx - s.yard.x, u.cz - s.yard.z) < 36;
  }
  /** locked in close combat, so that nobody fires: not a garrison with only a few men at the gate hand to hand */
  locked(u: Unit) { return u.inMelee && !(this.strongpoint(u) && u.contacts < u.alive * 0.35); }
  inZone(side: Side, x: number, z: number) { return this.zones[side].some(z0 => x >= z0.x0 && x <= z0.x1 && z >= z0.z0 && z <= z0.z1); }

  /** units that come up during the battle (UnitSpawn.arriveT) */
  private arrivals() {
    if (this.phase !== 'battle' || this.tick % 30 !== 7) return;
    for (const u of this.units) {
      if (!u.ai.pending || this.time < u.ai.dueT) continue;
      const e = u.ai.entry as { x: number; z: number; facing: number };
      u.ai.pending = false; u.removed = false; u.teleport(e.x, e.z, e.facing); u.ai.arrived = true; u.shock = 0; // (they did not see what happened before they came)
      this.objectives.startStrength[u.side] += u.startMen; this.rosterChanged = true;
      const at = u.ai.arriveAt as { x: number; z: number } | undefined;
      if (at) { u.ai.home = { x: at.x, z: at.z, facing: e.facing }; if (u.side !== this.playerSide || this.autoCommand) { u.occupy = true; u.orderMove(at.x, at.z, e.facing, true); } }
      if (u.side === this.playerSide) this.message(`${u.short} (${u.alive} men) ${u.short.endsWith('s') ? 'have' : 'has'} come up`, u.side); else if (u.spotted[this.playerSide]) this.message('Fresh enemy troops are coming up', u.side);
      this.note(u.side, 'arrived', `${u.short} came up`, u.short);
    }
  }

  /** end the deployment phase and start the clock */
  beginBattle() {
    if (this.phase === 'battle') return;
    this.scouts.go(); // (any placed but not yet sent)
    this.phase = 'battle';
    for (const u of this.units) u.planning = false;
    this.losCache.clear();
    this.time = 0; this.tick = 0;
    this.objectives.recountStart();
    initSupply(this);
    this.rearward.begin();
    this.message('The battle begins', 'neutral');
  }

  /** a gun of this unit fires a light ball over (x, z): it bursts after its flight and burns 40 s */
  fireFlare(u: Unit, x: number, z: number): boolean {
    if (!u.art || (u.starShells ?? 0) <= 0 || u.deployState !== 'deployed' || this.phase !== 'battle') return false;
    u.starShells!--;
    const t0 = this.time + Math.min(6, 1 + Math.hypot(x - u.cx, z - u.cz) / 260);
    this.flares.push({ x, z, t0, until: t0 + FLARE_LIFE, r: FLARE_R });
    this.emit({ type: 'cannon', x: u.cx, y: u.cy, z: u.cz, side: u.side });
    if (this.flares.length > 12) this.flares.shift();
    return true;
  }
  emit(e: GameEvent) { if (this.events.length < 4000) this.events.push(e); }
  message(text: string, side: Side | 'neutral' = 'neutral') { this.messages.push({ text, side, t: this.time }); if (this.messages.length > 60) this.messages.shift(); }

  unitsOf(side: Side) { return this.units.filter(u => u.side === side && !u.removed); }
  enemiesOf(u: Unit) { return this.units.filter(e => e.side !== u.side && !e.removed && e.alive > 0 && !e.ai.stranded); }

  eyeHeight(u: Unit) { return u.def.category === 'cavalry' || u.def.category === 'hq' ? 2.6 : 1.6; }

  /**
   * Men of an occupying unit stand at their chosen spots on walls and behind cover; they fire (and are seen)
   * over the parapet, so their eye or head is raised above any wall they stand at.
   */
  private occSpots(u: Unit, towardX: number, towardZ: number, n: number): { x: number; z: number }[] | null {
    if (!u.occupying) return null;
    const occ = u.ai.occ as { x: number; z: number }[] | undefined;
    if (!occ || !occ.length) return null;
    return occ.slice().sort((p, q) => Math.hypot(p.x - towardX, p.z - towardZ) - Math.hypot(q.x - towardX, q.z - towardZ)).slice(0, n);
  }

  /**
   * For the sight-line indicator: where the view from unit `a` toward a point (at a man's height there)
   * is blocked, as a fraction of the way; also returns the observer's eye position.
   */
  sightLine(a: Unit, x: number, z: number, h = 1.4): { ox: number; oy: number; oz: number; reach: number } {
    const t = this.terrain, eye = this.eyeHeight(a) + 0.4;
    const occ = this.occSpots(a, x, z, 1);
    const o = occ ? { x: occ[0].x, z: occ[0].z, y: t.heightAt(occ[0].x, occ[0].z) + Math.max(eye, t.topNear(occ[0].x, occ[0].z) + 0.5) }
      : { x: a.cx, z: a.cz, y: t.heightAt(a.cx, a.cz) + eye };
    return { ox: o.x, oy: o.y, oz: o.z, reach: t.sightReach(o.x, o.y, o.z, x, t.heightAt(x, z) + h, z, this.smoke) };
  }

  /** fraction (0..1) of target unit visible from observer, cached for 0.5 s */
  losFraction(a: Unit, b: Unit): number {
    const key = a.id * 4096 + b.id;
    const c = this.losCache.get(key);
    if (c && this.time - c.t < 0.5) return c.v;
    const t = this.terrain;
    const eye = this.eyeHeight(a) + 0.4;
    // observers: the unit's centre, or for a garrison the men at the loopholes nearest the target
    const occA = this.occSpots(a, b.cx, b.cz, 3);
    const obs = occA
      ? occA.map(p => ({ x: p.x, z: p.z, y: t.heightAt(p.x, p.z) + Math.max(eye, t.topNear(p.x, p.z) + 0.5) }))
      : [{ x: a.cx, z: a.cz, y: t.heightAt(a.cx, a.cz) + eye }];
    const tgtH = b.def.category === 'cavalry' ? 2.2 : b.alive && b.soldiers.some(s => s.kneel) ? 0.9 : 1.4;
    // target points: the centre and two extreme soldiers, or for a garrison the men showing over the wall
    let pts: { x: number; z: number; y: number }[];
    const occB = this.occSpots(b, a.cx, a.cz, 3);
    if (occB) pts = occB.map(p => ({ x: p.x, z: p.z, y: t.heightAt(p.x, p.z) + Math.max(tgtH, t.topNear(p.x, p.z) + 0.35) }));
    else {
      let left: Soldier | null = null, right: Soldier | null = null, lmin = Infinity, rmax = -Infinity;
      const c0 = Math.cos(b.facing), s0 = Math.sin(b.facing);
      for (const s of b.soldiers) {
        if (!s.alive || s.kind === 'gun') continue;
        const lx = (s.x - b.cx) * c0 - (s.z - b.cz) * s0;
        if (lx < lmin) { lmin = lx; left = s; }
        if (lx > rmax) { rmax = lx; right = s; }
      }
      const xz: [number, number][] = [[b.cx, b.cz]];
      if (left) xz.push([left.x, left.z]);
      if (right) xz.push([right.x, right.z]);
      pts = xz.map(([x, z]) => ({ x, z, y: t.heightAt(x, z) + tgtH }));
    }
    let v = 0;
    for (const p of pts) {
      let best = 0;
      for (const o of obs) { best = Math.max(best, t.los(o.x, o.y, o.z, p.x, p.y, p.z, this.smoke)); if (best > 0.95) break; }
      v += best;
    }
    v /= pts.length;
    this.losCache.set(key, { t: this.time, v });
    return v;
  }

  private laneT = -9; private lanes: Partial<Record<Side, Uint8Array>> = {};
  /** cells of the route grid in front of this side's guns in action, where a body of men would be in their line of fire */
  gunLanes(side: Side): Uint8Array | null {
    if (this.time - this.laneT > 1 || this.time < this.laneT) {
      this.laneT = this.time; this.lanes = {};
      for (const g of this.units) {
        if (!g.art || g.removed || !g.alive || g.isRouting || g.deployState !== 'deployed' || g.fireMode === 'hold') continue;
        const t = g.groundTarget ?? (g.fireTarget && !g.fireTarget.removed && g.fireTarget.alive ? { x: g.fireTarget.cx, z: g.fireTarget.cz } : null);
        if (!t || (!g.groundTarget && (this.time < g.firedT || this.time - g.firedT > 45))) continue;
        const L = Math.hypot(t.x - g.cx, t.z - g.cz); if (L < 60) continue;
        const ux = (t.x - g.cx) / L, uz = (t.z - g.cz) / L, y0 = this.terrain.heightAt(g.cx, g.cz) + 1.5, y1 = this.terrain.heightAt(t.x, t.z) + 1.4, half = g.radius + 9;
        const m = this.lanes[g.side] ??= new Uint8Array(this.pf.gx * this.pf.gz);
        for (let d = -33; d < L + 140; d += 3) for (let k = -half; k <= half; k += 3) {
          const x = g.cx + ux * d - uz * k, z = g.cz + uz * d + ux * k;
          // (low ground: the shells go over the men's heads; 2: among the guns, or round the target and behind it, where nobody
          // should pass for choice)
          if (this.terrain.inBounds(x, z, 1) && y0 + (y1 - y0) * d / L - this.terrain.heightAt(x, z) < 3.8) { const c = this.pf.cell(x, z); if (d > 2 && d < L - 45) m[c] = 1; else m[c] ||= 2; }
        }
      }
    }
    return this.lanes[side] ?? null;
  }
  /** in front of our own guns while they fire? */
  inGunLane(side: Side, x: number, z: number) { const m = this.gunLanes(side); return !!m && m[this.pf.cell(x, z)] === 1; }

  private maskCache = new Map<number, { t: number; v: number; by: Unit | null }>();
  /**
   * Fraction of `a`'s frontage whose fire at `b` is blocked by its own side's troops standing in the way.
   * Men could fire over friends only from ground well above them (guns on a knoll, a firing line on a ridge).
   */
  fireMask(a: Unit, b: Unit): { v: number; by: Unit | null } {
    const key = a.id * 4096 + b.id;
    const c = this.maskCache.get(key);
    if (c && this.time - c.t < 0.5) return c;
    const dx = b.cx - a.cx, dz = b.cz - a.cz, R = Math.hypot(dx, dz);
    let v = 0, by: Unit | null = null;
    if (R > 1) {
      const ux = dx / R, uz = dz / R;
      const ra = Math.max(3, a.radius);
      // friendly bodies anywhere near the corridor of fire are candidates
      const cands: Unit[] = [];
      for (const f of this.units) {
        if (f === a || f.side !== a.side || f.removed || f.alive === 0) continue;
        const ox = f.cx - a.cx, oz = f.cz - a.cz;
        const along = ox * ux + oz * uz;
        if (along < -f.radius || along > R - 6 + f.radius) continue;
        if (Math.abs(ox * uz - oz * ux) > ra + f.radius + 4) continue;
        cands.push(f);
      }
      if (cands.length) {
        // trace rays from shooters spread along the firing line to the target
        const shooters = a.soldiers.filter(s => s.alive && s.kind !== 'gun');
        const ay = a.cy + 1.5, byy = b.cy + 1.4;
        const N = Math.min(7, shooters.length);
        let blocked = 0; const hits = new Map<Unit, number>();
        if (N) {
          shooters.sort((p, q) => (p.x * uz - p.z * ux) - (q.x * uz - q.z * ux));
          for (let k = 0; k < N; k++) {
            const sh = shooters[Math.floor((k + 0.5) * shooters.length / N)];
            const rx = b.cx - sh.x, rz = b.cz - sh.z, rl = Math.hypot(rx, rz) || 1;
            const vx = rx / rl, vz = rz / rl;
            let hitBy: Unit | null = null;
            for (const f of cands) {
              const head = f.def.category === 'cavalry' ? 2.6 : 1.8;
              for (const s of f.soldiers) {
                if (!s.alive || s.kind === 'gun') continue;
                const px = s.x - sh.x, pz = s.z - sh.z;
                const t = px * vx + pz * vz;
                if (t < 3 || t > rl - 6) continue;
                if (Math.abs(px * vz - pz * vx) > 1.1) continue;
                // can the shot pass over this man's head? (fire from well above him)
                const lineY = ay + (byy - ay) * t / rl;
                if (lineY - (f.cy + head) > 1.5) continue;
                hitBy = f; break;
              }
              if (hitBy) break;
            }
            if (hitBy) { blocked++; hits.set(hitBy, (hits.get(hitBy) ?? 0) + 1); }
          }
          v = blocked / N;
          let bn = 0; for (const [f, n] of hits) if (n > bn) { bn = n; by = f; }
        }
      }
    }
    const r = { t: this.time, v, by };
    this.maskCache.set(key, r);
    return r;
  }

  canSee(a: Unit, b: Unit) { return b.spotted[a.side] && this.losFraction(a, b) > 0.12; }

  updateHeights(u: Unit) {
    u.updateDerived();
    u.cy = this.terrain.heightAt(u.cx, u.cz);
  }

  /** of the casualties, the men killed outright (the rest wounded): for the end-of-battle report */
  killed: Record<Side, number> = { british: 0, french: 0 };

  killSoldier(u: Unit, s: Soldier, cause: string) {
    if (!s.alive || u.ai.stranded) return;
    s.alive = false; s.deathT = this.time; s.engaged = false;
    u.recentLoss += 1;
    this.casualties[u.side][cause] = (this.casualties[u.side][cause] ?? 0) + 1;
    // of the men hit, some are killed and more wounded (2026-12-08 review: about 1 in 4 killed by bullets among
    // drilled troops); blades, round shot and men cut down as they ran kill more often. Reported only.
    const share = (KILL_SHARE[cause] ?? 0.3) + (u.isRouting ? 0.2 : 0);
    if (this.rng.chance(share)) { this.killed[u.side]++; u.dead++; } else this.rearward.fell(u, s);
    u.ai.hitsRecent = (u.ai.hitsRecent ?? 0) + 1; // consumed by the interface for casualty pop-ups
    u.lastHitT = this.time;
    u.ai.closeRanks = true; // the ranks close up in a moment (see step), not at every man who falls
    onSoldierKilled(this, u, s, cause);
  }

  /** route-finding budget for the current step: spreads bursts of re-planning over several steps */
  pathBudget = 0;
  private pathT0 = 0;
  /** one route is always allowed per step; more only while this step has spent under ~4 ms on routes */
  routeAllowed(): boolean {
    if (this.pathBudget <= 0) return false;
    const now = performance.now();
    if (this.pathBudget === 3) this.pathT0 = now;
    else if (now - this.pathT0 > 4) { this.pathBudget = 0; return false; }
    this.pathBudget--; return true;
  }

  step() {
    this.pathBudget = 3;
    if (this.result) { this.time += SIM_DT; return; }
    if (this.phase === 'deploy') {
      for (const u of this.units) u.planning = u.side === this.playerSide;
      // enemies in true view from where the troops stand now (owner, 2026-12-27); the clock is stopped, so what was last seen is looked at afresh
      if (this.tick % 20 === 3) { this.losCache.clear(); updateVisibility(this); }
      // only cosmetic settling during deployment: men walk to their slots
      this.hash.rebuild();
      // formation changes and gun deployment ordered during setup take effect at once
      for (const u of this.units) { const coh = u.cohesion; u.tickTimers(600); u.cohesion = coh; updateMovement(this, u, SIM_DT); this.updateHeights(u); }
      if (this.tick++ % 15 === 5) updateOccupation(this);
      if (this.tick % 6 === 0) this.viewshed?.update();
      return;
    }
    const dt = SIM_DT;
    this.time += dt; this.tick++;
    this.hash.rebuild(); countFoes(this);
    for (const u of this.units) updateMovement(this, u, dt);
    this.cmd.update(dt); this.rearward.update(dt);
    if (this.tick % 15 === 0) { updateVisibility(this); for (const u of this.units) if (!u.removed) { updateUnitAI(this, u); updateInitiative(this, u); updatePurpose(this, u); updateAfterCharge(this, u); } }
    this.scouts.step(dt); if (this.tick % 60 === 41) this.scouts.update();
    if (this.realism.sight) { if (this.tick % 15 === 9) raiseDust(this); if (this.tick % 6 === 2) this.viewshed?.update(); }
    if (this.tick % 9 === 4) { this.ai.look(); if (this.autoCommand) this.ownAI.look(); }
    if (this.tick % 45 === 7) this.ai.update();
    if (this.autoCommand && this.phase === 'battle' && this.tick % 45 === 29) this.ownAI.update();
    if (this.tick % 60 === 13) aiFlares(this);
    for (const u of this.units) if (!u.removed && u.alive) { if (u.art) updateArtillery(this, u, dt); else updateFire(this, u, dt); }
    updateProjectiles(this, dt);
    updateMelee(this, dt);
    for (const u of this.units) if (!u.removed) updateMorale(this, u, dt);
    this.smoke.step(dt);
    for (const u of this.units) {
      // (tribesmen leave the gaps till a quarter of their places are empty: before 2026-12-23 every man lost
      // sent the whole band shuffling to new places)
      if (u.ai.closeRanks && u.loose && u.alive > u.slots.length * 0.75) u.ai.closeRanks = false;
      // losses: a moving body closes up at once; a halted one closes its ranks every 8 s at most
      if (u.ai.closeRanks && (u.speedNow > 0.2 || u.isRouting || this.time - (u.ai.closedT ?? -99) > 8)) u.ai.slotsDirty = true;
      if (u.ai.slotsDirty) { u.recomputeSlots(); u.ai.slotsDirty = false; u.ai.closeRanks = false; u.ai.closedT = this.time; }
      this.updateHeights(u);
    }
    this.objectives.update(dt);
    if (this.tick % 30 === 11) updateSupply(this);
    if (this.tick % 30 === 23) { updateThirst(this); updateDrivers(this); }
    if (this.tick % 30 === 17) updateAbatis(this);
    this.arrivals(); if (this.phase === 'battle' && this.tick % 30 === 11) updateGates(this);
    if (this.tick % 15 === 5) updateOccupation(this);
  }
}
