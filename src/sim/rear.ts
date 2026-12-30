// What goes on behind the fighting line (owner, 2026-12-25; stage 3 of the realism list), for both sides and always on:
// mules bring cartridges and shells to units running short, water carriers go out to thirsty men, and bearers bring in
// the wounded. Each party is seen on the field, takes the time its road takes, and can be shot down or cut off.
//  - Cartridges come out of the side's reserve (`World.reserve`), shells out of `Rear.shells`; what a lost party carried
//    is lost, and half of it falls to the enemy.
//  - Of the men hit, those not killed lie where they fell (`hurt`) until bearers fetch them. Comrades close by look after
//    them, which takes a few rifles out of the line, and a company falling back takes some of its own along, more slowly.
//    British wounded left to the enemy are killed (documented on the frontier); Afghans are only counted as left.
// The loads, paces and shares are the game's own.
import type { World } from './world';
import type { Unit, Soldier } from './unit';
import type { Side } from '../data/units';
import { Ground } from '../terrain/terrain';
import type { ShellType } from '../data/weapons';
import { SUPPLY_RADIUS, supplyPoint } from './supply';
import { clamp } from '../core/math';

export type Load = 'ammo' | 'shells' | 'water' | 'bearers';
/** a man hit and not killed, lying where he fell */
export interface Hurt { u: Unit; s: Soldier; claimed: boolean; overT: number }
export interface Party {
  id: number; side: Side; load: Load;
  x: number; z: number; px: number; pz: number; yaw: number; v: number;
  /** how far it has walked (m), for its step */ walked: number;
  path: { x: number; z: number }[]; i: number; repathT: number;
  state: 'out' | 'busy' | 'back'; t: number;
  /** the unit it is making for (not bearers) */
  u?: Unit;
  amount: number;
  /** bearers: the men they are to fetch, then carry */
  men: Hurt[];
}

const LIMIT: Record<Side, Record<Load, number>> = { british: { ammo: 3, shells: 2, water: 3, bearers: 4 }, french: { ammo: 2, shells: 1, water: 2, bearers: 3 } };
/** cartridges to a party of two laden mules */
export const MULE_LOAD: Record<Side, number> = { british: 2400, french: 1000 };
const PACE: Record<Load, number> = { ammo: 1.9, shells: 1.9, water: 1.7, bearers: 1.5 }, CARRYING = 1.1;
const PER_PARTY = 4;

const total = (u: Unit) => Object.values(u.shells).reduce((a, n) => a + (n ?? 0), 0);
export const shellsFull = (u: Unit) => Object.values(u.art?.ammo ?? {}).reduce((a, n) => a + (n ?? 0), 0) * 2;

export class Rear {
  parties: Party[] = [];
  hurt: Hurt[] = [];
  /** shells still in the wagons and on the mules at the rear */
  shells: Record<Side, number> = { british: 0, french: 0 };
  saved: Record<Side, number> = { british: 0, french: 0 };
  left: Record<Side, number> = { british: 0, french: 0 };
  private n = 0;
  private toldT: Record<string, number> = {};
  constructor(private w: World) {}

  begin() { for (const s of ['british', 'french'] as Side[]) this.shells[s] = Math.round(this.w.units.filter(u => u.side === s && u.art).reduce((a, u) => a + shellsFull(u), 0) * 0.35); }

  /** where the reserve, the water and the surgeon are: with the headquarters, else with the baggage */
  base(side: Side): { x: number; z: number } | null {
    const ok = (u: Unit) => u.side === side && !u.removed && !u.isRouting && u.alive > 0;
    const h = this.w.units.find(u => ok(u) && u.def.category === 'hq') ?? this.w.units.find(u => ok(u) && u.def.baggage);
    return h ? { x: h.cx, z: h.cz } : null;
  }
  /** a party on its way to this unit */
  coming(u: Unit, load?: Load): Party | undefined { return this.parties.find(p => p.u === u && p.state === 'out' && (!load || p.load === load)); }

  fell(u: Unit, s: Soldier) { if (!u.def.baggage && s.kind !== 'gun') this.hurt.push({ u, s, claimed: false, overT: 0 }); }

