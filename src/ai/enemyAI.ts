// Tactical AI for the non-player side (either side). Each unit has a role (hold / attack / flank /
// snipe / cavalry / battery / hq) set by the scenario; behaviour is chosen from role, unit type, morale,
// leadership and the local situation. Orders go through the same Unit API the player uses, and the AI
// only sees spotted units. An army-level plan coordinates attackers so they arrive together.
import { supplyPoint } from '../sim/supply';
import { occupyValue, threatYaw } from '../sim/occupy';
import type { World } from '../sim/world';
import type { Unit } from '../sim/unit';
import type { Side } from '../data/units';
import { angleDiff, yawTo, clamp } from '../core/math';
import { avgCover, highFire } from '../sim/combat';
import { drillEdge } from '../sim/formation';
import { temperOf, BOLD } from '../sim/temper';
import { Ground } from '../terrain/terrain';
import { Envelopment } from './envelop';
import { GroundSense } from './ground';
import type { ObjectiveState } from '../sim/objectives';
import { Storm } from './storm';
import { otherSide, type AITemper } from '../scenario/types';

type Mode = 'hold' | 'rush' | 'return' | 'relocate' | 'fallback' | 'charge' | 'reinforce' | 'evade' | 'advance' | 'engage' | 'assault' | 'secure' | 'escort' | 'gather' | 'lure' | 'post';

/** bands massing in cover to rush one target together (owner, 2026-12-08: rushes went in one band at a time) */
interface Gathering { target: Unit; members: Set<Unit>; t0: number; warned: boolean }

export class EnemyAI {
  readonly attacking: boolean;
  private plan: { phase: 'form' | 'advance' | 'assault'; target: ObjectiveState | null; t0: number } = { phase: 'form', target: null, t0: 0 };
  /** the enemy commander's temper (briefing intelligence): how readily his men rush, charge and assault */
  readonly temper: AITemper;
  /** multiplies the bar a rush, charge or assault must clear: cautious > 1 > reckless */
  private readonly bar0: number;
  /** with no time limit (owner, 2026-12-23), an attacker who has got nowhere in 20 minutes presses harder, up to all-out by 40 */
  private get bar(): number { return this.attacking ? this.bar0 * (1 - 0.6 * clamp((this.w.time - 1200) / 1200, 0, 1)) : this.bar0; }
  /** the same for one body: its own leader's temper on top of the commander's */
  private barOf(u: Unit): number { return this.bar * BOLD[temperOf(u)]; }
  /** what a unit's leader knows of the enemy: what he sees himself, and what word has had time to reach him (runners and
   *  shouts, about 7 m/s) since the army first saw it (owner, 2026-12-25) */
  private known(u: Unit, foes: Unit[]): Unit[] {
    const w = this.w, key = 'since_' + this.side;
    return foes.filter(f => { const d = this.d(u, f); return d < 150 || w.time - (f.ai[key] ?? -999) > d / 7 || w.losFraction(u, f) > 0.1; });
  }
  private gatherings: Gathering[] = [];
  /** concerted attacks from several sides (ai/envelop.ts) */
  readonly env: Envelopment;
  readonly ground: GroundSense;
  private storm?: Storm;
  constructor(private w: World, readonly side: Side) {
    this.attacking = w.scenario.victory.attacker === side;
    this.temper = w.scenario.aiTemper ?? 'steady';
    this.bar0 = this.temper === 'cautious' ? 1.25 : this.temper === 'reckless' ? 0.72 : 1;
    this.ground = new GroundSense(w, side);
    if (w.scenario.storm && this.attacking) this.storm = new Storm(w, side);
    this.env = new Envelopment(w, side, this.attacking, () => this.bar, this.ground);
  }

  private foes(): Unit[] { return this.w.units.filter(u => u.side !== this.side && !u.removed && u.alive > 0 && u.spotted[this.side] && !u.ai.stranded); }
  private own(): Unit[] { return this.w.units.filter(u => u.side === this.side && !u.removed && u.alive > 0 && !u.isRouting); }
  private d(a: { cx: number; cz: number }, b: { cx: number; cz: number }) { return Math.hypot(a.cx - b.cx, a.cz - b.cz); }
  private obj(id: string | null) { return this.w.objectives.list.find(o => o.id === id) ?? null; }
  /** objectives not yet held by this side, nearest first from a point */
  private openObjectives(x: number, z: number) {
    const list = this.w.objectives.list.filter(o => this.w.objectives.owner(o) !== this.side).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
    if (!list.length && this.w.op && this.side === 'french') { const f = this.opFocus(); if (f) list.push(f); }
    return list;
  }
  private focus: ObjectiveState | null = null;
  /** in a convoy or rearguard there is nothing to take: the baggage is the prize */
  private opFocus(): ObjectiveState | null {
    const bag = this.w.units.filter(u => (u.def.baggage || (u.opTag === 'guns' && !u.ai.stranded)) && !u.removed && u.alive > 0);
    if (!bag.length) return null;
    let x = 0, z = 0, n = 0; for (const b of bag) { x += b.cx * b.alive; z += b.cz * b.alive; n += b.alive; }
    const f = this.focus ?? (this.focus = { id: 'baggage', name: 'The baggage', x: 0, z: 0, radius: 60, owner: 'british', description: '', progress: 1, contested: false, presence: { british: 0, french: 0 }, near: { british: false, french: false } });
    f.x = x / n; f.z = z / n;
    return f;
  }

  // ---------------- British roles in the scenarios (sim/operations.ts) ----------------
  /** escort: keep beside a baggage train (ahead, on a flank or behind it); fight whatever comes close */
  private escort(u: Unit, foes: Unit[]) {
    const w = this.w;
    const bag = w.units.filter(b => b.def.baggage && !b.removed && b.alive > 0 && !b.isRouting);
    if (u.def.category === 'cavalry') { this.cavalry(u, foes); if (u.ai.mode === 'charge') return; }
    if (bag.length) {
      const b = bag[u.id % bag.length];
      const close = foes.some(f => !f.isRouting && this.d(u, f) < (u.art ? 700 : 230));
      const k = (u.id % 3) - 1, f = b.facing;
      const lat = k * 75, ahead = k === 0 ? 60 : 0;
      const px = b.cx + Math.sin(f) * ahead + Math.cos(f) * lat, pz = b.cz + Math.cos(f) * ahead - Math.sin(f) * lat;
      if (u.art) {
        if (Math.hypot(u.cx - b.cx, u.cz - b.cz) > 260 || (!close && b.speedNow > 0.3 && Math.hypot(u.cx - b.cx, u.cz - b.cz) > 120)) {
          const p = w.pf.nearestPassable(px, pz, u.def.mobility);
          if (u.order.type === 'idle' || Math.hypot(u.order.x - p.x, u.order.z - p.z) > 60) u.orderMove(p.x, p.z, f, false);
        } else if (close && u.deployState === 'limbered' && u.order.type === 'idle') u.startDeploy();
        return;
      }
      if (!close || Math.hypot(u.cx - px, u.cz - pz) > 300) {
        const p = w.pf.nearestPassable(px, pz, u.def.mobility);
        u.ai.home = { x: p.x, z: p.z, facing: f };
      }
    }
    if (u.def.category === 'cavalry') { if (u.ai.mode === 'hold' || u.ai.mode === 'escort') this.goHome(u); return; }
    if (u.art) { this.battery(u, foes); return; }
    this.regular(u, foes);
  }
  /** the guns to be brought off that this body makes for: every other one to the second section while both stand */
  private gunGoal(u: Unit): { x: number; z: number } | undefined {
    const g = this.w.op?.def.kind === 'guns' ? this.w.op.guns() : []; if (!g.length) return undefined;
    const s = g.filter(q => q.ai.stranded), b = s.length ? s[u.id % s.length] : g[u.id % g.length];
    return { x: b.cx, z: b.cz };
  }
  /** relief column (or a rearguard breaking off): work forward towards the post (or the exit) by bounds, halting to fight */
  private relief(u: Unit, foes: Unit[]) {
    const w = this.w;
    const goal = (u.ai.goal as { x: number; z: number } | undefined) ?? w.scenario.op?.post ?? this.gunGoal(u);
    if (!goal) { this.regular(u, foes); return; }
    const withdrawing = !!u.ai.goal;
    const close = foes.some(f => !f.isRouting && this.d(u, f) < 220);
    const dist = Math.hypot(goal.x - u.cx, goal.z - u.cz);
    if (withdrawing || !close || u.state !== 'steady') {
      const hop = Math.min(dist, withdrawing ? 400 : 160);
      const p = w.pf.nearestPassable(u.cx + (goal.x - u.cx) * hop / Math.max(1, dist), u.cz + (goal.z - u.cz) * hop / Math.max(1, dist), u.def.mobility);
      u.ai.home = { x: p.x, z: p.z, facing: yawTo(goal.x - u.cx, goal.z - u.cz) };
      if (withdrawing && (u.order.type === 'idle' || Math.hypot(u.order.x - p.x, u.order.z - p.z) > 80) && !u.inMelee) {
        if (u.art && u.deployState !== 'limbered') u.startLimber();
        u.orderMove(p.x, p.z, u.ai.home.facing, true); u.ai.mode = 'return'; return;
      }
    }
    if (u.art) {
      // guns come on behind the infantry and unlimber once there is something to shoot at
      const h = u.ai.home as { x: number; z: number; facing: number };
      const work = foes.some(f => !f.isRouting && this.d(u, f) < u.art!.effectiveRangeM);
      if (work && !withdrawing) { if (u.deployState === 'limbered' && u.order.type === 'idle') u.startDeploy(); }
      else if (Math.hypot(u.cx - h.x, u.cz - h.z) > 120 && u.order.type === 'idle') u.orderMove(h.x, h.z, h.facing, false);
      return;
    }
    if (u.def.category === 'cavalry') { this.cavalry(u, foes); if (u.ai.mode === 'hold') this.goHome(u); return; }
    this.regular(u, foes);
  }

