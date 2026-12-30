// Scouts sent out before the battle (owner, 2026-12-27). In deployment the player picks a spot for each, and may change his
// mind; then they all go together (`go`, or when the battle begins), and only then is it known who has come back. What he brings is a report, not a certainty: a rough place, a round
// number, a while old, sometimes the wrong arm, now and then an enemy who is not there.
//   caught  – by how many of the enemy were near, how open the ground is and how light it was
//   sees    – by distance, the ground between and how well hidden the enemy is; little in the dark, rain or snow
// He stands where he was sent until the battle begins, then rides back to the headquarters. What he saw stands on the
// field as grey figures: as many as he reckoned, of the arm he took them for, about where he thought they were.
//   rumour  – what villagers told him of an ambush: the way in of tribesmen still in the hills, or men lying hidden;
//             nearly one in three is false (owner, 2026-12-27)
//   lost    – a scout who was caught: his body, or his horse standing riderless, is found there when the men come up
// Each can be sent once. The marks stay on the ground and the map in the battle, until the men can see for themselves or
// a quarter of an hour has gone by. Documented: Roberts reconnoitred before Kandahar (31 August 1880); at Charasia a
// cavalry reconnaissance "did not cause any of the enemy to show themselves" (Hensman). The odds are abstractions.
import type { World } from './world';
import { darkness, weatherSight } from './conditions';
import { angleDiff, clamp } from '../core/math';
import { Rng } from '../core/rng';

export interface ScoutReport { x: number; z: number; r: number; text: string; age: number; kind: 'foot' | 'horse' | 'guns' | 'men' | 'rumour'; /** as many as he reckoned */ men: number; yaw: number }
/** `x`, `z` where he was sent; `at` where he is now (riding back once the battle has begun), if he was not caught */
export interface Scout { x: number; z: number; /** 'placed' until they are sent out */ result: 'placed' | 'back' | 'nothing' | 'caught'; at?: { x: number; z: number; yaw: number; phase: number; v: number }; path?: { x: number; z: number }[]; home?: boolean; lost?: { left: 'both' | 'body' | 'horse'; yaw: number; found?: boolean } }

const SIGHT = 750, STALE = 900, RIDE = 6;
const EYES = [[0, 0], [60, 0], [-60, 0], [0, 60], [0, -60]];
const AGES: [number, string][] = [[25, 'less than half an hour ago'], [45, 'half an hour ago'], [80, 'an hour ago'], [999, 'two hours ago']];
export const agoText = (min: number) => AGES.find(a => min < a[0])![1];
const round = (n: number) => n < 15 ? 10 : n < 120 ? Math.round(n / 10) * 10 : n < 600 ? Math.round(n / 50) * 50 : Math.round(n / 100) * 100;

export class Scouts {
  sent: Scout[] = [];
  /** they have gone: no more can be placed, and their fates are known */
  out = false;
  reports: ScoutReport[] = [];
  readonly total: number;
  constructor(private w: World) {
    // three where there are horsemen (or tribesmen of the country) to send, else two
    this.total = w.units.some(u => u.side === w.playerSide && (u.def.category === 'cavalry' || u.def.discipline === 'irregular')) ? 3 : 2;
  }
  get left() { return this.w.phase === 'deploy' && !this.out ? this.total - this.sent.length : 0; }

  /** may a scout be sent there? Not among the player's own men, who can see for themselves */
  can(x: number, z: number) { return this.left > 0 && this.w.terrain.inBounds(x, z, 15) && !this.w.inZone(this.w.playerSide, x, z); }

