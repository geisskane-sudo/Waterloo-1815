// Unit (formation) model: state, soldiers, officers, orders and movement.
import type { Task } from './purpose';
import { OCCUPY_PROPS } from './formation';
import { UNIT_TYPES, carriesSword, type UnitTypeDef, type FormationType, type Side } from '../data/units';
import { FIREARMS, MELEE, ARTILLERY, type FirearmDef, type MeleeDef, type ArtilleryDef, type FireMode, type ShellType } from '../data/weapons';
import type { UnitSpawn, AIRole } from '../scenario/types';
import { layout, spacing, defaultFiles, FORMATION_PROPS, type Slot } from './formation';
import { angleDiff, clamp, wrapAngle, yawTo } from '../core/math';
import type { Rng } from '../core/rng';

export type MoraleState = 'steady' | 'shaken' | 'wavering' | 'broken' | 'routing';
/** posts of a gun's crew, from the gun (x to its right, z to the front, facing), the most needed first: at the muzzle
 *  the rammer (0) and the loader (1); 2 lays, 3 fires, 4 commands, 5 brings up the shells, the rest wait in rear.
 *  A breech-loader is served from behind: 0 works the breech screw. */
export const GUN_POSTS: Record<'muzzle' | 'breech', [number, number, number][]> = {
  muzzle: [[0.52, 1.36, -1.571], [-0.62, 1.4, 1.571], [-0.42, -1.05, 0.35], [1.2, -0.95, -0.95], [0.62, -2.75, 0], [-1.35, -4.2, 0], [-2.4, -5.2, 0.1], [1.7, -5, -0.1], [2.7, -5.4, 0], [-0.4, -6, 0]],
  breech: [[0.5, -0.98, -1.35], [-0.55, -1.2, 1.2], [-1.2, -0.6, 0.9], [1.3, -1.5, -0.7], [0.62, -2.75, 0], [-1.35, -4.2, 0], [-2.4, -5.2, 0.1], [1.7, -5, -0.1], [2.7, -5.4, 0], [-0.4, -6, 0]],
};
/** a team on the march, in metres: how far its leading pair is ahead of the unit's centre, and from one gun's leaders to the next */
export const TEAM = { lead: 6, gap: 16 };
/** a mountain gun's three mules (barrel, carriage, ammunition) on the march: from one mule to the next, and from gun to gun */
export const MULES = { file: 2.7, gap: 8.4 };

export type SoldierKind = 'man' | 'rider' | 'gun';

export interface Soldier {
  x: number; z: number; px: number; pz: number;
  yaw: number; pyaw: number;
  alive: boolean;
  officer: number;      // index into unit.officers, or -1
  kind: SoldierKind;
  deathT: number;
  phase: number;        // walk cycle phase
  speed: number;        // current speed m/s
  aimT: number;         // seconds remaining of firing pose
  kneel: boolean;
  slot: number;
  v: number;            // personal variation 0..1
  engaged: boolean;
  impactDone: boolean;
  meleeT: number;
  gunIndex: number;     // for crew: which gun they serve
  /** a waypoint on the unit's own route, while this man cannot walk straight to his place */
  via?: { x: number; z: number; n?: number; /** the way there goes over a high wall */ over?: boolean } | null;
  /** a full route back to his unit, for a man cut off from it (planned rarely, on the shared route budget) */
  route?: { x: number; z: number; over?: boolean }[]; routeI?: number; routeT?: number; plan?: boolean;
  /** number of the last point of his unit's track he reached (he only ever moves on along it) */
  trailN?: number;
  /** seconds pinned against a rock face (movement.ts): past a few he scrambles over it slowly */
  stuckT?: number;
  /** getting over a high wall (movement.ts): how far on, how long it takes, from where to where, how high */
  climb?: { t: number; T: number; x0: number; z0: number; x1: number; z1: number; h: number };
  /** where along the wall he came up to it, while he looks for room to climb */
  queueX?: number; queueD?: number;
  /** got into a spot no route crosses and could not walk out: he makes for the nearest good ground */
  astray?: boolean;
  /** the enemy he is making for in close combat, and how many are making for this man (movement.ts, pickFoe) */
  foe?: Soldier; foeT?: number; beset?: number;
  /** when he last stopped, out of a moving band, to fire (combat.ts) */
  haltT?: number;
  /** struck down by a shell, a round shot or case: where the blow came from and how hard (0–1); only the renderer uses it,
   *  to throw him (render/thrown.ts) */
  blast?: { x: number; z: number; k: number };
  /** carried off the field (sim/rear.ts): not drawn where he fell */
  gone?: boolean;
  /** armed with a sword (tulwar and shield) rather than a firearm: does not shoot, cuts harder in close combat */
  sword?: boolean;
}