  /** a night raid, and still before the alarm: creep in close, walk, and do not fire */
  private get raid() { return this.side === 'french' && this.w.op?.def.kind === 'raid'; }
  private get stealth() { return this.raid && this.w.op!.alarmT < 0; }
  private garrisoned = false;
  /** defenders standing in or next to villages, walls and sangars occupy them */
  private garrison() {
    this.garrisoned = true;
    for (const u of this.w.units) {
      if (u.side !== this.side || u.def.category !== 'infantry') continue;
      if (u.opTag === 'garrison') { u.occupy = true; continue; }
      if (u.aiRole !== 'hold' && u.aiRole !== 'snipe') continue;
      if (occupyValue(this.w, u.ax, u.az, u.alive, threatYaw(this.w, u)) > 0.45) u.occupy = true;
    }
  }

  /** keep up the map of what the enemy sees, for the tribes to creep by */
  look() { if (this.side === 'french') this.ground.look(); }

  update() {
    const w = this.w;
    if (w.phase !== 'battle') return;
    if (!this.garrisoned) this.garrison();
    const all = this.foes();
    this.ground.tick();
    if (this.attacking) this.armyPlan(all);
    this.frame = this.foeFrame(all);
    this.runGatherings(all);
    const waves = this.env.waves;
    this.env.update(all);
    // the regulars press in with the tribes
    if (this.env.waves > waves && this.plan.phase === 'advance') { this.plan.phase = 'assault'; this.plan.t0 = w.time; }
    if (this.storm) this.storm.update(w.units.filter(u => u.side === this.side && u.aiRole === 'attack' && !u.removed && u.alive > 0), all);
    for (const u of w.units) {
      if (u.side !== this.side || u.removed || u.alive === 0 || u.isRouting || u.ai.leaving || u.ai.stranded || u.ai.asleep) continue;
      if (!u.ai.mode) u.ai.mode = 'hold';
      const foes = this.known(u, all);
      this.fireDiscipline(u, foes);
      // giving ground to re-form (morale.ts giveGround): left alone till it gets there
      if (u.ai.retireT && w.time < u.ai.retireT && u.order.type === 'move') continue;
      if (this.storm && u.aiRole === 'attack' && u.ai.st === 'in') continue;
      if (this.standFast(u, foes)) continue;
      if (this.resupply(u, foes)) continue;
      if (u.def.fervour) { this.ghazi(u, foes); continue; }
      switch (u.aiRole) {
        case 'hold': u.def.discipline === 'irregular' ? this.tribal(u, foes) : this.regular(u, foes); break;
        case 'attack': if (!this.storm) this.attacker(u, foes); break;
        case 'flank': this.tribal(u, foes); break;
        case 'snipe': this.sniper(u, foes); break;
        case 'cavalry': this.cavalry(u, foes); break;
        case 'battery': this.battery(u, foes); break;
        case 'hq': this.hq(u, foes); break;
        case 'baggage': break; // marches by itself (sim/operations.ts)
        case 'escort': this.escort(u, foes); break;
        case 'relief': this.relief(u, foes); break;
      }
    }
  }

  // ---------------- shared helpers ----------------
  /** well-drilled foot caught on the move by a rush halt, face it and fire, instead of marching on into it
   *  (owner, 2026-12-23: discipline should count; most British losses were companies overrun while moving) */
  private standFast(u: Unit, foes: Unit[]): boolean {
    if (u.def.category !== 'infantry' || drillEdge(u) <= 0 || u.inMelee || u.charging || u.formation === 'square' || (this.w.scenario.storm && u.ai.mode === 'fallback')) return false;
    let rush: Unit | null = null, bd = 220;
    for (const f of foes) if (f.charging && !f.isRouting && !f.art) { const d = this.d(u, f); if (d < bd) { bd = d; rush = f; } }
    if (!rush) return false;
    if (u.order.type !== 'idle' && u.speedNow > 0.4) { u.orderHalt(); u.ai.mode = 'hold'; u.ai.modeT = this.w.time; }
    if (u.order.type !== 'idle') return false; // already halted and firing at a target of its own
    u.order.facing = yawTo(rush.cx - u.cx, rush.cz - u.cz);
    if (bd > 120 && u.formation !== 'line' && !u.pendingFormation) u.setFormation('line');
    return true;
  }
  /** drilled troops do not go in with the bayonet against a crowd: they stand and shoot it (once it wavers, up to twice their number) */
  private tooManyToCharge(u: Unit, f: Unit, foes: Unit[]): boolean {
    if (drillEdge(u) <= 0) return false;
    let n = 0;
    for (const o of foes) if (!o.isRouting && !o.art && this.d(o, f) < 100) n += o.alive;
    return n > u.alive * (f.state === 'wavering' ? 2 : 1);
  }
  /** companies out of ammunition fall back to the HQ (or a held village) to refill, then resume their role */
  private resupply(u: Unit, foes: Unit[]): boolean {
    const w = this.w;
    if (!u.firearm || u.art || u.def.category === 'cavalry') return false;
    const frac = u.ammo / Math.max(1, u.ammoMax);
    if (u.ai.mode === 'resupply') {
      if (frac > 0.7 || w.reserve[this.side] <= 0) { u.ai.mode = 'hold'; return false; }
      if (u.order.type !== 'idle' || supplyPoint(w, u)) return true;
      u.ai.mode = 'hold'; // arrived but the supply point has moved: look again
    }
    if (w.rearward.coming(u, 'ammo') && !supplyPoint(w, u)) return false; // the mules are on their way to it
    if (frac > 0.12 || w.reserve[this.side] <= 0 || u.inMelee) return false;
    if (foes.some(f => !f.isRouting && this.d(u, f) < 110)) return false; // too close to break off
    let dest: { x: number; z: number } | null = null, bd = Infinity;
    for (const h of this.own()) if (h.def.category === 'hq') { const d = this.d(u, h); if (d < bd) { bd = d; dest = { x: h.cx, z: h.cz }; } }
    if (this.side === 'french') for (const o of w.objectives.list) if (w.objectives.owner(o) === 'french') { const d = Math.hypot(o.x - u.cx, o.z - u.cz); if (d < bd) { bd = d; dest = { x: o.x, z: o.z }; } }
    if (!dest) return false;
    if (supplyPoint(w, u)) { u.orderHalt(); u.ai.mode = 'resupply'; return true; }
    const p = w.pf.nearestPassable(dest.x + (u.cx - dest.x) * 0.3, dest.z + (u.cz - dest.z) * 0.3, u.def.mobility);
    u.orderMove(p.x, p.z, u.facing, false); u.ai.mode = 'resupply';
    return true;
  }

