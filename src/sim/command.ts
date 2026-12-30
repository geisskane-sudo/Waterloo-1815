// Orders that take time (owner, 2026-12-25: "Orders by messenger", a realism setting; off, every order is direct).
// The player's word goes out from his headquarters: by voice to troops beside it, by bugle (drum) for a simple
// command within hearing, by heliograph to a halted body far off on a clear day, else by a mounted officer who
// rides there, can be shot on the way, and whose message is now and then misread. While they wait, companies look
// after themselves (sim/initiative.ts).
// Documented: heliographs linked brigades at Charasia, and smoke and dust could blot them out; orders came late and
// muddled at Maiwand. Interpretation: voice and bugle for a company, a mounted officer for anything farther. The
// times themselves are the game's own: no source for them was found.
import type { World } from './world';
import type { Unit } from './unit';
import { Rng } from '../core/rng';
import { clamp } from '../core/math';
import { darkness } from './conditions';

/** what kind of order it is: a later one replaces an earlier one of the same kind still on its way */
export type OrderKind = 'go' | 'form' | 'fire' | 'run' | 'hold' | 'occupy' | 'guns' | 'shell';
export interface Command {
  u: Unit; kind: OrderKind;
  /** in a few words, for the unit's panel */
  label: string;
  /** a set call every man knows: goes by bugle or drum */
  simple?: boolean;
  /** added to the unit's queue instead of replacing its orders */
  queue?: boolean;
  /** a place or an enemy, which a hurried message can get wrong */
  x?: number; z?: number; target?: Unit | null;
  /** a purpose given to the unit's officer (sim/purpose.ts), not a plain order: a plain order ends it */
  task?: boolean;
  /** the friend it is about, for the mark on the ground */
  friend?: Unit;
  carry: (c: Command) => void;
}
export type Via = 'voice' | 'bugle' | 'helio' | 'galloper';
export interface Dispatch {
  /** who it is taken to: the unit itself, or the local commander, who passes the orders on */
  u: Unit; via: Via; orders: { c: Command; seq: number }[];
  t0: number;
  /** when it is written and sent (galloper), or understood (the rest) */
  due: number;
  /** `back`: his message is countermanded and he returns */
  state: 'writing' | 'riding' | 'lost' | 'back';
  x: number; z: number; px: number; pz: number; yaw: number; phase: number; v: number;
  path: { x: number; z: number }[]; i: number; repathT: number;
  /** when the staff miss him and send another */
  missT: number; again: boolean;
  /** passed on by the local commander */
  relay?: boolean;
}

/** a body of troops away from the headquarters is under its senior officer, who hears orders for all of it */
const LINK = 130, SPREAD = 340, AWAY = 220;
const RANKS = ['general', 'brigadier', 'colonel', 'major', 'captain', 'lieutenant', 'risaldar', 'subadar', 'jemadar'], CHIEFS = ['sardar', 'general', 'colonel', 'khan', 'malik', 'mullah', 'commander', 'elder', 'headman'];
const seniority = (u: Unit) => {
  const r = u.commander?.rank.toLowerCase() ?? '', L = u.side === 'british' ? RANKS : CHIEFS, i = L.findIndex(k => r.includes(k));
  return (i < 0 ? L.length : i) - (u.commander?.leadership ?? 0) * 0.9 - u.alive * 0.0005 + (r.startsWith('2nd') || r.startsWith('lieutenant-c') ? 0.5 : 0);
};
/** carry out an order now: a plain order to go somewhere or halt ends a purpose given before */
const doIt = (c: Command) => { if (c.kind === 'go' || c.kind === 'hold') c.u.ai.after = undefined; if (c.kind === 'go' && !c.task && !c.queue) c.u.task = null; c.carry(c); };

export const VOICE = 70, BUGLE = { british: 380, french: 220 }, HELIO_MIN = 450;
export const VIA_NAMES: Record<Via, string> = { voice: 'by word of mouth', bugle: 'by bugle', helio: 'by heliograph', galloper: 'by galloper' };
/** a messenger's gallop over open ground, m/s */
const GALLOP = 9;