export interface Officer {
  rank: string; name: string; role: 'commander' | 'subaltern';
  /** a campaign officer's reputation (campaign/leaders.ts), carried back to the march */
  trait?: string;
  leadership: number; competence: number; initiative: number; discipline: number; experience: number;
  alive: boolean; soldier: number;
}

export type OrderType = 'idle' | 'move' | 'attack' | 'withdraw';
export interface Order {
  type: OrderType;
  x: number; z: number;
  facing: number;
  target: Unit | null;
  run: boolean;
  charge: boolean;
  keepFacing: boolean;
  /** group marching pace carried with a queued order (0 = own pace) */
  cap?: number;
  /** attack orders given to a group: this unit's lateral offset (m) along the shared firing line */
  lateral?: number;
  /** a player's attack order: drilled troops on volleys halt and open fire at long range instead of closing in */
  longRange?: boolean;
  /** frontage (files) to take up on arrival, for a queued drag order */
  files?: number;
  /** a queued command carried out when the queue reaches it (Shift + key or order-bar button):
   *  form, fire, hold, occupy, deploy (guns), withdraw */
  act?: { cmd: string; arg?: string; task?: PlannedTask };
}
/** a purpose waiting its turn in the queue (sim/purpose.ts) */
export interface PlannedTask { kind: Task['kind']; x: number; z: number; unit?: Unit; group: Unit[] }

let NEXT_ID = 1;

export class Unit {
  id = NEXT_ID++;
  side: Side;
  def: UnitTypeDef;
  name: string; short: string; designation: string; fictional: boolean;
  firearm: FirearmDef | null; melee: MeleeDef; art: ArtilleryDef | null;
  soldiers: Soldier[] = [];
  officers: Officer[] = [];
  startMen: number;
  // anchor (front-centre of formation)
  ax: number; az: number; facing: number;
  formation: FormationType;
  pendingFormation: FormationType | null = null;
  formDelay = 0;
  files: number;
  slots: Slot[] = [];
  officerSlots: Slot[] = [];
  order: Order;
  path: { x: number; z: number }[] = [];
  pathIdx = 0;
  holdGround = false;
  fireMode: FireMode;
  // ammunition
  ammo: number; ammoMax: number;
  shells: Partial<Record<ShellType, number>> = {};
  shellType: ShellType = 'shrapnel';
  autoShell = true;
  deployState: 'deployed' | 'limbered' | 'deploying' | 'limbering' = 'deployed';
  deployTimer = 0;
  /** the whole time of the drill under way, for its drawing and the banner's ring */
  deployTotal = 1;
  gunReload: number[] = [];
  rangingTarget: object | null = null;
  /** guns laid on a spot of ground (a wall, a house, a gateway) by the player; cleared by any move or attack order */
  groundTarget: { x: number; z: number } | null = null;
  rangingShots = 0;
  // morale
  confidence: number; cohesion = 90; fatigue = 0; suppression = 0;
  /** weariness that rest in the battle does not cure: fatigue never falls below it (morale.ts) */
  wear = 0;
  /** strain on the nerves, 0–100: grows with losses, shock and close fighting, eases very slowly out of the fight */
  strain = 0;
  /** thirst, 0–100, in hot weather (sim/rear.ts) */
  thirst = 0;
  morale = 70; state: MoraleState = 'steady';
  brokenT = 0; routCount = 0; routT = 0;
  leadership = 0.5;
  experience: number;
  recentLoss = 0;
  shock = 0;
  // derived positions
  cx = 0; cz = 0; cy = 0; radius = 10; alive = 0; formedFrac = 1;
  speedNow = 0;
  // combat
  fireTarget: Unit | null = null;
  volleyTimer = 0; shotAccum = 0; firedT = 99;
  /** light balls left (British guns in the dark) */
  starShells?: number;
  /** shots lost to wet powder (rain, snow) */
  misfires?: number;
  inMelee = false; contacts = 0; charging = false; chargeT = 0;
  meleeT = 0;
  lastHitT = -99;
  spotted = { british: false, french: false };
  revealT = 0;
  removed = false;
  status = 'Awaiting orders';
  aiRole: AIRole;
  /** scenario part (garrison / relief / rearguard), from the spawn */
  opTag?: UnitSpawn['opTag'];
  objective: string | null = null;
  /** queued orders (shift-click waypoints) executed when the current one completes */
  queue: Order[] = [];
  /** before the battle: orders are kept in the queue and begun with it */
  planning = false;
  /** a purpose given to its officer: take, hold, support, harass (purpose.ts) */
  task: Task | null = null;
  /** cap on movement speed when moving as part of a group (m/s), 0 = none */
  speedCap = 0;
  /** readable reasons behind the current morale state, refreshed by the morale system */
  moraleReasons: string[] = [];
  lastShellT = -99;
  officerLostT = -99;
  ai: Record<string, any> = {};
  /** still carries its standard (lost if taken by the enemy: tribes.ts) */
  hasStandard = false;
  kills = 0;
  shotsFired = 0;
  /** of the men lost, those killed outright (the rest wounded): `World.killSoldier` */
  dead = 0;
  /** campaign identity, from the spawn */
  cid?: string;