  private fireDiscipline(u: Unit, foes: Unit[]) {
    if (!u.firearm || u.art) return;
    let nearest = Infinity;
    for (const f of foes) nearest = Math.min(nearest, this.d(u, f));
    if (u.def.category === 'cavalry') { u.setFireMode('hold'); return; }
    if (this.stealth) { u.setFireMode('hold'); return; }
    if (u.def.discipline === 'regular') u.setFireMode(nearest < 140 ? 'atWill' : u.canVolley ? 'volley' : 'independent');
    // irregulars stay hidden until in range (a lashkar on the heights opens with its long jezails at 500 m)
    else u.setFireMode(nearest < u.firearm.maxRangeM * 1.05 || foes.some(f => !f.isRouting && highFire(u, f, this.d(u, f))) ? 'atWill' : 'hold');
  }
  private home(u: Unit) { return u.ai.home as { x: number; z: number; facing: number }; }
  private goHome(u: Unit, run = false) {
    const h = this.home(u);
    if (Math.hypot(u.ax - h.x, u.az - h.z) > 25) { const p = this.w.pf.nearestPassable(h.x, h.z, u.def.mobility); h.x = p.x; h.z = p.z; u.orderMove(h.x, h.z, h.facing, run); u.ai.mode = 'return'; }
    else if (u.order.type === 'idle') { u.order.facing = h.facing; u.ai.mode = 'hold'; }
  }
  private cavalryThreat(u: Unit, foes: Unit[]) {
    return foes.find(f => f.def.category === 'cavalry' && !f.isRouting && this.d(u, f) < 260 && (f.charging || f.order.target === u || this.d(u, f) < 160));
  }
  /** vulnerability of a target to a rush or charge (0 = don't) */
  private vulnerability(f: Unit, from: Unit, foes: Unit[]) {
    if (f.removed || f.alive === 0) return 0;
    let v = 0.1;
    if (f.isRouting) v += 1.5;
    if (f.state === 'wavering') v += 0.8; else if (f.state === 'shaken') v += 0.35;
    if (f.formedFrac < 0.7 || f.pendingFormation) v += 0.4;
    if (f.formation === 'column' || f.formation === 'limbered') v += 0.4;
    if (f.formation === 'skirmish' || f.formation === 'extended') v += from.def.category === 'cavalry' ? 0.6 : 0.2;
    if (f.art) { const escorted = foes.some(o => o !== f && !o.art && o.def.category === 'infantry' && this.d(o, f) < 110 && !o.isRouting); v += escorted ? 0.2 : 1.0; }
    if (f.def.category === 'hq') v += 0.6;
    if (f.def.baggage) v += 1.1; // loot: the tribes went for the baggage before anything else
    // a garrison behind its walls is worn down by fire first, and rushed once its ammunition runs short
    if (f.occupying && avgCover(this.w, f) > 0.35 && !(f.firearm && f.ammo < f.ammoMax * 0.3)) v *= 0.4;
    if (f.ammo <= 0 && f.firearm) v += 0.6;
    // weak moments (owner, 2026-12-08): troops falling back, guns limbering or unlimbering, companies short of
    // ammunition or already fighting someone else, men worn out
    else if (f.firearm && f.ammo < f.ammoMax * 0.25) v += 0.4;
    if (f.order.type === 'withdraw' || (f.speedNow > 0.5 && f.order.type === 'move' && this.movingAway(f, from))) v += 0.7;
    if (f.art && (f.deployState === 'limbering' || f.deployState === 'deploying' || f.deployState === 'limbered')) v += 0.6;
    if (f.inMelee && !f.isRouting) v += 0.4;
    if (f.fatigue > 60) v += 0.25;
    const isolated = !foes.some(o => o !== f && !o.isRouting && this.d(o, f) < 170);
    if (isolated) v += 0.35;
    const rel = Math.abs(angleDiff(f.facing, yawTo(from.cx - f.cx, from.cz - f.cz)));
    if (rel > 1.2 && f.formation !== 'square') v += 0.5;
    if (f.formation === 'square' && f.formedFrac > 0.7 && from.def.category === 'cavalry') v = 0;
    if (f.alive > from.alive * 1.3 && !f.isRouting) v *= 0.6;
    if (f.state === 'steady' && f.formedFrac > 0.8 && f.def.discipline === 'regular' && rel < 1.0 && f.fireMode !== 'hold' && f.ammo > 0) v *= 0.45;
    return v;
  }
  private findCover(u: Unit, nearX: number, nearZ: number, radius: number, threats: Unit[]) {
    const w = this.w, t = w.terrain;
    let best = { x: nearX, z: nearZ }, bs = -Infinity;
    for (let k = 0; k < 36; k++) {
      const a = k * 2.399 + w.rng.next(), r = radius * Math.sqrt((k + 1) / 36);
      const x = nearX + Math.cos(a) * r, z = nearZ + Math.sin(a) * r;
      if (!t.inBounds(x, z, 20) || !w.pf.isPassable(x, z, u.def.mobility)) continue;
      const h = t.heightAt(x, z);
      let s = t.coverAt(x, z) * 2 + (t.groundAt(x, z) === Ground.Scree ? 0.4 : 0) + h / 120 - Math.hypot(x - u.cx, z - u.cz) / 300;
      for (const th of threats) {
        const seen = t.los(th.cx, th.cy + 2, th.cz, x, h + 1.4, z) > 0.2;
        if (seen) s -= th.art ? 1.2 : 0.4;
        const d = Math.hypot(th.cx - x, th.cz - z);
        if (d < 150) s -= (150 - d) / 100;
      }
      if (s > bs) { bs = s; best = { x, z }; }
    }
    return best;
  }
  /** a firing position for guns: high, with a view of the target area, not too close */
  private gunPosition(u: Unit, tx: number, tz: number, minR: number, maxR: number) {
    const w = this.w, t = w.terrain;
    let best = { x: u.cx, z: u.cz }, bs = -Infinity;
    for (let k = 0; k < 48; k++) {
      const a = w.rng.next() * Math.PI * 2, r = minR + (maxR - minR) * w.rng.next();
      const x = tx + Math.cos(a) * r, z = tz + Math.sin(a) * r;
      if (!t.inBounds(x, z, 30) || !w.pf.isPassable(x, z, 'guns')) continue;
      // must be on our side of the target relative to our current position
      if (Math.hypot(x - u.cx, z - u.cz) > Math.hypot(tx - u.cx, tz - u.cz) + 50) continue;
      const h = t.heightAt(x, z);
      const see = t.los(x, h + 1.5, z, tx, t.heightAt(tx, tz) + 1.5, tz);
      if (see < 0.3) continue;
      const s = h / 40 + see - Math.hypot(x - u.cx, z - u.cz) / 400;
      if (s > bs) { bs = s; best = { x, z }; }
    }
    return best;
  }
  /** is f moving away from the Afghans (its own rear) */
  private movingAway(f: Unit, from: Unit) {
    const r = this.w.rear(f.side);
    const vx = f.order.x - f.cx, vz = f.order.z - f.cz, L = Math.hypot(vx, vz);
    return L > 20 && (vx * r.x + vz * r.z) / L > 0.5 && Math.hypot(from.cx - f.cx, from.cz - f.cz) < 600;
  }

  /** the enemy's main body: centre, the direction it faces us, half its width (for flanking marches) */
  private frame: { cx: number; cz: number; fx: number; fz: number; half: number } | null = null;
  private foeFrame(foes: Unit[]) {
    const body = foes.filter(f => !f.isRouting && f.def.category !== 'cavalry');
    if (!body.length) return null;
    let cx = 0, cz = 0, n = 0;
    for (const f of body) { cx += f.cx * f.alive; cz += f.cz * f.alive; n += f.alive; }
    cx /= n; cz /= n;
    const r = this.w.rear(otherSide(this.side));
    const fx = -r.x, fz = -r.z;
    let half = 60;
    for (const f of body) half = Math.max(half, Math.abs((f.cx - cx) * fz - (f.cz - cz) * fx) + f.radius);
    return { cx, cz, fx, fz, half };
  }
  /** a point beyond an end of the enemy line, a little behind it: where a flanking band makes for */
  private flankPoint(u: Unit) {
    const F = this.frame; if (!F) return null;
    // the side the band is already on (or by turns)
    const lat = (u.cx - F.cx) * F.fz - (u.cz - F.cz) * F.fx;
    const sgn = u.ai.flankSide ??= (Math.abs(lat) > 40 ? Math.sign(lat) : (u.id % 2 ? 1 : -1));
    const px = F.cx + F.fz * sgn * (F.half + 220) - F.fx * 60, pz = F.cz - F.fx * sgn * (F.half + 220) - F.fz * 60;
    if (!this.w.terrain.inBounds(px, pz, 40)) return null;
    return this.w.pf.nearestPassable(px, pz, u.def.mobility);
  }