export class CommandPost {
  out: Dispatch[] = [];
  private seq = 0;
  /** last order carried out, by unit and kind: an older one that comes in after it is ignored */
  private done = new Map<string, number>();
  private rng = new Rng(1879);
  constructor(private w: World) {}

  /** where the orders come from: the commander, or with him gone the senior officer left */
  post(): { x: number; z: number; unit: Unit | null; hq: boolean } {
    const own = this.w.units.filter(u => u.side === this.w.playerSide && !u.removed && u.alive > 0 && !u.isRouting);
    const hq = own.find(u => u.def.category === 'hq');
    if (hq) return { x: hq.cx, z: hq.cz, unit: hq, hq: true };
    const s = own.filter(u => u.commander && !u.def.baggage).sort((a, b) => b.alive - a.alive)[0] ?? own[0];
    return s ? { x: s.cx, z: s.cz, unit: s, hq: false } : { x: 0, z: 0, unit: null, hq: false };
  }

  private locT = -9; private loc = new Map<Unit, Unit[]>();
  /** the troops this unit stands with, away from the headquarters, the senior officer's first; itself alone if there are none */
  localGroup(u: Unit): Unit[] {
    const w = this.w;
    if (w.time - this.locT > 1.5 || w.time < this.locT) {
      this.locT = w.time; this.loc.clear();
      const p = this.post(), left = new Set(w.units.filter(o => o.side === w.playerSide && !o.removed && o.alive > 0 && !o.isRouting && !o.def.baggage && o.def.category !== 'hq' && !o.ai.stranded && !o.ai.asleep && Math.hypot(o.cx - p.x, o.cz - p.z) > AWAY));
      for (const a of left) {
        left.delete(a); const g = [a];
        for (let i = 0; i < g.length; i++) for (const o of left) if (Math.hypot(o.cx - g[i].cx, o.cz - g[i].cz) - o.radius * 0.5 - g[i].radius * 0.5 < LINK && Math.hypot(o.cx - a.cx, o.cz - a.cz) < SPREAD) { left.delete(o); g.push(o); }
        g.sort((x, y) => seniority(x) - seniority(y));
        for (const o of g) this.loc.set(o, g);
      }
    }
    return this.loc.get(u) ?? [u];
  }
  /** where a message for this unit is taken, and how */
  private address(u: Unit, simple = false): { to: Unit; via: Via } {
    const via = this.means(u, simple); if (via !== 'galloper') return { to: u, via };
    const lead = this.localGroup(u)[0];
    // the lamp or mirror can reach his commander when it cannot reach him
    return lead !== u && this.means(lead) === 'helio' ? { to: lead, via: 'helio' } : { to: u, via };
  }

  /** how an order would reach this unit now */
  means(u: Unit, simple = false): Via {
    const w = this.w, p = this.post(), d = Math.hypot(u.cx - p.x, u.cz - p.z);
    if (!p.unit || p.unit === u || d - u.radius < VOICE) return 'voice';
    if (simple && d < BUGLE[u.side] && !u.inMelee) return 'bugle';
    if (u.side === 'british' && p.hq && d > HELIO_MIN && w.cond.light === 'day' && w.cond.weather === 'clear'
      && p.unit.speedNow < 0.3 && u.speedNow < 0.3 && !u.inMelee && w.time - u.lastHitT > 15 && w.losFraction(p.unit, u) > 0.6) return 'helio';
    return 'galloper';
  }