  private foeNear(side: Side, x: number, z: number, r: number, men = 10) {
    return this.w.units.some(e => e.side !== side && !e.removed && !e.isRouting && e.alive >= men && !e.ai.stranded && Math.hypot(e.cx - x, e.cz - z) < r + Math.min(25, e.radius * 0.5));
  }
  private say(side: Side, key: string, text: string, gap = 60) {
    if (side !== this.w.playerSide || this.w.time - (this.toldT[key] ?? -999) < gap) return;
    this.toldT[key] = this.w.time; this.w.message(text, side);
  }
  private send(side: Side, load: Load, at: { x: number; z: number }, amount: number, u?: Unit, men: Hurt[] = []) {
    this.parties.push({ id: ++this.n, side, load, x: at.x, z: at.z, px: at.x, pz: at.z, yaw: 0, v: 0, walked: 0, path: [], i: 0, repathT: 0, state: 'out', t: 0, u, amount, men });
  }

  update(dt: number) {
    for (const p of this.parties.slice()) this.go(p, dt);
    if (this.w.tick % 60 === 41) { this.tend(); this.despatch('british'); this.despatch('french'); }
  }

  // ---------------- who needs what ----------------
  private despatch(side: Side) {
    const w = this.w, at = this.base(side); if (!at) return;
    const out = (l: Load) => this.parties.filter(p => p.side === side && p.load === l).length;
    const far = (u: Unit) => Math.hypot(u.cx - at.x, u.cz - at.z);
    const units = w.units.filter(u => u.side === side && !u.removed && !u.isRouting && u.alive > 0 && !u.def.baggage && !u.ai.stranded && !u.ai.leaving).sort((a, b) => far(a) - far(b));
    for (const u of units) {
      const need = !u.firearm || u.def.noResupply || u.art || u.def.category === 'hq' ? 0 : Math.round(u.ammoMax * u.alive / Math.max(1, u.startMen)) - u.ammo;
      if (need > u.ammoMax * 0.4 && u.ammo < need && w.reserve[side] > 0 && u.def.category === 'infantry' && !supplyPoint(w, u) && out('ammo') < LIMIT[side].ammo && !this.coming(u, 'ammo') && !this.foeNear(side, u.cx, u.cz, 45)) {
        const n = Math.min(need, MULE_LOAD[side], w.reserve[side]);
        w.reserve[side] -= n; this.send(side, 'ammo', at, n, u);
        this.say(side, 'ammo' + u.id, `Pack animals with cartridges are going up to ${u.short}`, 120);
      }
      if (u.art && total(u) < shellsFull(u) * 0.35 && this.shells[side] > 0 && out('shells') < LIMIT[side].shells && !this.coming(u, 'shells') && u.deployState !== 'limbering') {
        const n = Math.min(24, this.shells[side], shellsFull(u) - total(u));
        this.shells[side] -= n; this.send(side, 'shells', at, n, u);
        this.say(side, 'shells' + u.id, `Shells are going up to ${u.short}`, 120);
      }
      if (u.thirst > 50 && u.speedNow < 0.4 && far(u) > 70 && out('water') < LIMIT[side].water && !this.coming(u, 'water') && !this.foeNear(side, u.cx, u.cz, 60)) this.send(side, 'water', at, 55, u);
    }
    // bearers go to the nearest men lying clear of the enemy
    if (out('bearers') < LIMIT[side].bearers) {
      const lying = this.hurt.filter(h => h.u.side === side && !h.claimed && !h.u.inMelee);
      let best: Hurt | null = null, bd = 900;
      for (const h of lying) { const d = Math.hypot(h.s.x - at.x, h.s.z - at.z); if (d < bd && !this.foeNear(side, h.s.x, h.s.z, 110)) { bd = d; best = h; } }
      if (best) {
        const b = best, men = lying.filter(h => Math.hypot(h.s.x - b.s.x, h.s.z - b.s.z) < 30).slice(0, PER_PARTY);
        for (const h of men) h.claimed = true;
        this.send(side, 'bearers', at, 0, undefined, men);
      }
    }
  }