  /** put one down where he is to go; nothing is known of him until they are all sent out */
  place(x: number, z: number): Scout | null {
    if (!this.can(x, z)) return null;
    const p = this.w.pf.nearestPassable(x, z, 'mounted'); // (where a horse can stand)
    const s: Scout = { x: p.x, z: p.z, result: 'placed', at: { x: p.x, z: p.z, yaw: this.w.frontYaw(this.w.playerSide), phase: this.sent.length * 2, v: 0 } };
    this.sent.push(s); return s;
  }
  /** take back one already placed within r metres of a spot */
  lift(x: number, z: number, r: number): boolean {
    if (this.out) return false;
    let best = -1, bd = r; this.sent.forEach((s, i) => { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; best = i; } });
    if (best >= 0) this.sent.splice(best, 1);
    return best >= 0;
  }
  /** they all go, and come back or do not */
  go(): boolean {
    if (this.out || !this.sent.length) return false;
    this.out = true; this.sent.forEach((s, i) => this.look(s, i)); return true;
  }

  private look(s: Scout, i: number) {
    const { x, z } = s, w = this.w, t = w.terrain, side = w.playerSide, dark = darkness(w), light = (1 - 0.65 * dark) * weatherSight(w);
    // (the same spot always gives the same answer, whatever the battle's own dice have done)
    const rng = new Rng((Math.round(x) * 73856093) ^ (Math.round(z) * 19349663) ^ (i * 83492791));
    const foes = w.units.filter(u => u.side !== side && !u.removed && u.alive > 0);
    let danger = 0;
    for (const e of foes) { const d = Math.hypot(e.cx - x, e.cz - z) - e.radius; if (d < 420) danger += (d < 60 ? 0.5 : 0.2 * (1 - d / 420)) * (e.def.category === 'cavalry' ? 1.7 : 1); }
    danger = clamp(0.03 + danger * (1 - 0.5 * dark) * (1 - 0.5 * t.coverAt(x, z)), 0.03, 0.85);
    const front = w.frontYaw(side); s.result = 'nothing';
    if (rng.chance(danger)) { s.result = 'caught'; s.at = undefined; s.lost = { left: rng.pick(['both', 'body', 'horse'] as const), yaw: rng.next() * 6.283 }; w.message('A scout has not come back', side); return; }
    const age = rng.range(15, 95), found: { x: number; z: number; men: number; kind: ScoutReport['kind']; d: number }[] = [];
    for (const e of foes) {
      const d = Math.hypot(e.cx - x, e.cz - z), reach = SIGHT * light;
      if (e.spotted[side] || d > Math.max(140, reach)) continue;
      let see = 0;
      for (const [ox, oz] of EYES) if (t.inBounds(x + ox, z + oz, 5)) see = Math.max(see, t.los(x + ox, t.heightAt(x + ox, z + oz) + 2.4, z + oz, e.cx, t.heightAt(e.cx, e.cz) + 1.6, e.cz));
      // seen, or guessed at from smoke, dust or a villager's word
      const p = (see > 0.1 ? 1.15 - 0.75 * d / Math.max(140, reach) : 0.12) * (0.55 + 0.45 * Math.min(1, e.def.concealment));
      if (!rng.chance(p)) continue;
      let kind: ScoutReport['kind'] = e.art ? 'guns' : e.def.category === 'cavalry' ? 'horse' : e.def.category === 'infantry' ? 'foot' : 'men';
      if (rng.chance(0.06 + 0.16 * d / SIGHT + 0.15 * dark)) kind = kind === 'men' || kind === 'guns' ? 'foot' : rng.chance(0.5) ? 'men' : kind === 'foot' ? 'horse' : 'foot';
      // the place: out by more the farther off he was, and the older his news
      const off = 15 + d * 0.07 + age * 0.4 + dark * 25;
      found.push({ x: e.cx + rng.gauss() * off, z: e.cz + rng.gauss() * off, men: e.alive, kind, d });
    }
    // bodies close together are one to him
    for (const f of found.sort((a, b) => b.men - a.men)) {
      const same = this.reports.find(r => r.kind === f.kind && r.age === age && Math.hypot(r.x - f.x, r.z - f.z) < 110);
      if (same) { same.men += f.men; same.r = Math.min(110, same.r + 15); continue; }
      this.reports.push({ x: f.x, z: f.z, r: 30 + f.d * 0.05 + age * 0.3, age, kind: f.kind, text: '', men: f.men, yaw: front + Math.PI + rng.range(-0.4, 0.4) });
    }
    if (!found.length && rng.chance(0.1)) { const a = rng.next() * 6.283, d = rng.range(150, 350); if (t.inBounds(x + Math.cos(a) * d, z + Math.sin(a) * d, 20)) this.reports.push({ x: x + Math.cos(a) * d, z: z + Math.sin(a) * d, r: 80, age, kind: rng.chance(0.5) ? 'horse' : 'foot', text: '', men: rng.range(60, 300), yaw: front + Math.PI }); }
    let n = 0;
    for (const r of this.reports) if (r.age === age) {
      n++; const men = r.men = round(r.men * Math.exp(rng.gauss() * 0.28 + 0.08));
      r.text = r.kind === 'guns' ? 'Guns' : r.kind === 'men' ? 'Men, not known what' : `About ${men} ${r.kind}`;
    }
    if (n) s.result = 'back';
    const told = this.rumour(x, z, age, rng); if (told) s.result = 'back';
    w.message(n ? `A scout reports: ${(this.reports.filter(r => r.age === age && r.kind !== 'rumour').slice(0, 3).map(r => r.text[0].toLowerCase() + r.text.slice(1)).join(', '))}, ${agoText(age)}` : told ? 'A scout saw nothing of the enemy, but villagers talk of an ambush' : 'A scout reports nothing of the enemy', side);
    if (n && told) w.message('He also heard talk of men lying in wait', side);
  }

  /** talk in the villages of where an ambush will come from; at most one from each scout, and none he could see for himself */
  private rumour(x: number, z: number, age: number, rng: Rng): boolean {
    const w = this.w, side = w.playerSide, near = (p: { x: number; z: number }) => this.reports.some(r => Math.hypot(r.x - p.x, r.z - p.z) < 200);
    if (!rng.chance(0.4)) return false;
    const hills = w.units.filter(u => u.side !== side && u.ai.pending && !u.ai.dynamic).map(u => ({ x: u.ai.entry.x as number, z: u.ai.entry.z as number, say: 'Troops gathering, say farm people' }));
    const hidden = w.units.filter(u => u.side !== side && !u.removed && u.alive > 0 && !u.spotted[side] && !u.art && u.def.category === 'infantry').map(u => ({ x: u.cx, z: u.cz, say: 'Men lying in wait, say farm people' }));
    let from = (hills.length && rng.chance(0.75) ? hills : hidden).filter(p => !near(p));
    // (false: another way in, where nobody is)
    if (rng.chance(0.3)) {
      const other: { x: number; z: number; say: string }[] = [];
      const p = hidden.length ? rng.pick(hidden) : { x, z }, a = rng.next() * 6.283, d = rng.range(320, 450);
      from = other.length ? other : [{ x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d, say: 'Men lying in wait, say farm people' }];
    }
    if (!from.length) return false;
    const p = rng.pick(from), t = w.terrain, lim = (v: number, m: number) => clamp(v, m + 30, -m - 30), rx = lim(p.x + rng.gauss() * 60, t.minX), rz = lim(p.z + rng.gauss() * 60, t.minZ), h = this.w.units.find(u => u.side === side && u.def.category === 'hq') ?? { cx: 0, cz: 0 };
    this.reports.push({ x: rx, z: rz, r: 110, age, kind: 'rumour', text: p.say, men: 0, yaw: Math.atan2(h.cx - rx, h.cz - rz) });
    return true;
  }

  /** the scouts ride back to the headquarters once the battle has begun */
  step(dt: number) {
    const w = this.w;
    for (const s of this.sent) {
      const a = s.at; if (!a || s.home) continue;
      if (!s.path) { const h = w.units.find(u => u.side === w.playerSide && u.def.category === 'hq' && !u.removed && u.alive > 0); if (!h || !w.routeAllowed()) continue; s.path = w.pf.find(a.x, a.z, h.cx, h.cz, 'mounted'); if (!s.path.length) { s.home = true; continue; } }
      const p = s.path[0], dx = p.x - a.x, dz = p.z - a.z, d = Math.hypot(dx, dz), go = RIDE * dt;
      a.v = RIDE; a.phase += RIDE * dt * 1.1;
      if (d <= go) { a.x = p.x; a.z = p.z; s.path.shift(); if (!s.path.length) s.home = true; continue; }
      a.x += dx / d * go; a.z += dz / d * go; a.yaw += clamp(angleDiff(a.yaw, Math.atan2(dx, dz)), -3 * dt, 3 * dt);
    }
  }

  /** in the battle: find the lost scouts, and drop the marks the men have overtaken. Called every couple of seconds */
  update() {
    const w = this.w, side = w.playerSide, t = w.terrain;
    for (const s of this.sent) if (s.lost && !s.lost.found) {
      const by = w.units.find(u => u.side === side && !u.removed && u.alive > 0 && !u.isRouting && Math.hypot(u.cx - s.x, u.cz - s.z) < 160
        && (Math.hypot(u.cx - s.x, u.cz - s.z) < 40 || t.los(u.cx, u.cy + 2, u.cz, s.x, t.heightAt(s.x, s.z) + 0.8, s.z) > 0.1));
      if (by) { s.lost.found = true; w.message(`${by.short} finds ${s.lost.left === 'horse' ? 'the lost scout’s horse, riderless' : 'the lost scout’s body'}`, side); }
    }
    if (!this.reports.length) return;
    if (w.time > STALE) this.reports.length = 0;
    this.reports = this.reports.filter(r => !w.units.some(u => !u.removed && u.alive > 0 && (u.side === side
      ? r.kind !== 'rumour' && !u.isRouting && Math.hypot(u.cx - r.x, u.cz - r.z) < 130
      : u.spotted[side] && Math.hypot(u.cx - r.x, u.cz - r.z) < r.r + 70)));
  }
}