  send(c: Command) {
    const w = this.w, u = c.u;
    if (w.phase === 'battle' && (u.ai.stranded || u.ai.asleep)) { w.message(u.ai.stranded ? `${u.short} have no teams: get fifteen men to them and hold off the enemy` : `${u.short} is still turning out`, u.side); return; }
    if (!w.realism.couriers || w.phase !== 'battle') { doIt(c); return; }
    const seq = ++this.seq, { to, via } = this.address(u, c.simple), grp = this.localGroup(u);
    if (!c.queue) this.countermand(c);
    // still being written out: the new order goes in the same message
    // (and one for a unit standing with those it is going to: a single message to their commander)
    const open = this.out.find(d => d.state === 'writing' && d.via === via && w.time < d.due && !d.relay && (d.u === to || ((via === 'galloper' || via === 'helio') && grp.includes(d.u))));
    if (open) {
      open.orders.push({ c, seq });
      if (via === 'galloper' && open.orders.some(o => o.c.u !== u)) open.u = grp[0];
      return;
    }
    const p = this.post(), slow = p.hq ? 1 : 1.6, d = Math.hypot(to.cx - p.x, to.cz - p.z);
    const wait = via === 'voice' ? 0.6 : via === 'bugle' ? 1.5 + d / 340 + 1 : via === 'helio' ? 16 + this.rng.next() * 10 : 3 + this.rng.next() * 2;
    this.out.push({ u: to, via, orders: [{ c, seq }], t0: w.time, due: w.time + wait * slow, state: 'writing', x: p.x, z: p.z, px: p.x, pz: p.z, yaw: 0, phase: 0, v: 0, path: [], i: 0, repathT: 0, missT: 0, again: false });
  }

  /** about how long an order sent now would take, s */
  eta(u: Unit, via = this.address(u).via): number {
    const p = this.post(), d = Math.hypot(u.cx - p.x, u.cz - p.z);
    return via === 'voice' ? 1 : via === 'bugle' ? 4 : via === 'helio' ? 21 : 5 + d / (GALLOP * 0.8);
  }
  /** how it would be sent, and to whom, for the unit's card */
  how(u: Unit) { return this.address(u); }
  /** s until an order now on its way reaches this unit */
  left(d: Dispatch, u: Unit): number {
    const w = this.w, h = (x: number, z: number) => Math.hypot(d.u.cx - x, d.u.cz - z) / (GALLOP * 0.8), on = d.u === u || d.relay ? 0 : 1.5 + Math.max(0, Math.hypot(u.cx - d.u.cx, u.cz - d.u.cz) - 40) / 9;
    if (d.state === 'lost') return Math.max(0, d.missT - w.time) + 3 + h(this.post().x, this.post().z) + on;
    return Math.max(1, (d.state === 'writing' ? Math.max(0, d.due - w.time) + (d.via === 'galloper' && !d.relay ? h(d.x, d.z) : 0) : h(d.x, d.z)) + on);
  }
  /** what is on its way to a unit */
  pending(u: Unit): Dispatch | undefined { let r: Dispatch | undefined; for (const d of this.out) if (d.orders.some(o => o.c.u === u)) r = d; return r; }
  /** is an order to do something else on its way to a unit? */
  replaced(u: Unit) { return this.out.some(d => d.state !== 'back' && d.orders.some(o => o.c.u === u && o.c.kind === 'go' && !o.c.queue)); }
  /** a new order: an earlier one of its kind not yet delivered is struck out, and a rider with nothing left to carry turns back */
  private countermand(c: Command) {
    for (const d of this.out.slice()) {
      const n = d.orders.length; d.orders = d.orders.filter(o => o.c.u !== c.u || o.c.kind !== c.kind);
      if (d.orders.length || !n) continue;
      if (d.state === 'riding') { d.state = 'back'; d.path = []; d.i = 0; d.repathT = 0; } else this.drop(d);
    }
  }