  constructor(sp: UnitSpawn, rng: Rng) {
    const def = UNIT_TYPES[sp.type];
    if (!def) throw new Error('Unknown unit type ' + sp.type);
    this.def = def;
    this.side = def.side;
    this.name = sp.name; this.short = sp.short; this.designation = sp.designation; this.fictional = sp.fictional;
    this.firearm = FIREARMS[sp.firearm ?? def.firearm ?? ''] ?? null;
    this.melee = MELEE[def.melee];
    this.art = ARTILLERY[sp.artillery ?? def.artillery ?? ''] ?? null;
    this.ax = sp.x; this.az = sp.z; this.facing = sp.facing;
    // guns start the battle unlimbered and ready (owner, 2026-12-08)
    this.formation = def.category === 'artillery' ? 'deployed' : sp.formation ?? def.defaultFormation;
    this.fireMode = sp.fireMode ?? def.defaultFireMode;
    this.experience = sp.experience ?? def.experience;
    this.confidence = def.baseConfidence + this.experience * 8;
    this.aiRole = sp.aiRole ?? 'hold'; this.opTag = sp.opTag;
    this.objective = sp.objective ?? null;
    this.order = { type: 'idle', x: sp.x, z: sp.z, facing: sp.facing, target: null, run: false, charge: false, keepFacing: false };

    const men = sp.men ?? def.men;
    const offSpecs = sp.officers ?? [];
    const nOff = Math.max(def.officers, offSpecs.length);
    for (let i = 0; i < nOff; i++) {
      const spec = offSpecs[i] ?? { rank: i === 0 ? 'The captain' : 'A lieutenant', name: '', role: i === 0 ? 'commander' : 'subaltern' };
      const base = this.experience;
      const tr = () => clamp(base * 0.6 + 0.2 + (rng.next() - 0.5) * 0.45, 0.1, 1);
      const t = spec.trait;
      this.officers.push({ rank: spec.rank, name: spec.name, role: spec.role as any, trait: t,
        leadership: clamp(tr() + (t === 'steady' || t === 'popular' ? 0.15 : t === 'shaken' ? -0.15 : 0), 0.1, 1), competence: clamp(tr() + (t === 'veteran' ? 0.15 : 0), 0.1, 1),
        initiative: clamp(tr() + (t === 'dashing' ? 0.2 : t === 'cautious' ? -0.15 : 0), 0.1, 1), discipline: tr(), experience: tr(), alive: true, soldier: -1 });
    }
    const cat = def.category;
    const mk = (kind: SoldierKind, officer: number): Soldier => ({
      x: sp.x, z: sp.z, px: sp.x, pz: sp.z, yaw: sp.facing, pyaw: sp.facing, alive: true, officer, kind, deathT: 0,
      phase: rng.next() * 6.28, speed: 0, aimT: 0, kneel: false, slot: 0, v: rng.next(), engaged: false, impactDone: false, meleeT: 0, gunIndex: -1,
    });
    const manKind: SoldierKind = cat === 'cavalry' || cat === 'hq' ? 'rider' : 'man';
    for (let i = 0; i < nOff; i++) { const s = mk(manKind, i); this.officers[i].soldier = this.soldiers.length; this.soldiers.push(s); }
    if (this.art) {
      const nGuns = 2;
      for (let g = 0; g < nGuns; g++) { const s = mk('gun', -1); s.gunIndex = g; this.soldiers.push(s); this.gunReload.push(0); }
      for (const [k, v] of Object.entries(this.art.ammo)) this.shells[k as ShellType] = Math.round((v ?? 0) * nGuns * (sp.shellShare ?? 1));
      this.shellType = this.shells.shrapnel ? 'shrapnel' : 'roundshot';
      this.deployState = this.formation === 'deployed' ? 'deployed' : 'limbered';
    }
    for (let i = 0; i < men; i++) { const s = mk(manKind, -1); if (this.art) s.gunIndex = i % 2; this.soldiers.push(s); }
    this.soldiers.forEach((s, i) => { s.sword = s.officer < 0 && s.kind !== 'gun' && carriesSword(def, i); });
    this.hasStandard = !!def.standard && sp.colours !== false;
    // a campaign unit comes in as the march left it
    this.cid = sp.cid;
    if (sp.confidence !== undefined) this.confidence = clamp(sp.confidence, 5, 100);
    if (sp.fatigue !== undefined) { this.fatigue = clamp(sp.fatigue, 0, 100); this.wear = Math.min(40, this.fatigue * 0.5); }
    this.thirst = sp.thirst ?? 0;
    this.startMen = this.soldiers.filter(s => s.kind !== 'gun').length;
    // rounds are carried by the men with firearms (swordsmen carry none)
    const gunMen = Math.max(1, Math.round(men * (1 - (def.swordFrac ?? 0))));
    this.ammoMax = this.ammo = gunMen * def.ammoPerMan + nOff * (sp.ammoPerMan ?? 0);
    if (sp.ammoPerMan !== undefined) this.ammoMax = this.ammo = gunMen * sp.ammoPerMan;
    this.files = this.filesFor(this.formation, men);
    this.recomputeSlots();
    // place soldiers at their slots
    const tmp = { x: 0, z: 0 };
    this.forEachSlotWorld((s, x, z, yaw) => { s.x = s.px = x; s.z = s.pz = z; s.yaw = s.pyaw = yaw; }, tmp);
    this.updateDerived();
  }