  /** the next stop on the way to (gx,gz), out of the enemy's sight if possible: dead ground, crops, forest, cover
   *  (owner, 2026-12-08: tribesmen should come on unseen and rush from the last cover). Run across open ground. */
  private hiddenHop(u: Unit, gx: number, gz: number, hop: number, foes: Unit[]) {
    const w = this.w, t = w.terrain;
    const threats = foes.filter(f => !f.isRouting && this.d(u, f) < 1300).sort((a, b) => this.d(u, a) - this.d(u, b)).slice(0, 8);
    const dist = Math.hypot(gx - u.cx, gz - u.cz);
    const bear = Math.atan2(gx - u.cx, gz - u.cz);
    const seen = (x: number, y: number, z: number) => { let k = 0; for (const f of threats) if (t.los(f.cx, f.cy + 2, f.cz, x, y, z) > 0.25) k++; return threats.length ? k / threats.length : 0; };
    let best = { x: u.cx, z: u.cz, open: true }, bs = -Infinity;
    for (let k = 0; k < 26; k++) {
      const a = bear + (w.rng.next() - 0.5) * 1.8, r = Math.min(dist, hop) * (0.55 + 0.6 * w.rng.next());
      const x = u.cx + Math.sin(a) * r, z = u.cz + Math.cos(a) * r;
      if (!t.inBounds(x, z, 25) || !w.pf.isPassable(x, z, u.def.mobility)) continue;
      const h = t.heightAt(x, z);
      const hid = 1 - seen(x, h + 1.4, z);
      const mx = (u.cx + x) / 2, mz = (u.cz + z) / 2;
      const midOpen = seen(mx, t.heightAt(mx, mz) + 1.4, mz);
      const progress = (dist - Math.hypot(gx - x, gz - z)) / Math.max(1, hop);
      let sc = progress * 1.2 + hid * 1.6 - midOpen * 0.6 + t.coverAt(x, z) * 1.4 + (t.crop[t.idxAt(x, z)] ? 0.5 : 0);
      for (const f of threats) { const d = Math.hypot(f.cx - x, f.cz - z); if (d < 160) sc -= (160 - d) / 90; }
      if (sc > bs) { bs = sc; best = { x, z, open: midOpen > 0.4 }; }
    }
    return best;
  }

  // ---------------- massing for a rush ----------------
  /** a band that wants to rush `target` joins (or starts) a gathering on it instead of going in alone */
  private joinGathering(u: Unit, target: Unit) {
    let g = this.gatherings.find(x => x.target === target || Math.hypot(x.target.cx - target.cx, x.target.cz - target.cz) < 120);
    if (!g) { g = { target, members: new Set(), t0: this.w.time, warned: false }; this.gatherings.push(g); }
    g.members.add(u);
    u.ai.mode = 'gather'; u.ai.modeT = this.w.time;
    // wait where they are (a short move into cover is let run on)
    if (u.order.type === 'attack' || (u.order.type === 'move' && Math.hypot(u.order.x - u.cx, u.order.z - u.cz) > 60)) u.orderHalt();
  }
  private runGatherings(foes: Unit[]) {
    const w = this.w;
    for (const g of this.gatherings.slice()) {
      const tg = g.target;
      for (const m of [...g.members]) if (m.removed || m.alive === 0 || m.isRouting || m.ai.mode !== 'gather') g.members.delete(m);
      const drop = () => { for (const m of g.members) { m.ai.mode = 'hold'; m.ai.cool = w.time; } this.gatherings.splice(this.gatherings.indexOf(g), 1); };
      if (tg.removed || tg.alive === 0 || !g.members.size || w.time - g.t0 > 40) { drop(); continue; }
      if (!foes.includes(tg)) { if (w.time - g.t0 > 30) drop(); continue; }
      // other bands near the target come in on it too
      if (g.members.size < 5) for (const o of w.units) {
        if (g.members.size >= 5) break;
        if (o.side !== this.side || o.removed || o.isRouting || o.alive < 30 || o.def.category !== 'infantry' || o.def.discipline !== 'irregular') continue;
        if (o.def.id === 'jezailchi' || o.ai.leaving || o.ai.pending || (o.ai.mode !== 'hold' && o.ai.mode !== 'advance')) continue;
        if (o.state !== 'steady' || o.confidence < 45 || this.d(o, tg) > 420) continue;
        g.members.add(o); o.ai.mode = 'gather'; o.ai.modeT = w.time; if (o.order.type === 'move') o.orderHalt();
      }
      const ready = [...g.members].filter(m => this.d(m, tg) < 340 && m.state !== 'wavering');
      const age = w.time - g.t0;
      // the drums and war cries before a rush: a warning for a watchful enemy
      // (no message: the player sees and hears it, or not – owner, 2026-12-08)
      const soft = tg.isRouting || tg.state === 'wavering' || tg.order.type === 'withdraw';
      // quick (owner, 2026-12-08: a long wait under volleys left them ready to flee); a band being shot up goes at once
      const hurt = ready.some(m => m.recentLoss > 3 || m.suppression > 35);
      const go = (ready.length >= Math.min(3, g.members.size) && age > 5) || (ready.length >= 2 && age > 10) || (ready.length >= 1 && age > 18) || ((soft || hurt) && ready.length >= 1 && age > 2);
      if (!go) continue;
      for (const m of ready) { m.setFormation('mass'); m.setFireMode('hold'); m.orderAttack(tg, true, true); m.ai.mode = 'rush'; m.ai.modeT = w.time; g.members.delete(m); }
      for (const m of g.members) { m.ai.mode = 'hold'; }
      this.gatherings.splice(this.gatherings.indexOf(g), 1);
    }
  }
  /** a rush that has started pulls in the bands waiting near the same target */
  private contagion(tg: Unit) {
    for (const o of this.w.units) {
      if (o.side !== this.side || o.removed || o.isRouting || o.def.category !== 'infantry' || o.def.discipline !== 'irregular' || o.def.id === 'jezailchi') continue;
      if (o.ai.mode !== 'gather' && o.ai.mode !== 'hold') continue;
      if (o.state === 'wavering' || this.d(o, tg) > 300 || o.alive < 30) continue;
      o.setFormation('mass'); o.orderAttack(tg, true, true); o.ai.mode = 'rush'; o.ai.modeT = this.w.time;
    }
    for (const g of this.gatherings) if (g.target === tg) g.members.clear();
  }

  private squareLogic(u: Unit, foes: Unit[]): boolean {
    if (this.w.terrain.nohorse[this.w.terrain.idxAt(u.cx, u.cz)] || this.w.strongpoint(u)) return false; // horse cannot get at them
    const w = this.w;
    const cav = this.cavalryThreat(u, foes);
    if (cav && u.formation !== 'square' && avgCover(w, u) < 0.3 && u.def.formations.includes('square') && u.state !== 'wavering') { u.setFormation('square'); u.orderHalt(); u.ai.squared = w.time; return true; }
    if (!cav && u.formation === 'square' && w.time - (u.ai.squared ?? 0) > 20) { u.setFormation(u.aiRole === 'attack' ? 'extended' : 'line'); return true; }
    return u.formation === 'square';
  }

  // ---------------- army plan (attack posture) ----------------
  private armyPlan(foes: Unit[]) {
    const w = this.w;
    const attackers = this.own().filter(u => u.aiRole === 'attack');
    if (!attackers.length) return;
    let cx = 0, cz = 0; for (const u of attackers) { cx += u.cx; cz += u.cz; } cx /= attackers.length; cz /= attackers.length;
    const open = this.openObjectives(cx, cz);
    const target = open[0] ?? null;
    if (target !== this.plan.target) { this.plan = { phase: target ? 'advance' : 'form', target, t0: w.time }; }
    if (!target) return;
    // assault when most attackers are close and the defenders are thinning or wavering
    const near = attackers.filter(u => Math.hypot(u.cx - target.x, u.cz - target.z) < 260);
    const defenders = foes.filter(f => Math.hypot(f.cx - target.x, f.cz - target.z) < 120 && !f.isRouting);
    const weak = defenders.length === 0 || defenders.every(f => f.state !== 'steady') || defenders.reduce((a, f) => a + f.alive, 0) < near.reduce((a, u) => a + u.alive, 0) * 0.5;
    if (this.plan.phase === 'advance' && near.length >= Math.ceil(attackers.length * Math.min(0.8, 0.6 * this.bar)) && (weak || w.time - this.plan.t0 > 600 * this.bar)) { this.plan.phase = 'assault'; this.plan.t0 = w.time; }
    if (this.plan.phase === 'assault' && !weak && w.time - this.plan.t0 > 150) { this.plan.phase = 'advance'; this.plan.t0 = w.time; }
    void foes;
  }