  update(dt: number) {
    const w = this.w;
    if (!this.out.length) return;
    for (const d of this.out.slice()) {
      // the man it was meant for is gone: the next unit it has orders for
      if (d.state !== 'back' && (d.u.removed || d.u.alive === 0)) {
        d.orders = d.orders.filter(o => !o.c.u.removed && o.c.u.alive > 0);
        if (!d.orders.length) { this.drop(d); continue; }
        d.u = d.orders[0].c.u; d.repathT = 0;
      }
      const u = d.u;
      if (d.state === 'writing') {
        if (w.time < d.due) continue;
        if (d.via !== 'galloper') { this.deliver(d); continue; }
        const p = this.post();
        d.state = 'riding'; d.x = d.px = p.x; d.z = d.pz = p.z;
        this.route(d);
      } else if (d.state === 'riding' || d.state === 'back') this.ride(d, dt);
      else if (w.time > d.missT) {
        // nothing came of it: the staff send another officer with the same message, unless a later one has gone
        this.drop(d);
        const live = d.orders.filter(o => !this.stale(o.c.u, o.c, o.seq) && !this.out.some(q => q.orders.some(r => r.c.u === o.c.u && r.c.kind === o.c.kind && r.seq > o.seq)));
        if (!live.length || d.again) continue;
        const p = this.post();
        this.out.push({ ...d, orders: live, t0: d.t0, due: w.time + 3, state: 'writing', x: p.x, z: p.z, px: p.x, pz: p.z, again: true });
        w.message(`No answer from ${u.short}: a second galloper is sent`, 'neutral');
      }
    }
  }

  private route(d: Dispatch) {
    const g = d.state === 'back' ? this.post() : { x: d.u.cx, z: d.u.cz };
    d.path = this.w.pf.find(d.x, d.z, g.x, g.z, 'mounted'); d.i = 0; d.repathT = this.w.time + 12;
  }
  private ride(d: Dispatch, dt: number) {
    const w = this.w, u = d.u, t = w.terrain, home = d.state === 'back', p = home ? this.post() : null, gx = p ? p.x : u.cx, gz = p ? p.z : u.cz;
    d.px = d.x; d.pz = d.z;
    const left = Math.hypot(gx - d.x, gz - d.z);
    if (left < (home ? 16 : Math.max(14, u.radius * 0.6))) {
      d.v = 0;
      if (home) { this.drop(d); return; }
      // men fighting hand to hand hear nobody: he waits for a lull
      if (u.inMelee && w.time - (u.ai.waitMsg ??= w.time) < 40) return;
      u.ai.waitMsg = undefined;
      this.deliver(d); return;
    }
    if (w.time > d.repathT && left > 60 && w.routeAllowed()) this.route(d);
    let q = d.path[d.i];
    while (q && Math.hypot(q.x - d.x, q.z - d.z) < 5) q = d.path[++d.i];
    // near the end, or with no way for a horse, straight to them (on foot over the last of it)
    const goal = q && left > 40 ? q : { x: gx, z: gz };
    const dx = goal.x - d.x, dz = goal.z - d.z, L = Math.hypot(dx, dz) || 1;
    d.v = GALLOP * clamp(t.speedFactor(d.x, d.z, dx / L, dz / L, 'mounted', 0.6), 0.25, 1);
    d.x += dx / L * d.v * dt; d.z += dz / L * d.v * dt; d.yaw = Math.atan2(dx, dz); d.phase += dt * d.v * 1.1;
    if (w.tick % 15 === 0 && this.shotAt(d)) {
      if (home) { this.drop(d); w.emit({ type: 'death', x: d.x, y: 0, z: d.z, side: u.side }); return; }
      d.state = 'lost'; d.v = 0; d.missT = w.time + 30;
      if (w.units.some(o => o.side === u.side && !o.removed && !o.isRouting && Math.hypot(o.cx - d.x, o.cz - d.z) < 350)) w.message(`The galloper to ${u.short} is down`, u.side);
      w.emit({ type: 'death', x: d.x, y: 0, z: d.z, side: u.side });
    }
  }
  /** a lone rider passing close to the enemy (each half second) */
  private shotAt(d: Dispatch): boolean {
    const w = this.w;
    for (const e of w.units) {
      if (e.side === d.u.side || e.removed || e.alive < 5 || e.isRouting || e.inMelee) continue;
      const r = Math.hypot(e.cx - d.x, e.cz - d.z) - e.radius * 0.5;
      const p = r < 30 ? 0.06 : e.firearm && !e.art && r < 160 && e.fireMode !== 'hold' ? 0.012 : 0;
      if (p && this.rng.chance(p) && (r < 30 || w.terrain.los(e.cx, e.cy + 1.6, e.cz, d.x, w.terrain.heightAt(d.x, d.z) + 2, d.z, w.smoke) > 0.2)) return true;
    }
    return false;
  }