  // ---------------- on the road ----------------
  private goal(p: Party): { x: number; z: number } | null {
    if (p.state === 'back') return this.base(p.side);
    if (p.load === 'bearers') return p.men.length ? { x: p.men[0].s.x, z: p.men[0].s.z } : null;
    return p.u ? { x: p.u.cx, z: p.u.cz } : null;
  }
  private go(p: Party, dt: number) {
    const w = this.w, t = w.terrain;
    p.px = p.x; p.pz = p.z; p.t += dt; p.v = 0;
    if (p.state === 'out' && p.load !== 'bearers' && (!p.u || p.u.removed || p.u.isRouting || p.u.alive === 0)) { p.state = 'back'; p.path = []; p.repathT = 0; }
    const danger = w.tick % 30 === p.id % 30;
    if (danger && this.foeNear(p.side, p.x, p.z, 22)) { this.lose(p, true); return; }
    // shot at on the way, as a galloper is: a small mark, but a slow one
    if (danger && p.state !== 'busy') for (const e of w.units) {
      if (e.side === p.side || e.removed || !e.firearm || e.art || e.isRouting || e.inMelee || e.fireMode === 'hold' || e.ammo <= 0) continue;
      const d = Math.hypot(e.cx - p.x, e.cz - p.z); if (d > 260) continue;
      const g = t.heightAt(p.x, p.z); if (t.los(e.cx, e.cy + 1.6, e.cz, p.x, g + 1.4, p.z, w.smoke) < 0.3) continue;
      if (w.rng2.chance((p.load === 'bearers' ? 0.004 : 0.007) * (1 - d / 300) * Math.min(1, e.alive / 80))) { this.lose(p, false); return; }
    }
    if (p.state === 'busy') { this.busy(p); return; }
    const g = this.goal(p); if (!g) { this.end(p); return; }
    const left = Math.hypot(g.x - p.x, g.z - p.z);
    if (left < (p.state === 'back' ? 25 : p.load === 'bearers' ? 4 : 12)) {
      if (p.state === 'back') { this.end(p); return; }
      p.state = 'busy'; p.t = 0; return;
    }
    if (w.time > p.repathT && w.routeAllowed()) { p.path = w.pf.find(p.x, p.z, g.x, g.z, 'foot'); p.i = 0; p.repathT = w.time + 15; }
    let q = p.path[p.i];
    while (q && Math.hypot(q.x - p.x, q.z - p.z) < 3) q = p.path[++p.i];
    const to = q && left > 15 ? q : g, dx = to.x - p.x, dz = to.z - p.z, L = Math.hypot(dx, dz) || 1;
    p.v = (p.load === 'bearers' && p.state === 'back' ? CARRYING : PACE[p.load]) * clamp(t.speedFactor(p.x, p.z, dx / L, dz / L, 'foot', 0.6), 0.3, 1);
    p.x += dx / L * p.v * dt; p.z += dz / L * p.v * dt; p.yaw = Math.atan2(dx, dz); p.walked += p.v * dt;
    if (p.load === 'bearers' && p.state === 'back') for (const h of p.men) { h.s.x = h.s.px = p.x; h.s.z = h.s.pz = p.z; }
  }
  /** unloading, giving out water, or lifting the wounded */
  private busy(p: Party) {
    const w = this.w;
    if (p.load === 'bearers') {
      if (p.t < 8) return;
      p.men = p.men.filter(h => this.hurt.includes(h) && Math.hypot(h.s.x - p.x, h.s.z - p.z) < 45);
      for (const h of p.men) { h.s.gone = true; this.hurt.splice(this.hurt.indexOf(h), 1); }
    } else {
      const u = p.u!;
      if (u.isRouting || u.removed || Math.hypot(u.cx - p.x, u.cz - p.z) > u.radius + 40) { p.state = u.isRouting || u.removed ? 'back' : 'out'; p.repathT = 0; return; }
      if (p.t < 6 || u.inMelee) return;
      if (p.load === 'water') { u.thirst = Math.max(0, u.thirst - p.amount); p.amount = 0; }
      // the boxes are opened and the packets passed along the line
      else if (p.load === 'ammo') {
        const cap = Math.round(u.ammoMax * u.alive / Math.max(1, u.startMen)), n = Math.min(p.amount, cap - u.ammo, Math.ceil(MULE_LOAD[p.side] / 20 / 30));
        if (n > 0) { u.ammo += n; p.amount -= n; }
        if (u.ammo > u.ammoMax * 0.25) u.ai.lowAmmoWarned = false;
        if (n > 0 && p.amount > 0) return;
        this.say(p.side, 'got' + u.id, `${u.short} has its ammunition`, 60);
      } else {
        const kinds = Object.keys(u.shells) as ShellType[], full = u.art!.ammo;
        while (p.amount > 0) {
          const k = kinds.filter(s => (u.shells[s] ?? 0) < (full[s] ?? 0) * 2).sort((a, b) => (u.shells[a] ?? 0) / (full[a] ?? 1) - (u.shells[b] ?? 0) / (full[b] ?? 1))[0];
          if (!k) break; u.shells[k] = (u.shells[k] ?? 0) + 1; p.amount--;
        }
        this.say(p.side, 'got' + u.id, `${u.short} has its shells`, 60);
      }
    }
    p.state = 'back'; p.path = []; p.repathT = 0;
  }
  /** come in to the rear: what was not given out goes back into store, and the wounded are with the surgeon */
  private end(p: Party) {
    this.parties.splice(this.parties.indexOf(p), 1);
    if (p.load === 'ammo') this.w.reserve[p.side] += p.amount; else if (p.load === 'shells') this.shells[p.side] += p.amount;
    if (p.load !== 'bearers') return;
    for (const h of p.men) if (h.s.gone) this.saved[p.side]++; else h.claimed = false;
  }
  private lose(p: Party, taken: boolean) {
    const w = this.w;
    this.parties.splice(this.parties.indexOf(p), 1);
    const foe: Side = p.side === 'british' ? 'french' : 'british';
    if (taken && p.load === 'ammo') w.reserve[foe] += Math.round(p.amount / 2);
    if (p.load === 'ammo') this.say(p.side, 'lost', `The pack animals for ${p.u?.short ?? 'the line'} have been ${taken ? 'cut off' : 'shot down'}!`, 20);
    if (p.load === 'shells') this.say(p.side, 'lost', `The shells for ${p.u?.short ?? 'the guns'} have been lost on the way!`, 20);
    if (p.load === 'bearers') for (const h of p.men) { h.claimed = false; if (h.s.gone) { h.s.gone = false; this.hurt.push(h); } }
    w.emit({ type: 'death', x: p.x, y: 0, z: p.z, side: p.side });
  }