  // ---------------- regular infantry attacking ----------------
  private attacker(u: Unit, foes: Unit[]) {
    const w = this.w;
    if (this.squareLogic(u, foes)) return;
    const mode: Mode = u.ai.mode;
    const target = this.plan.target;
    if (!target) { if (u.order.type === 'idle') u.ai.mode = 'hold'; return; }
    if (u.formation !== 'extended' && u.formation !== 'line' && !u.pendingFormation && u.formation !== 'square') u.setFormation('extended');
    const dObj = Math.hypot(u.cx - target.x, u.cz - target.z);
    // a visible enemy within effective range: engage it (orderAttack approaches to standoff and fires)
    const eff = u.firearm ? u.firearm.effectiveRangeM : 200;
    let best: Unit | null = null, bs = 0;
    for (const f of foes) {
      if (f.isRouting || f.def.category === 'hq') continue;
      const d = this.d(u, f);
      if (d > eff * 1.8) continue;
      const s = (1 / (d + 40)) * (Math.hypot(f.cx - target.x, f.cz - target.z) < 150 ? 2 : 1) * (f.def.category === 'infantry' ? 1 : 0.6);
      if (s > bs) { bs = s; best = f; }
    }
    if (this.plan.phase === 'assault' && dObj < 300) {
      // go in with the bayonet against a weak defender, else occupy the objective
      const def = best && Math.hypot(best.cx - target.x, best.cz - target.z) < 140 ? best : null;
      if (def && (def.state !== 'steady' || def.alive < u.alive * 0.6) && u.state === 'steady' && mode !== 'charge' && !this.tooManyToCharge(u, def, foes)) {
        u.setFormation('line'); u.orderAttack(def, true, true); u.ai.mode = 'charge'; u.ai.modeT = w.time; return;
      }
      if (mode === 'charge') { const tg: Unit | null = u.order.target; if (!tg || tg.removed || tg.isRouting || w.time - u.ai.modeT > 40) u.ai.mode = 'secure'; else return; }
      if (dObj > 35 && mode !== 'secure') { u.orderMove(target.x + (w.rng.next() - 0.5) * 50, target.z + (w.rng.next() - 0.5) * 50, yawTo(target.x - u.cx, target.z - u.cz), false); u.ai.mode = 'secure'; return; }
      if (mode === 'secure' && u.order.type === 'idle') { if (best) u.orderAttack(best, false, false); u.ai.mode = 'engage'; }
      if (mode === 'secure') return;
    }
    if (best && (mode !== 'engage' || u.order.target !== best)) {
      // do not run ahead of the plan: engage from standoff
      u.orderAttack(best, false, false); u.ai.mode = 'engage'; u.ai.modeT = w.time; return;
    }
    if (best) return;
    // nothing to shoot at: advance on the objective, keeping pace with the army (slowest regulates)
    if (mode !== 'advance' || u.order.type === 'idle' || w.time - (u.ai.modeT ?? 0) > 30) {
      const others = this.own().filter(o => o.aiRole === 'attack' && o !== u);
      const behind = others.filter(o => Math.hypot(o.cx - target.x, o.cz - target.z) > dObj + 120).length;
      if (behind >= Math.ceil(others.length / 2) && dObj < 500) { if (u.order.type !== 'idle') u.orderHalt(); u.ai.mode = 'advance'; u.ai.modeT = w.time; return; }
      // approach to a point short of the objective, offset laterally per unit so they don't bunch
      const idx = others.filter(o => o.id < u.id).length;
      const lat = (idx - others.length / 2) * 45;
      const ang = yawTo(u.cx - target.x, u.cz - target.z);
      const stand = Math.max(60, dObj - 220);
      const px = target.x + Math.sin(ang) * stand + Math.cos(ang) * lat, pz = target.z + Math.cos(ang) * stand - Math.sin(ang) * lat;
      const p = w.pf.nearestPassable(px, pz, u.def.mobility);
      u.orderMove(p.x, p.z, yawTo(target.x - p.x, target.z - p.z), false);
      u.ai.mode = 'advance'; u.ai.modeT = w.time;
    }
  }

  // ---------------- regulars holding ----------------
  private regular(u: Unit, foes: Unit[]) {
    const w = this.w, h = this.home(u);
    const mode: Mode = u.ai.mode;
    const mine = this.obj(u.objective);
    // an outwork (the orchard) is not held to the last: before the enemy closes in strength they go back to the farm
    if (this.w.scenario.storm && mine && mine.id !== 'farm' && mode !== 'fallback' && !u.inMelee) {
      const by = foes.filter(f => !f.isRouting && f.def.category === 'infantry' && this.d(u, f) < 150).reduce((a, f) => a + f.alive, 0), y = this.w.scenario.storm.yard;
      if (by > u.alive * 2 || (by && foes.some(f => f.charging && f.order.target === u))) {
        const p = this.w.pf.nearestPassable(y.x + (u.id % 3 - 1) * 14, y.z + (u.id % 2 ? 9 : -9), 'foot');
        u.occupy = true; u.orderMove(p.x, p.z, h.facing, true); u.objective = 'farm'; u.ai.mode = 'fallback'; u.ai.modeT = w.time; return;
      }
    }
    if (this.squareLogic(u, foes)) return;
    // fall back from an objective that is being overrun to the next one behind
    if (mine && mode !== 'fallback') {
      const close = foes.filter(f => !f.isRouting && this.d(u, f) < 120 && f.def.category !== 'hq');
      const pressed = (u.state === 'wavering' && close.length > 0) || (Math.sign(mine.progress) === (this.side === 'british' ? -1 : 1) && Math.abs(mine.progress) > 0.3 && u.state !== 'steady');
      if (pressed) {
        const others = this.w.objectives.list.filter(o => o !== mine && this.w.objectives.owner(o) === this.side);
        const next = others.sort((a, b) => Math.hypot(a.x - u.cx, a.z - u.cz) - Math.hypot(b.x - u.cx, b.z - u.cz))[0];
        if (next) {
          u.orderMove(next.x + (w.rng.next() - 0.5) * 60, next.z + (w.rng.next() - 0.5) * 40, h.facing, true);
          u.objective = next.id; u.ai.mode = 'fallback'; u.ai.modeT = w.time;
          return;
        }
      }
    }
    if (mode === 'fallback') { if (u.order.type === 'idle') { u.ai.home = { x: u.ax, z: u.az, facing: h.facing }; u.ai.mode = 'hold'; } return; }
    if (mode === 'charge') {
      const tg: Unit | null = u.order.target;
      if (!tg || tg.removed || tg.isRouting || u.state !== 'steady' || w.time - u.ai.modeT > 45 || Math.hypot(u.ax - h.x, u.az - h.z) > 160) this.goHome(u, true);
      return;
    }
    if (u.state === 'steady' && u.confidence > 62 && !(w.scenario.storm && u.objective === 'farm')) { // (a garrison keeps to its walls)
      for (const f of foes) {
        const d = this.d(u, f);
        if (d < 170 && f.def.category === 'infantry' && this.vulnerability(f, u, foes) > 0.9 * BOLD[temperOf(u)] && !this.tooManyToCharge(u, f, foes)) { u.orderAttack(f, true, true); u.ai.mode = 'charge'; u.ai.modeT = w.time; return; }
      }
    }
    // a reserve reinforces a contested objective if its own is quiet
    if (mine && mode !== 'reinforce' && !u.ai.reinforced) {
      const quiet = !foes.some(f => Math.hypot(f.cx - mine.x, f.cz - mine.z) < 350);
      const contested = this.w.objectives.list.find(o => o !== mine && o.contested && this.w.objectives.owner(o) !== otherSide(this.side));
      if (quiet && contested && u.state === 'steady') {
        u.ai.reinforced = true;
        const k = 0.6;
        u.orderMove(contested.x + (u.cx - contested.x) * k * 0.3, contested.z + (u.cz - contested.z) * k * 0.3, yawTo(contested.x - u.cx, contested.z - u.cz), true);
        u.ai.mode = 'reinforce'; u.ai.modeT = w.time; return;
      }
    }
    if (mode === 'reinforce') { if (u.order.type === 'idle') { u.ai.home = { x: u.ax, z: u.az, facing: u.facing }; u.ai.mode = 'hold'; } return; }
    if (mode === 'return' && u.order.type === 'idle') u.ai.mode = 'hold';
    if (u.ai.mode === 'hold' && !u.inMelee) {
      if (Math.hypot(u.ax - h.x, u.az - h.z) > 40) this.goHome(u);
      const t = u.fireTarget ?? foes.filter(f => this.d(u, f) < 600).sort((a, b) => this.d(u, a) - this.d(u, b))[0];
      if (t && u.order.type === 'idle') u.order.facing = yawTo(t.cx - u.cx, t.cz - u.cz);
    }
  }