  private drop(d: Dispatch) { const i = this.out.indexOf(d); if (i >= 0) this.out.splice(i, 1); }
  private stale(u: Unit, c: Command, seq: number) { return (this.done.get(u.id + c.kind) ?? 0) > seq; }

  /** chance that a message is misread */
  misread(d: Dispatch): number {
    const w = this.w, u = d.u, base = { voice: 0, bugle: 0.015, helio: 0.04, galloper: 0.04 }[d.via];
    const comp = u.commander?.competence ?? 0.3;
    return base * (1.6 - comp) * (1 + darkness(w) * 0.6) * (w.smoke.density(u.cx, u.cz) > 0.01 ? 1.5 : 1) * (w.time - u.lastHitT < 10 ? 1.3 : 1);
  }

  private deliver(d: Dispatch) {
    const w = this.w;
    this.drop(d);
    let told = 0;
    for (const { c, seq } of d.orders) {
      const u = c.u;
      if (u.removed || u.alive === 0 || this.stale(u, c, seq)) continue;
      // for another of the units about him: the local commander sends an orderly across, or calls to it
      if (u !== d.u) {
        const o = { ...c }; if (this.rng.chance(this.misread(d)) && !this.garble(d, o)) continue;
        this.out.push({ ...d, u, via: 'voice', relay: true, orders: [{ c: o, seq }], t0: w.time, due: w.time + 1.5 + Math.max(0, Math.hypot(u.cx - d.u.cx, u.cz - d.u.cz) - 40) / 9, state: 'writing' });
        told++; continue;
      }
      if (u.isRouting) { w.message(`${u.short} is running and takes no orders`, u.side); continue; }
      if (!c.queue) this.done.set(u.id + c.kind, seq);
      u.ai.susp = undefined; // (its own plan gives way to the order: initiative.ts)
      const o = { ...c };
      if (this.rng.chance(this.misread(d)) && !this.garble(d, o)) continue;
      u.ai.orderedT = w.time;
      doIt(o);
    }
    const by = d.u.commander;
    if (told) w.message(`${by && by.name !== '—' ? `${by.rank} ${by.name} (${d.u.short})` : d.u.short} passes the orders on to ${told === 1 ? 'another unit' : told + ' other units'}`, d.u.side);
  }
  /** get the message wrong: another spot, another enemy, or nothing done at all (false) */
  private garble(d: Dispatch, c: Command): boolean {
    const w = this.w, u = c.u;
    w.note(u.side, 'misread', `${u.short} misread an order (${c.label})`, u.short);
    if (c.target) {
      const tg = c.target;
      const other = w.units.filter(e => e !== tg && e.side !== u.side && !e.removed && e.alive > 0 && !e.isRouting && e.spotted[u.side] && Math.hypot(e.cx - tg.cx, e.cz - tg.cz) < 400)
        .sort((a, b) => Math.hypot(a.cx - tg.cx, a.cz - tg.cz) - Math.hypot(b.cx - tg.cx, b.cz - tg.cz))[0];
      if (other) { c.target = other; return true; }
      return true;
    }
    if (c.x !== undefined && c.z !== undefined) {
      const dx = c.x - u.cx, dz = c.z - u.cz, L = Math.hypot(dx, dz) || 1, off = (this.rng.next() < 0.5 ? -1 : 1) * clamp(L * 0.4, 50, 160);
      const p = w.pf.nearestPassable(c.x - dz / L * off, c.z + dx / L * off, u.def.mobility);
      c.x = p.x; c.z = p.z; return true;
    }
    w.message(`${u.short} asks for its last order to be repeated`, u.side);
    return false;
  }
}