  // ---------------- the wounded where they lie ----------------
  private tend() {
    const w = this.w, close = new Map<Unit, number>();
    for (const u of w.units) if (u.ai.carrying && (u.isRouting || u.removed || u.alive === 0 || u.inMelee || (u.order.type === 'idle' && u.speedNow < 0.2))) this.setDown(u);
    for (let i = this.hurt.length - 1; i >= 0; i--) {
      const h = this.hurt[i], side = h.u.side;
      let own: Unit | null = null, bd = 32, held = false;
      for (const u of w.units) {
        if (u.side !== side || u.removed || u.alive < 5 || u.isRouting || u.def.baggage) continue;
        const d = Math.hypot(u.cx - h.s.x, u.cz - h.s.z);
        if (d < 60 + Math.min(20, u.radius)) held = true;
        if (d - u.radius * 0.5 < bd) { bd = d - u.radius * 0.5; own = u; }
      }
      if (own) close.set(own, (close.get(own) ?? 0) + 1);
      // left behind with the enemy over them
      if (!held && this.foeNear(side, h.s.x, h.s.z, 30, 8)) {
        if ((h.overT += 2) < 8) continue;
        this.hurt.splice(i, 1); this.left[side]++;
        if (side === 'british') {
          h.u.dead++; w.killed.british++;
          if (!h.u.removed && !h.u.isRouting) h.u.strain = Math.min(100, h.u.strain + 0.8);
          this.say(side, 'left', `Wounded of ${h.u.short} have been left to the enemy`, 90);
        }
      } else h.overT = 0;
    }
    for (const u of w.units) {
      u.ai.hurtNear = close.get(u) ?? 0;
      // falling back in good order, a company takes some of its wounded with it
      if (!u.ai.hurtNear || u.ai.carrying || u.def.category !== 'infantry' || u.inMelee || u.isRouting || u.charging) continue;
      const r = w.rear(u.side), back = u.order.type === 'withdraw' || (u.order.type === 'move' && !u.order.run && (u.order.x - u.cx) * r.x + (u.order.z - u.cz) * r.z > 0.5 * Math.hypot(u.order.x - u.cx, u.order.z - u.cz));
      if (!back) continue;
      const men = this.hurt.filter(h => h.u.side === u.side && !h.claimed && Math.hypot(h.s.x - u.cx, h.s.z - u.cz) < 25 + u.radius).slice(0, Math.floor(u.alive * 0.08));
      if (!men.length) continue;
      for (const h of men) { h.s.gone = true; this.hurt.splice(this.hurt.indexOf(h), 1); }
      u.ai.carrying = men;
      this.say(u.side, 'carry' + u.id, `${u.short} is bringing ${men.length} of its wounded away`, 90);
    }
  }
  private setDown(u: Unit) {
    const men = u.ai.carrying as Hurt[], b = this.base(u.side); u.ai.carrying = undefined;
    if (b && !u.isRouting && !u.removed && Math.hypot(b.x - u.cx, b.z - u.cz) < SUPPLY_RADIUS) { this.saved[u.side] += men.length; return; }
    const r = this.w.rear(u.side);
    men.forEach((h, k) => { h.s.gone = false; h.claimed = false; h.overT = 0; h.s.x = h.s.px = u.cx + r.x * 7 + r.z * (k - men.length / 2) * 1.6; h.s.z = h.s.pz = u.cz + r.z * 7 - r.x * (k - men.length / 2) * 1.6; this.hurt.push(h); });
  }
}