  // ---------------- tribal irregulars (both postures) ----------------
  private tribal(u: Unit, foes: Unit[]) {
    const w = this.w, h = this.home(u);
    const mode: Mode = u.ai.mode;
    if (mode === 'rush') {
      const tg: Unit | null = u.order.target;
      const done = !tg || tg.removed || tg.alive === 0 || (tg.isRouting && w.time - u.ai.modeT > 25) || (w.time - u.ai.modeT > (u.ai.wave ? 130 : 70) && !(u.ai.wave && u.inMelee && w.time - u.ai.modeT < 200)) || u.state === 'wavering';
      if (done) { u.setFormation('skirmish'); this.attacking || u.ai.arrived ? this.goCover(u) : this.goHome(u, true); u.ai.cool = w.time; }
      return;
    }
    if (mode === 'post') { this.atPost(u, foes); return; }
    const cav = this.cavalryThreat(u, foes);
    if (mode === 'gather') {
      // massing in cover for a rush (runGatherings sends them in); horse bearing down breaks it up
      if (cav && avgCover(w, u) < 0.25) { u.ai.mode = 'hold'; } else return;
    }
    if (mode === 'relocate' || mode === 'evade' || mode === 'advance' || mode === 'lure') {
      if (u.order.type === 'idle') { u.ai.mode = 'hold'; u.ai.home = { x: u.ax, z: u.az, facing: u.facing }; }
      return;
    }
    if (mode === 'return' && u.order.type === 'idle') u.ai.mode = 'hold';
    if (u.formation !== 'skirmish' && !u.pendingFormation && u.ai.mode === 'hold') u.setFormation('skirmish');
    const cool = w.time - (u.ai.cool ?? -99) > 30;
    if (cool && u.confidence > 52 + (this.barOf(u) - 1) * 30 && (u.state === 'steady' || u.state === 'shaken') && u.alive > 35) {
      let best: Unit | null = null, bs = 0;
      for (const f of foes) {
        const d = this.d(u, f);
        // a body falling back is worth going further for
        const reach = this.stealth ? 130 : f.order.type === 'withdraw' || f.isRouting ? 380 : 280;
        if (d > reach) continue;
        const v = this.vulnerability(f, u, foes) * (1.4 - d / reach);
        if (v > bs) { bs = v; best = f; }
      }
      // an attacking army goes in together (envelop.ts): a band by itself only at an enemy about to break
      const alone = this.attacking && !(w.op && w.op.def.kind !== 'relief') && this.env.company(u);
      if (best && bs > (alone ? Math.max(1.5, 1.8 * this.barOf(u)) : 0.85 * this.barOf(u))) {
        // a target broken or nearly so is rushed at once; otherwise the bands nearby mass first and go in together
        if (alone || best.isRouting || bs > 2.2 * this.barOf(u)) {
          u.setFormation('mass'); u.orderAttack(best, true, true); u.ai.mode = 'rush'; u.ai.modeT = w.time;
          this.contagion(best);
        } else this.joinGathering(u, best);
        return;
      }
    }
    if (cav && avgCover(w, u) < 0.25) { const p = this.findCover(u, u.cx, u.cz, 120, [cav]); u.orderMove(p.x, p.z, u.facing, true); u.ai.mode = 'evade'; return; }
    // don't stand and die (owner, 2026-12-08): under shellfire, pinned, or shot at in the open from beyond the
    // reach of their own muskets, the band pulls back out of sight and comes on again later
    const artThreat = foes.filter(f => f.art && f.deployState === 'deployed' && f.fireTarget === u);
    const outranged = u.recentLoss > 3 && avgCover(w, u) < 0.2 && u.firearm
      && foes.some(f => f.fireTarget === u && !f.art && this.d(u, f) > u.firearm!.effectiveRangeM * 1.1);
    if ((u.suppression > (temperOf(u) === 'cautious' ? 45 : temperOf(u) === 'dashing' ? 65 : 55) || (artThreat.length && u.recentLoss > 4) || outranged) && w.time - (u.ai.relocT ?? -99) > 40) {
      const r = w.rear(this.side);
      const p = this.hiddenHop(u, u.cx + r.x * 220, u.cz + r.z * 220, 200, foes);
      u.orderMove(p.x, p.z, u.facing, true); u.ai.mode = 'relocate'; u.ai.relocT = w.time;
      u.ai.harassT = w.time + 20; // and wait a while before coming on again
      return;
    }
    const pressing = foes.find(f => f.def.category === 'infantry' && !f.isRouting && f.state === 'steady' && this.d(u, f) < 110 && f.alive > u.alive * 0.6);
    if (pressing && w.time - (u.ai.relocT ?? -99) > 25) {
      // a company that follows them out on its own is drawn back onto the other bands, who then rush it
      const alone = !foes.some(o => o !== pressing && !o.isRouting && this.d(o, pressing) < 170);
      const friends = alone ? this.own().filter(o => o !== u && o.def.discipline === 'irregular' && o.def.category === 'infantry' && o.def.id !== 'jezailchi' && this.d(o, u) < 320 && o.state === 'steady') : [];
      if (friends.length) {
        let fx = 0, fz = 0; for (const o of friends) { fx += o.cx; fz += o.cz; } fx /= friends.length; fz /= friends.length;
        const p = this.findCover(u, fx + (fx - pressing.cx) * 0.3, fz + (fz - pressing.cz) * 0.3, 70, [pressing]);
        u.orderMove(p.x, p.z, yawTo(pressing.cx - p.x, pressing.cz - p.z), true); u.ai.mode = 'lure'; u.ai.relocT = w.time;
        for (const o of friends) if (o.ai.mode === 'hold' || o.ai.mode === 'advance') this.joinGathering(o, pressing);
        return;
      }
      if (u.state !== 'steady') {
        const away = yawTo(u.cx - pressing.cx, u.cz - pressing.cz);
        const p = this.findCover(u, u.cx + Math.sin(away) * 140, u.cz + Math.cos(away) * 140, 80, [pressing]);
        u.orderMove(p.x, p.z, yawTo(pressing.cx - p.x, pressing.cz - p.z), true); u.ai.mode = 'relocate'; u.ai.relocT = w.time; return;
      }
    }
    if (this.holdFarm(u, foes)) return;
    // work forward unseen, by dead ground and cover; flanking bands make for the ends of the enemy line
    // while the regulars and marksmen hold its front with fire
    if (u.ai.mode === 'hold' && u.state === 'steady' && w.time - (u.ai.harassT ?? -99) > (this.raid ? 5 : this.attacking || u.ai.arrived ? 30 : 55)) {
      let near: Unit | null = null, nd = Infinity;
      for (const f of foes) { if (f.isRouting || f.def.category === 'hq') continue; const d = this.d(u, f); if (d < nd) { nd = d; near = f; } }
      const flank = u.aiRole === 'flank' && !this.raid && near && nd > 300 ? this.flankPoint(u) : null;
      const goalObj = this.attacking ? this.openObjectives(u.cx, u.cz)[0] : null;
      const gx = flank ? flank.x : near ? near.cx : goalObj ? goalObj.x : 0, gz = flank ? flank.z : near ? near.cz : goalObj ? goalObj.z : 0;
      const any = flank || near || goalObj;
      const dist = any ? Math.hypot(gx - u.cx, gz - u.cz) : Infinity;
      const stop = this.stealth ? 95 : flank ? 40 : this.attacking || u.ai.arrived ? 200 : 260;
      if (any && dist > stop && (dist < 1400 || u.ai.arrived || flank)) {
        if (this.ground.creep(u, gx, gz, stop, null, 420)) { u.ai.mode = 'advance'; u.ai.harassT = w.time; return; }
        const p = this.hiddenHop(u, gx, gz, Math.min(220, dist - stop * 0.8), foes);
        if (Math.hypot(p.x - u.cx, p.z - u.cz) > 25) {
          u.orderMove(p.x, p.z, near ? yawTo(near.cx - p.x, near.cz - p.z) : u.facing, p.open);
          u.ai.mode = 'advance'; u.ai.harassT = w.time; return;
        }
      }
    }
    if (u.ai.mode === 'hold' && !this.attacking && !u.ai.arrived && u.aiRole === 'hold' && Math.hypot(u.ax - h.x, u.az - h.z) > 50) this.goHome(u);
  }
  /** take up a walled farm or garden within reach and fight from its walls (ai/ground.ts): marksmen in any army, and bands
   *  in a defending one. True while it is held or on the way there. */
  private holdFarm(u: Unit, foes: Unit[]): boolean {
    const w = this.w, f = u.ai.farm as { x: number; z: number; t: number } | undefined;
    if (f) {
      if (u.order.type !== 'idle') return true;
      const near = foes.some(o => !o.isRouting && Math.hypot(o.cx - f.x, o.cz - f.z) < 480);
      // the fight has gone elsewhere, or the walls have been knocked about their ears
      if (Math.hypot(u.ax - f.x, u.az - f.z) > 45 || (!near && w.time - f.t > 90) || (u.recentLoss > 8 && foes.some(o => o.art && o.fireTarget === u))) { u.ai.farm = undefined; u.ai.farmT = w.time; u.occupy = false; return false; }
      if (near) f.t = w.time;
      u.occupy = true; u.ai.home = { x: f.x, z: f.z, facing: u.facing };
      return true;
    }
    if (u.occupy || u.ai.mode !== 'hold' || u.state !== 'steady' || w.time - (u.ai.farmT ?? -99) < 45 || (this.attacking && u.def.id !== 'jezailchi') || (w.op && w.op.def.kind !== 'relief')) return false;
    u.ai.farmT = w.time;
    if (avgCover(w, u) > 0.45) return false;
    const p = this.ground.farm(u, foes, u.aiRole === 'hold' ? 260 : 380); if (!p) return false;
    u.ai.farm = { x: p.x, z: p.z, t: w.time }; u.occupy = true;
    if (!this.ground.creep(u, p.x, p.z, 0, null)) u.orderMove(p.x, p.z, null, true);
    else u.queue.push({ type: 'move', x: p.x, z: p.z, facing: u.facing, target: null, run: true, charge: false, keepFacing: false });
    u.ai.mode = 'advance';
    return true;
  }
  /** told off for a concerted attack (envelop.ts): it keeps to its post, unless the enemy comes to it or it is shot out of it */
  private atPost(u: Unit, foes: Unit[]) {
    const w = this.w;
    const tg = foes.filter(f => f.def.category !== 'cavalry' && (this.d(u, f) < 90 || (this.d(u, f) < 200 && (f.isRouting || f.state === 'wavering')))).sort((a, b) => this.d(u, a) - this.d(u, b))[0];
    if (tg && u.state !== 'wavering' && !u.inMelee) { u.setFormation('mass'); u.orderAttack(tg, true, true); u.ai.mode = 'rush'; u.ai.modeT = w.time; return; }
    const shelled = u.recentLoss > 4 && foes.some(f => f.art && f.fireTarget === u);
    if ((u.suppression > 65 || shelled || u.state === 'wavering') && w.time - (u.ai.relocT ?? -99) > 60 && !u.inMelee) {
      const near = foes.filter(f => !f.isRouting).sort((a, b) => this.d(u, a) - this.d(u, b))[0]; if (!near) return;
      const d = Math.max(1, this.d(u, near));
      const p = this.hiddenHop(u, u.cx + (u.cx - near.cx) / d * 160, u.cz + (u.cz - near.cz) / d * 160, 160, foes);
      u.orderMove(p.x, p.z, yawTo(near.cx - p.x, near.cz - p.z), true); u.ai.mode = 'relocate'; u.ai.relocT = w.time;
    }
  }
  /** ghazis wait hidden, then rush the nearest worthwhile target and keep going until they win or break */
  private ghazi(u: Unit, foes: Unit[]) {
    const w = this.w;
    if (u.ai.mode === 'post') { this.atPost(u, foes); return; }
    if (u.ai.mode === 'relocate') { if (u.order.type === 'idle') u.ai.mode = 'hold'; return; }
    if (u.ai.mode === 'rush') {
      const tg: Unit | null = u.order.target;
      if (tg && !tg.removed && tg.alive > 0 && !(tg.isRouting && w.time - u.ai.modeT > 30)) return;
      u.ai.mode = 'hold'; u.orderHalt();
    }
    // in an attacking army they go in with the rest (envelop.ts), by themselves only at what is close or breaking
    const alone = this.attacking && !(w.op && w.op.def.kind !== 'relief') && this.env.company(u);
    const reach = this.stealth ? 130 : alone ? 220 : this.attacking ? 600 : 420;
    let best: Unit | null = null, bs = 0;
    for (const f of foes) {
      if (f.isRouting) continue;
      const d = this.d(u, f);
      if (d > reach) continue;
      const v = (0.6 + this.vulnerability(f, u, foes)) * (1.3 - d / reach) * (f.art ? 1.4 : 1);
      if (v > bs) { bs = v; best = f; }
    }
    if (best && bs > (alone ? 1.3 : 0.5) * this.barOf(u) && u.state !== 'wavering') {
      u.setFormation('mass'); u.setFireMode('hold');
      u.orderAttack(best, true, true); u.ai.mode = 'rush'; u.ai.modeT = w.time;
      this.contagion(best);
      return;
    }
    // attacking army: close the distance through cover; defending: stay concealed at home
    if (this.attacking && u.order.type === 'idle' && w.time - (u.ai.harassT ?? -99) > 25) {
      const goal = this.openObjectives(u.cx, u.cz)[0];
      let near: Unit | null = null, nd = Infinity;
      for (const f of foes) { const d = this.d(u, f); if (d < nd && !f.isRouting) { nd = d; near = f; } }
      const gx = near ? near.cx : goal?.x, gz = near ? near.cz : goal?.z;
      if (gx === undefined || gz === undefined) return;
      const dist = Math.hypot(gx - u.cx, gz - u.cz);
      if (dist < (this.stealth ? 100 : 200)) return;
      if (this.ground.creep(u, gx, gz, this.stealth ? 95 : 180, null, 400)) { u.ai.harassT = w.time; return; }
      const p = this.hiddenHop(u, gx, gz, Math.min(200, dist - 160), foes);
      u.orderMove(p.x, p.z, yawTo(gx - p.x, gz - p.z), p.open); u.ai.harassT = w.time;
    } else if (!this.attacking && u.order.type === 'idle') this.goHome(u);
  }