  get isRouting() { return this.state === 'routing' || this.state === 'broken'; }
  get men() { return this.alive; }
  get category() { return this.def.category; }
  get props() { return this.occupying ? OCCUPY_PROPS : FORMATION_PROPS[this.formation]; }
  /** ordered to occupy buildings/walls where it stands (takes effect when halted) */
  occupy = false;
  /** drilled men manning a wall or breastwork (not houses or rocks): they volley over it and fight as a formed line
   *  (owner, 2026-12-23; `ai.occWall` from occupy.ts) */
  get mansWall(): boolean { return this.occupying && !!this.ai.occWall && this.def.discipline === 'regular' && this.def.drill > 0.6; }
  get occupying(): boolean { return this.occupy && !!this.ai.occ && this.order.type === 'idle' && !this.isRouting; }
  get commander(): Officer | null { return this.officers.find(o => o.alive) ?? null; }
  get gunsInAction() {
    if (!this.art) return 0;
    let n = 0;
    for (let g = 0; g < this.gunReload.length; g++) if (this.crewForGun(g) >= 2) n++;
    return n;
  }
  crewForGun(g: number) { let n = 0; for (const s of this.soldiers) if (s.alive && s.kind !== 'gun' && s.gunIndex === g) n++; return n; }

  /** recompute formation slots for the currently alive men */
  recomputeSlots() {
    this.assignSlots();
    const cat = this.def.category;
    let nMen = 0, nOff = 0, nGun = 0;
    for (const s of this.soldiers) if (s.alive || s.kind === 'gun') { if (s.kind === 'gun') nGun++; else if (s.officer >= 0) nOff++; else nMen++; }
    if (this.art) { this.artillerySlots(nMen, nOff); return; }
    const f = this.isRouting ? 'mass' : this.formation;
    const files = f === 'line' || f === 'extended' || f === 'skirmish' || f === 'column'
      ? Math.min(this.files || this.filesFor(f, nMen), Math.max(1, nMen)) : 0;
    // filing along a mountain path (movement.ts): three abreast, four for big bodies
    const filing = this.ai.file && !this.isRouting && f !== 'square' && nMen > 8;
    if (filing) layout('column', nMen, nMen > 120 ? 4 : nMen > 30 ? 3 : 2, cat, this.slots);
    else layout(f, nMen, files, cat, this.slots);
    // closed up for rough ground on the march (movement.ts): half the frontage, twice the depth, and
    // open orders drawn in, so the men stay together picking their way over rocks and scree
    // (each man keeps his neighbours: files pair off one behind the other, so nobody crosses the body)
    if (this.ai.compact && !filing && !this.isRouting && (f === 'line' || f === 'extended' || f === 'skirmish') && files > 4) {
      const sz = spacing(f, cat).sz, k = f === 'line' ? 1 : 0.6;
      this.slots.forEach((sl, i) => { sl.lx *= 0.5 * k; sl.lz = (sl.lz * 2 - ((i % files) % 2) * sz) * k; });
    }
    if (this.isRouting) for (const s of this.slots) { s.lx *= 2.2; s.lz *= 2.2; }
    // a baggage train: each driver leads an animal at his right hand, so the files and ranks stand well apart (owner: too clustered)
    else if (this.def.baggage) for (const s of this.slots) { s.lx *= 2.4; s.lz *= 2; }
    if (this.loose) this.placeLoose();
    // officer slots
    this.officerSlots.length = 0;
    let minX = 0, maxX = 0, minZ = 0;
    for (const s of this.slots) { if (s.lx < minX) minX = s.lx; if (s.lx > maxX) maxX = s.lx; if (s.lz < minZ) minZ = s.lz; }
    const cav = cat === 'cavalry' || cat === 'hq';
    for (let i = 0; i < nOff; i++) {
      if (f === 'square') this.officerSlots.push({ lx: (i - (nOff - 1) / 2) * 2, lz: minZ / 2, yaw: 0 });
      else if (f === 'column') this.officerSlots.push({ lx: maxX + 2, lz: -i * 6, yaw: 0 });
      else if (i === 0) this.officerSlots.push({ lx: 0, lz: cav ? 4 : 2.2, yaw: 0 });
      else this.officerSlots.push({ lx: (i % 2 ? minX - (cav ? 3 : 1.5) : maxX + (cav ? 3 : 1.5)), lz: f === 'skirmish' ? -4 : -0.5, yaw: 0 });
    }
  }