/** men of a company busy with the wounded beside them, or carrying them */
export function busyWithHurt(u: Unit): number { return Math.min(u.alive * 0.12, (u.ai.hurtNear ?? 0) * 0.4) + ((u.ai.carrying as Hurt[] | undefined)?.length ?? 0) * 2; }

// ---------------- heat and thirst ----------------
/** how hot it is: 0 mild, 1 hot, 2 fierce (over 120°F in the shade was reported at Maiwand) */
export const heatOf = (w: World) => w.cond.weather === 'clear' && (w.cond.light === 'day' || w.cond.light === 'dawn') ? w.cond.heat ?? 0 : 0;

/** once a second: thirst grows with heat and exertion, and is slaked at water, in a village, or by the headquarters */
export function updateThirst(w: World) {
  const heat = heatOf(w); if (!heat) return;
  const t = w.terrain;
  for (const u of w.units) {
    if (u.removed || u.alive === 0) continue;
    const work = u.inMelee || u.charging ? 3 : u.speedNow > 0.3 ? (u.order.run || u.isRouting ? 2.4 : 1.4) : u.firedT <= w.time && w.time - u.firedT < 15 ? 0.9 : 0.5;
    // men of the country bore it better than soldiers in cloth with fifty pounds of kit (interpretation)
    const who = 1;
    u.thirst = clamp(u.thirst + heat * work * who * 0.022, 0, 100);
    if (u.speedNow < 0.4 && !u.inMelee && u.thirst > 5) {
      let water = u.def.category === 'hq';
      if (!water && w.tick % 90 < 30) { for (let k = 0; k < 9 && !water; k++) { const a = k * 0.785, r = k ? 22 : 0, g = t.groundAt(u.cx + Math.sin(a) * r, u.cz + Math.cos(a) * r); water = g === Ground.Water || g === Ground.Ford || g === Ground.Karez || g === Ground.Village || g === Ground.Flooded; } u.ai.atWater = water; }
      else if (!water) water = !!u.ai.atWater;
      if (!water) { const b = w.rearward.base(u.side); water = !!b && Math.hypot(b.x - u.cx, b.z - u.cz) < 70; }
      if (water) u.thirst = Math.max(0, u.thirst - 1);
    }
    // men drop out with the heat when they are worn out and dry
    if (heat > 1 && u.thirst > 85 && u.speedNow > 0.3 && w.rng2.chance(u.alive * 0.0003)) {
      const s = u.soldiers.find(q => q.alive && q.officer < 0 && q.kind === 'man' && q.v > 0.5); if (s) w.killSoldier(u, s, 'heat');
    }
  }
}

// ---------------- unguarded baggage ----------------
/** drivers with nobody to guard them take fright when the enemy comes near: beasts are let go, then the whole train runs */
export function updateDrivers(w: World) {
  for (const u of w.units) {
    if (!u.def.baggage || u.removed || u.alive === 0 || u.isRouting) continue;
    let foe = 999, guard = 999;
    for (const o of w.units) {
      if (o.removed || o.isRouting || o.alive < 12 || o.art || o.def.baggage || o.def.category === 'hq') continue;
      const d = Math.hypot(o.cx - u.cx, o.cz - u.cz);
      if (o.side === u.side) guard = Math.min(guard, d); else if (o.spotted[u.side]) foe = Math.min(foe, d);
    }
    const fear = foe < 170 && guard > 130;
    u.ai.fear = fear ? Math.min(60, (u.ai.fear ?? 0) + 1) : Math.max(0, (u.ai.fear ?? 0) - 0.5);
    if (!fear) continue;
    u.shock += 0.5;
    if (u.ai.fear === 3 && u.side === w.playerSide) w.message(`${u.short} has nobody guarding it, and its drivers are taking fright!`, u.side);
    if (!u.def.wounded && u.ai.fear > 10 && w.tick % 300 < 30 && u.alive > 4) { const s = u.soldiers.find(q => q.alive && q.officer < 0); if (s) { s.alive = false; s.gone = true; s.deathT = w.time; u.ai.closeRanks = true; } }
  }
}