  private goCover(u: Unit) { const p = this.findCover(u, u.cx, u.cz, 80, []); u.orderMove(p.x, p.z, u.facing, true); u.ai.mode = 'relocate'; }

  // ---------------- jezail marksmen ----------------
  private sniper(u: Unit, foes: Unit[]) {
    const w = this.w;
    if (u.ai.mode === 'relocate' || u.ai.mode === 'advance') { if (u.order.type === 'idle') { u.ai.mode = 'hold'; u.ai.home = { x: u.ax, z: u.az, facing: u.facing }; } return; }
    const close = foes.filter(f => !f.isRouting && this.d(u, f) < 210 && f.def.category !== 'hq');
    if (close.length && w.time - (u.ai.relocT ?? -99) > 20) {
      const th = close[0];
      const away = yawTo(u.cx - th.cx, u.cz - th.cz);
      let best = { x: u.cx, z: u.cz }, bh = -Infinity;
      for (let k = 0; k < 30; k++) {
        const a = away + (w.rng.next() - 0.5) * 1.8, r = 140 + w.rng.next() * 140;
        const x = u.cx + Math.sin(a) * r, z = u.cz + Math.cos(a) * r;
        if (!w.terrain.inBounds(x, z, 25) || !w.pf.isPassable(x, z, 'hillfoot')) continue;
        const hgt = w.terrain.heightAt(x, z) + w.terrain.coverAt(x, z) * 30;
        if (hgt > bh) { bh = hgt; best = { x, z }; }
      }
      u.orderMove(best.x, best.z, yawTo(th.cx - best.x, th.cz - best.z), true);
      u.ai.mode = 'relocate'; u.ai.relocT = w.time; return;
    }
    if (this.holdFarm(u, foes)) return;
    if (u.formation !== 'skirmish') u.setFormation('skirmish');
    // nothing in range for a while: creep to a high spot nearer the enemy
    if (!u.fireTarget && w.time - (u.ai.harassT ?? -99) > 45) {
      let near: Unit | null = null, nd = Infinity;
      for (const f of foes) { const d = this.d(u, f); if (d < nd) { nd = d; near = f; } }
      if (near && nd > 350 && nd < 1200) {
        let best = { x: u.cx, z: u.cz }, bh = -Infinity;
        for (let k = 0; k < 30; k++) {
          const a = yawTo(near.cx - u.cx, near.cz - u.cz) + (w.rng.next() - 0.5) * 1.4, r = 120 + w.rng.next() * 120;
          const x = u.cx + Math.sin(a) * r, z = u.cz + Math.cos(a) * r;
          if (!w.terrain.inBounds(x, z, 25) || !w.pf.isPassable(x, z, 'hillfoot')) continue;
          const hgt = w.terrain.heightAt(x, z) + w.terrain.coverAt(x, z) * 30;
          if (hgt > bh) { bh = hgt; best = { x, z }; }
        }
        u.orderMove(best.x, best.z, yawTo(near.cx - best.x, near.cz - best.z), false);
        u.ai.mode = 'advance'; u.ai.harassT = w.time; return;
      }
    }
    const t = u.fireTarget;
    if (t && u.order.type === 'idle') u.order.facing = yawTo(t.cx - u.cx, t.cz - u.cz);
  }