  /** each living man keeps a fixed place (`slot`) until the next re-forming, so a death leaves a gap rather
   *  than moving every man after him one place along (they used to shuffle, standing up, at every loss) */
  /** a body with no drill to keep: tribesmen in open order or a crowd. It does not wheel or dress its ranks */
  get loose() { return this.def.discipline === 'irregular' && !this.art && !this.isRouting && !this.ai.file && (this.formation === 'skirmish' || this.formation === 'mass'); }

  /** a loose body takes up its places afresh with the least walking: from left to right as the men now stand, and in
   *  each part of the front the foremost go in front */
  private placeLoose() {
    const men = this.soldiers.filter(s => s.alive && s.kind !== 'gun' && s.officer < 0), n = Math.min(men.length, this.slots.length);
    const c = Math.cos(this.facing), sn = Math.sin(this.facing);
    const m = men.map(s => { const dx = s.x - this.ax, dz = s.z - this.az; return { s, lx: dx * c - dz * sn, lz: dx * sn + dz * c }; }).sort((a, b) => a.lx - b.lx);
    const sl = this.slots.map((q, i) => ({ i, lx: q.lx, lz: q.lz })).sort((a, b) => a.lx - b.lx);
    const g = this.formation === 'mass' ? Math.max(2, Math.round(Math.sqrt(n) * 0.7)) : Math.max(2, Math.ceil(n / Math.max(1, Math.min(this.files || n, n))));
    for (let k = 0; k < n; k += g) {
      const a = m.slice(k, k + g).sort((p, q) => q.lz - p.lz), b = sl.slice(k, k + g).sort((p, q) => q.lz - p.lz);
      a.forEach((p, j) => { if (b[j]) p.s.slot = b[j].i; });
    }
  }

  /** a loose body faces another way: the ground it holds stays the same, and each man goes to the nearest place in it */
  faceLoose(target: number, passable: (x: number, z: number) => boolean) {
    let mz = 0; for (const q of this.slots) mz += q.lz; mz /= Math.max(1, this.slots.length);
    const x = this.ax + (Math.sin(this.facing) - Math.sin(target)) * mz, z = this.az + (Math.cos(this.facing) - Math.cos(target)) * mz;
    if (passable(x, z)) { this.ax = x; this.az = z; }
    this.facing = target;
    this.placeLoose();
  }

  /** the files a formation takes up if none are asked for. A tribal band in open order is a deep swarm, not two thin
   *  ranks: before 2026-12-23 a lashkar of 184 stood 324 m wide and swung like a gate each time it turned */
  private filesFor(f: FormationType, n: number) {
    if (f === 'line' && this.def.ranks) return Math.max(4, Math.ceil(n / this.def.ranks));
    if (f === 'skirmish' && this.def.discipline === 'irregular' && this.def.category === 'infantry') return Math.max(4, Math.ceil(Math.sqrt(n * 5)));
    return defaultFiles(f, n, this.def.category);
  }

  private assignSlots() {
    let k = 0;
    for (const s of this.soldiers) if (s.alive && s.kind !== 'gun' && s.officer < 0) s.slot = k++;
  }

  private artillerySlots(nMen: number, nOff: number) {
    this.slots.length = 0; this.officerSlots.length = 0;
    if (this.deployState !== 'limbered') {
      // each man at his post about the gun (see GUN_POSTS): the most needed posts are filled first
      const posts = GUN_POSTS['muzzle'], k = 1;
      for (let i = 0; i < nMen; i++) {
        const j = Math.floor(i / 2), [x, z, yaw] = posts[Math.min(j, posts.length - 1)], more = Math.max(0, j - posts.length + 1);
        this.slots.push({ lx: (i % 2 ? 9 : -9) + x * (j < 5 ? k : 1), lz: z * (j < 5 ? k : 1) - more * 1.2, yaw });
      }
      this.officerSlots.push({ lx: 0, lz: -5, yaw: 0 });
    } else {
      const out = this.def.draught === 'horse' ? 2 : 1.6;
      for (let i = 0; i < nMen; i++) this.slots.push({ lx: (i % 2 ? out : -out), lz: -Math.floor(i / 2) * 2.2 - (this.def.draught === 'horse' ? 0 : 3), yaw: 0 });
      this.officerSlots.push({ lx: this.def.draught === 'horse' ? 3 : 2.6, lz: 2, yaw: 0 });
    }
  }