  // ---------------- cavalry ----------------
  private cavalry(u: Unit, foes: Unit[]) {
    const w = this.w;
    const mode: Mode = u.ai.mode;
    if (mode === 'charge') {
      const tg: Unit | null = u.order.target;
      const squareUp = tg && tg.formation === 'square' && tg.formedFrac > 0.7 && !tg.isRouting;
      const spent = u.inMelee && u.meleeT > 10;
      if (!tg || tg.removed || squareUp || spent || u.cohesion < 35 || u.state === 'wavering' || w.time - u.ai.modeT > 60) {
        this.goHome(u, true); u.ai.cool = w.time;
      }
      return;
    }
    if (mode === 'return' || mode === 'escort') { if (u.order.type === 'idle') u.ai.mode = 'hold'; }
    if (w.time - (u.ai.cool ?? -99) < 25 || u.state !== 'steady' || u.confidence < 55) return;
    let best: Unit | null = null, bs = 0;
    for (const f of foes) {
      const d = this.d(u, f);
      if (d > 650) continue;
      if (!w.pf.connected(u.cx, u.cz, f.cx, f.cz, 'mounted')) continue;
      if (avgCover(w, f) > 0.45) continue;
      const v = this.vulnerability(f, u, foes) * (1.3 - d / 650);
      if (v > bs) { bs = v; best = f; }
    }
    if (best && bs > 0.95 * this.barOf(u)) {
      u.orderAttack(best, true, true); u.ai.mode = 'charge'; u.ai.modeT = w.time;
      return;
    }
    // attacking: follow the infantry at a distance, on a flank; defending: stay home
    if (this.attacking && u.ai.mode === 'hold' && w.time - (u.ai.modeT ?? -99) > 40) {
      const inf = this.own().filter(o => o.aiRole === 'attack');
      if (inf.length) {
        let cx = 0, cz = 0; for (const o of inf) { cx += o.cx; cz += o.cz; } cx /= inf.length; cz /= inf.length;
        const r = w.rear(this.side), fy = w.frontYaw(this.side);
        const side = u.id % 2 ? 1 : -1;
        const p = w.pf.nearestMain(cx + r.z * side * 180 + r.x * 140, cz - r.x * side * 180 + r.z * 140, 'mounted');
        if (Math.hypot(p.x - u.cx, p.z - u.cz) > 80) { u.orderMove(p.x, p.z, fy, false); u.ai.mode = 'escort'; u.ai.modeT = w.time; u.ai.home = { x: p.x, z: p.z, facing: fy }; }
      }
    }
  }

  // ---------------- artillery ----------------
  private battery(u: Unit, foes: Unit[]) {
    if (this.w.scenario.storm) { if (u.deployState === 'limbered' && u.order.type === 'idle') u.startDeploy(); return; } // (in position from the start)
    const w = this.w;
    if (!u.art) return;
    const guarded = this.own().some(o => o !== u && o.def.category === 'infantry' && this.d(o, u) < 130);
    // threatened guns limber and fall back towards friends
    const threat = foes.find(f => !f.isRouting && (f.def.category === 'cavalry' ? this.d(u, f) < 300 : this.d(u, f) < 150));
    if (threat && !guarded && u.ai.mode !== 'evade' && u.def.id !== 'afghan_battery') {
      const friends = this.own().filter(o => o !== u && o.def.category === 'infantry');
      const f = friends.sort((a, b) => this.d(a, u) - this.d(b, u))[0];
      const r = w.rear(this.side);
      const p = f ? w.pf.nearestPassable(f.cx + r.x * 40, f.cz + r.z * 40, 'guns') : w.pf.nearestPassable(u.cx + r.x * 200, u.cz + r.z * 200, 'guns');
      u.orderMove(p.x, p.z, u.facing, false); u.ai.mode = 'evade'; u.ai.modeT = w.time; return;
    }
    if (u.ai.mode === 'evade') { if (u.order.type === 'idle' && u.deployState === 'limbered') { u.startDeploy(); u.ai.mode = 'hold'; } return; }
    if (!this.attacking) {
      if (u.deployState === 'limbered' && u.order.type === 'idle') u.startDeploy();
      return;
    }
    if (w.scenario.op?.gunsStand && this.side === 'french' && u.deployState === 'deployed'
      && foes.some(f => !f.isRouting && this.d(u, f) < u.art!.effectiveRangeM && w.terrain.los(u.cx, u.cy + 1.5, u.cz, f.cx, f.cy + 1.5, f.cz) > 0.3)) return;
    // attacking: move to a position with a view of the current target objective, within effective range
    const target = this.plan.target;
    if (!target) return;
    if (u.ai.mode === 'advance') { if (u.order.type === 'idle' && u.deployState === 'limbered') u.startDeploy(); if (u.deployState === 'deployed') u.ai.mode = 'hold'; return; }
    const dObj = Math.hypot(u.cx - target.x, u.cz - target.z);
    const eff = u.art.effectiveRangeM;
    const sees = w.terrain.los(u.cx, u.cy + 1.5, u.cz, target.x, w.terrain.heightAt(target.x, target.z) + 1.5, target.z) > 0.3;
    if ((dObj > eff * 0.95 || !sees) && w.time - (u.ai.modeT ?? -99) > 60 && u.ai.lastTarget !== target.id + Math.floor(w.time / 240)) {
      const p = this.gunPosition(u, target.x, target.z, Math.min(eff * 0.45, 450), Math.min(eff * 0.85, 900));
      if (Math.hypot(p.x - u.cx, p.z - u.cz) > 60) { u.orderMove(p.x, p.z, yawTo(target.x - p.x, target.z - p.z), false); u.ai.mode = 'advance'; u.ai.modeT = w.time; u.ai.lastTarget = target.id + Math.floor(w.time / 240); return; }
    }
    if (u.deployState === 'limbered' && u.order.type === 'idle') u.startDeploy();
  }

  // ---------------- headquarters ----------------
  private hq(u: Unit, foes: Unit[]) {
    const w = this.w;
    const threat = foes.find(f => !f.isRouting && this.d(u, f) < 220);
    const inf = this.own().filter(o => o.def.category === 'infantry');
    if (!inf.length) return;
    let cx = 0, cz = 0; for (const o of inf) { cx += o.cx; cz += o.cz; } cx /= inf.length; cz /= inf.length;
    const r = w.rear(this.side);
    const want = w.pf.nearestMain(cx + r.x * 220, cz + r.z * 220, 'mounted');
    if (threat || Math.hypot(want.x - u.cx, want.z - u.cz) > 150) {
      if (w.time - (u.ai.modeT ?? -99) > 20) { u.orderMove(want.x, want.z, w.frontYaw(this.side), !!threat); u.ai.modeT = w.time; }
    }
  }
}

export { clamp };