  /** where a gun stands: in action, 18 m apart; on the march a mule, or the leading pair of its team of horses */
  gunSlot(g: number): Slot {
    const deployed = this.deployState === 'deployed' || this.deployState === 'limbering';
    return deployed ? { lx: g === 0 ? -9 : 9, lz: 0, yaw: 0 } : this.def.draught === 'horse' ? { lx: 0, lz: TEAM.lead - g * TEAM.gap, yaw: 0 } : { lx: 0, lz: -g * MULES.gap, yaw: 0 };
  }

  /** iterate all soldiers (alive, and guns) with the world position of their slot */
  forEachSlotWorld(cb: (s: Soldier, x: number, z: number, yaw: number) => void, tmp: { x: number; z: number }) {
    const c = Math.cos(this.facing), sn = Math.sin(this.facing);
    let mi = 0, oi = 0;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      let sl: Slot;
      if (s.kind === 'gun') sl = this.gunSlot(s.gunIndex);
      else if (s.officer >= 0) {
        const off = this.occupying ? (this.ai.occOff as { x: number; z: number }[] | undefined)?.[oi] : undefined;
        if (off) { oi++; cb(s, off.x, off.z, this.ai.occYaw ?? this.facing); continue; }
        sl = this.officerSlots[oi++] ?? { lx: 0, lz: 2, yaw: 0 };
      }
      else {
        // occupying a village or walls: men stand at the chosen covered positions (world coordinates)
        const occ = this.occupying ? (this.ai.occ as { x: number; z: number }[])[mi] : undefined;
        if (occ) { mi++; cb(s, occ.x, occ.z, this.ai.occYaw ?? this.facing); continue; }
        sl = this.slots[s.slot] ?? this.slots[mi] ?? { lx: 0, lz: 0, yaw: 0 }; mi++;
      }
      tmp.x = this.ax + sl.lx * c + sl.lz * sn;
      tmp.z = this.az - sl.lx * sn + sl.lz * c;
      cb(s, tmp.x, tmp.z, this.facing + sl.yaw);
    }
  }

  updateDerived() {
    let sx = 0, sz = 0, n = 0;
    for (const s of this.soldiers) if (s.alive && s.kind !== 'gun') { sx += s.x; sz += s.z; n++; }
    this.alive = n;
    if (n) { this.cx = sx / n; this.cz = sz / n; }
    let r = 0;
    for (const s of this.soldiers) if (s.alive) r = Math.max(r, Math.hypot(s.x - this.cx, s.z - this.cz));
    this.radius = Math.max(4, r);
    this.leadership = this.computeLeadership();
  }

  computeLeadership(): number {
    const alive = this.officers.filter(o => o.alive);
    if (!alive.length) return 0.3; // senior NCO takes charge
    const cmd = alive[0];
    const base = cmd.role === 'commander' ? cmd.leadership : cmd.leadership * 0.8;
    return clamp(base * 0.75 + (alive.length / Math.max(1, this.officers.length)) * 0.25, 0.2, 1);
  }

  get canVolley() {
    return this.def.fireModes.includes('volley') && (this.props.volley || this.mansWall) && this.officers.some(o => o.alive);
  }

  // ---------------- orders ----------------
  setFormation(f: FormationType) {
    if (!this.def.formations.includes(f) || this.isRouting) return false;
    if (this.art) { return false; }
    if (f === this.formation && !this.pendingFormation) return true;
    if (f === this.pendingFormation) return true; // already ordered: don't restart the drill
    const cmd = this.commander;
    const competence = cmd ? cmd.competence : 0.3;
    let delay = (1.5 + (1 - this.def.drill) * 6) * (1.4 - competence * 0.6);
    if (this.state === 'wavering') delay *= 2;
    if (this.state === 'shaken') delay *= 1.3;
    this.pendingFormation = f;
    this.formDelay = delay;
    return true;
  }

  applyPendingFormation() {
    if (!this.pendingFormation) return;
    const f = this.pendingFormation;
    this.pendingFormation = null;
    const n = this.alive;
    this.formation = f;
    this.files = this.ai.restoreFilesPending && f !== 'column' ? this.ai.restoreFilesPending : this.filesFor(f, n);
    if (f !== 'column' && !this.ai.restoreFilesPending) this.ai.fullFiles = undefined;
    this.ai.restoreFilesPending = undefined;
    this.cohesion = Math.max(10, this.cohesion - 12 * (1.2 - this.def.drill));
    this.recomputeSlots();
  }

  setFireMode(m: FireMode) { if (this.def.fireModes.includes(m)) { this.fireMode = m; if (m === 'volley' && !this.canVolley) this.fireMode = 'independent'; } }

  /** append an order to the queue (shift-click); a halted unit with nothing queued starts it at once */
  queueOrder(o: Order) {
    if (this.isRouting) return;
    // behind a purpose: after it is done (purpose.ts)
    if (this.task) { this.task.then.push(o); return; }
    if (this.planning) { this.queue.push(o); return; }
    { if (this.order.type === 'idle' && !this.queue.length && !this.busy()) this.applyOrder(o); else this.queue.push(o); } }
  /** still carrying out a queued formation change or gun drill: the queue waits for it */
  busy() { return !!this.pendingFormation || (!!this.art && (this.deployState === 'deploying' || this.deployState === 'limbering')); }
  /** start the next queued order, if any; returns true if one was started */
  nextQueued(): boolean {
    for (let guard = 0; guard < 20; guard++) {
      const o = this.queue.shift();
      if (!o) return false;
      if (!o.act) { this.applyOrder(o); return true; }
      this.doAct(o.act);
      // a formation change or gun drill takes time: the rest of the queue waits (see busy())
      if (this.busy() || this.order.type !== 'idle' || o.act.task) return true;
    }
    return false;
  }
  private applyOrder(o: Order) {
    if (o.act) { this.doAct(o.act); return; }
    if (o.type === 'attack' && o.target) { this.orderAttack(o.target, o.run, o.charge); this.order.lateral = o.lateral; this.order.longRange = o.longRange; }
    else if (o.type === 'move') { this.orderMove(o.x, o.z, o.facing, o.run, o.files); this.speedCap = o.cap ?? 0; }
  }
  /** a command given now or reached in the queue */
  doAct(a: NonNullable<Order['act']>) {
    const q = this.queue;
    switch (a.cmd) {
      case 'form': if (this.def.formations.includes(a.arg as FormationType)) { this.ai.restoreForm = undefined; this.occupy = false; this.setFormation(a.arg as FormationType); } break;
      case 'fire': this.setFireMode(a.arg as FireMode); break;
      case 'hold': this.holdGround = a.arg === 'off' ? false : a.arg === 'on' ? true : !this.holdGround; break;
      case 'occupy': if (this.def.category === 'infantry') this.occupy = a.arg !== 'off'; break;
      case 'deploy': if (this.art) { if (this.deployState === 'limbered') this.startDeploy(); else this.startLimber(); } break;
      case 'withdraw': this.orderWithdraw(); break;
      case 'task': this.ai.taskDue = a.task; break; // (given in movement.ts, which has the world)
    }
    this.queue = q; // startDeploy halts the unit, which would clear the queue
  }
  clearQueue() { this.queue = []; }

  /** instant placement (deployment phase / tests) */
  teleport(x: number, z: number, facing: number) {
    this.ax = x; this.az = z; this.facing = facing;
    this.order = { type: 'idle', x, z, facing, target: null, run: false, charge: false, keepFacing: false };
    this.path = []; if (!this.planning) this.queue = []; this.ai.trail = []; this.groundTarget = null;
    const tmp = { x: 0, z: 0 };
    for (const s of this.soldiers) { s.via = null; s.route = undefined; s.trailN = undefined; }
    this.forEachSlotWorld((s, sx, sz, yaw) => { s.x = s.px = sx; s.z = s.pz = sz; s.yaw = s.pyaw = yaw; }, tmp);
    this.updateDerived();
  }

  orderMove(x: number, z: number, facing: number | null, run: boolean, files?: number) {
    if (this.isRouting) return;
    this.groundTarget = null;
    this.ai.side = undefined;
    this.speedCap = 0;
    if (this.art && this.deployState !== 'limbered') { this.order = { ...this.order, type: 'move', x, z, facing: facing ?? this.facing, target: null, run, charge: false, keepFacing: false }; this.startLimber(); return; }
    const f = facing ?? yawTo(x - this.ax, z - this.az);
    this.order = { type: 'move', x, z, facing: f, target: null, run, charge: false, keepFacing: false };
    if (files) { this.files = files; this.ai.fullFiles = undefined; }
    this.path = []; this.pathIdx = 0; this.ai.needPath = true;
    this.charging = false;
  }

  orderAttack(target: Unit, run: boolean, charge: boolean) {
    if (this.isRouting || target.side === this.side) return;
    this.groundTarget = null;
    this.ai.side = undefined;
    this.order = { type: 'attack', x: target.cx, z: target.cz, facing: this.facing, target, run, charge, keepFacing: false };
    this.speedCap = 0;
    this.fireTarget = target;
    this.path = []; this.pathIdx = 0; this.ai.needPath = true;
  }

  /** leave a march column formed automatically for a bridge or defile */
  endMarchColumn() {
    const f = this.ai.restoreForm;
    if (!f) return;
    this.ai.restoreForm = undefined;
    if (this.formation === 'column' || this.pendingFormation === 'column') { this.pendingFormation = null; this.setFormation(f); this.ai.restoreFilesPending = this.ai.restoreFiles; }
  }

  orderHalt() {
    this.ai.side = undefined;
    this.endMarchColumn();
    if (!this.planning) this.queue = [];
    this.speedCap = 0;
    this.order = { type: 'idle', x: this.ax, z: this.az, facing: this.facing, target: null, run: false, charge: false, keepFacing: false };
    this.path = []; this.charging = false;
  }

  orderWithdraw(dist = 90) {
    if (this.isRouting) return;
    this.groundTarget = null;
    this.endMarchColumn();
    this.speedCap = 0;
    const bx = this.ax - Math.sin(this.facing) * dist, bz = this.az - Math.cos(this.facing) * dist;
    this.order = { type: 'withdraw', x: bx, z: bz, facing: this.facing, target: null, run: false, charge: false, keepFacing: true };
    this.path = []; this.pathIdx = 0; this.ai.needPath = true; this.charging = false;
  }

  orderFace(yaw: number) {
    if (this.isRouting) return;
    this.order = { type: 'idle', x: this.ax, z: this.az, facing: yaw, target: null, run: false, charge: false, keepFacing: false };
    this.ai.faceTo = yaw;
  }

  startDeploy() {
    if (!this.art || this.deployState !== 'limbered') return;
    this.orderHalt();
    this.deployState = 'deploying'; this.deployTotal = this.deployTimer = this.art.deployS * (1.3 - this.def.drill * 0.4);
    this.recomputeSlots(); // the gunners run to where the guns will stand
  }
  startLimber() {
    if (!this.art || this.deployState !== 'deployed') return;
    this.groundTarget = null;
    this.deployState = 'limbering'; this.deployTotal = this.deployTimer = this.art.limberS * (1.3 - this.def.drill * 0.4);
  }

  /** time-advance for formation timers & artillery deployment */
  tickTimers(dt: number) {
    if (this.pendingFormation) { this.formDelay -= dt; if (this.formDelay <= 0) this.applyPendingFormation(); }
    if (this.art && (this.deployState === 'deploying' || this.deployState === 'limbering')) {
      const crewF = clamp(this.alive / Math.max(1, this.startMen), 0.25, 1);
      this.deployTimer -= dt * crewF;
      if (this.deployTimer <= 0) {
        if (this.deployState === 'deploying') { this.deployState = 'deployed'; this.formation = 'deployed'; for (let g = 0; g < this.gunReload.length; g++) this.gunReload[g] = 6; }
        else { this.deployState = 'limbered'; this.formation = 'limbered'; if (this.order.type === 'move') { this.ai.needPath = true; } }
        this.recomputeSlots();
        // the guns stand where the drill (drawn in renderer.ts) left them: run up into the firing line, or hooked on in column
        const tmp = { x: 0, z: 0 };
        this.forEachSlotWorld((s, x, z, yaw) => { if (s.kind === 'gun') { s.x = s.px = x; s.z = s.pz = z; s.yaw = yaw; } }, tmp);
      }
    }
  }

  turnRate() {
    const half = this.radius;
    if (this.def.category === 'cavalry') return clamp(10 / half, 0.15, 1.2);
    return clamp(8 / half, 0.1, 1.5);
  }

  /** face about on the spot (drill 'About turn' / cavalry 'Threes about'): each man turns where he stands and
   *  the rear rank becomes the front, instead of the whole body wheeling round its centre */
  aboutTurn(target: number) {
    let minZ = 0;
    for (const sl of this.slots) if (sl.lz < minZ) minZ = sl.lz;
    const fx = Math.sin(this.facing), fz = Math.cos(this.facing);
    this.ax += fx * minZ; this.az += fz * minZ;
    this.facing = target;
    const used = new Uint8Array(this.slots.length);
    for (const s of this.soldiers) {
      if (!s.alive || s.kind === 'gun' || s.officer >= 0) continue;
      const cur = this.slots[s.slot]; if (!cur) continue;
      const tx = -cur.lx, tz = minZ - cur.lz;
      let best = -1, bd = Infinity;
      for (let i = 0; i < this.slots.length; i++) {
        if (used[i]) continue;
        const d = (this.slots[i].lx - tx) ** 2 + (this.slots[i].lz - tz) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      if (best >= 0) { used[best] = 1; s.slot = best; }
    }
  }

  rotateFacingToward(target: number, dt: number) {
    const d = angleDiff(this.facing, target);
    const step = this.turnRate() * dt;
    this.facing = Math.abs(d) <= step ? target : wrapAngle(this.facing + Math.sign(d) * step);
    return Math.abs(d) <= step;
  }
}
