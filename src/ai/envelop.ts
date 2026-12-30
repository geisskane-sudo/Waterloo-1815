// The tribal army's concerted attack (owner, 2026-12-23: 'the Afghans would try repeated charges which never really
// worked … had they flanked and attacked from multiple directions, this would have worked'). Before, each band rushed
// from wherever it stood as soon as it saw a chance: about one rush in five got home, nearly always alone.
// Now the bands of an attacking army pick a body of the enemy, are told off to different sides of it, work round by
// ground the enemy cannot see, wait for each other just out of close range, and go in together. A line can face only
// one way, and men charged in flank or rear are likelier to give way (melee.ts), so the direction does the work:
// no unit is any stronger than before.
//   form    – each band marches to its own post round the enemy
//   assault – they go in, the furthest first, so that they arrive together
//   regroup – those thrown back draw off on their own side, get their breath, and then try other sides
// The rules of a single band (rush, cover, falling back under fire) stay in enemyAI.ts.
import type { World } from '../sim/world';
import type { Unit } from '../sim/unit';
import type { Side } from '../data/units';
import type { GroundSense } from './ground';
import { angleDiff, clamp, yawTo } from '../core/math';

/** a side of the enemy to attack from: the post where the bands wait */
interface Post { ang: number; x: number; z: number }
interface Member { post: Post; via: { x: number; z: number }[]; goT: number; tg?: Unit; back?: boolean }
interface Ring {
  phase: 'form' | 'assault' | 'regroup'; t0: number;
  /** the enemy body: where it stands and how far it spreads */
  x: number; z: number; r: number;
  members: Map<Unit, Member>;
}

const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);
/** a rush covers about this much ground a second (for timing the bands to arrive together) */
const RUSH_SPEED = 2.8;
const BEARINGS = 16;

export class Envelopment {
  rings: Ring[] = [];
  /** bearings (by sixteenth) that have failed lately, so the next attack tries others */
  private failed = new Map<number, number>();
  constructor(private w: World, private side: Side, private attacking: boolean, private keen: () => number, private ground?: GroundSense) {}

  /** bands that take part: tribal foot, not marksmen; in a defending army only the flanking and newly come bands */
  private free(u: Unit): boolean {
    if (u.side !== this.side || u.removed || u.isRouting || u.ai.leaving || u.ai.pending || u.alive < 35) return false;
    if (u.def.category !== 'infantry' || u.def.discipline !== 'irregular' || u.def.id === 'jezailchi') return false;
    return this.attacking || !!u.ai.arrived;
  }
  /** this band is told off for a concerted attack: it does not rush by itself */
  /** other bands are there to go in with it: it waits for them rather than rushing by itself */
  company(u: Unit): boolean {
    if (this.has(u)) return true;
    return this.w.units.some(o => o !== u && this.free(o) && o.state !== 'wavering' && o.confidence > 42);
  }
  has(u: Unit): boolean { return this.rings.some(g => g.members.has(u)); }

  update(foes: Unit[]) {
    const w = this.w;
    // an escort on the march gives no fixed body to surround (convoy, rearguard: the bands come in along the road)
    if (w.op && w.op.def.kind !== 'relief') return;
    for (const g of this.rings.slice()) this.run(g, foes);
    if (w.time < 2 || w.time - this.lookT < 8) return;
    this.lookT = w.time;
    this.plan(foes);
  }
  private lookT = -99;
  /** when the last attack ended: bands too few for another wait a while for the broken ones to rally */
  private pauseT = -99;

  // ---------------- choosing whom to surround ----------------
  /** bodies of the enemy: units within 170 m of one another */
  private bodies(foes: Unit[]) {
    const left = foes.filter(f => !f.isRouting && f.alive > 0), out: { x: number; z: number; r: number; men: number; units: Unit[] }[] = [];
    while (left.length) {
      const units = [left.pop()!];
      for (let i = 0; i < units.length; i++) for (let j = left.length - 1; j >= 0; j--)
        if (dist(units[i].cx, units[i].cz, left[j].cx, left[j].cz) < 170) units.push(left.splice(j, 1)[0]);
      let x = 0, z = 0, men = 0;
      for (const u of units) { x += u.cx * u.alive; z += u.cz * u.alive; men += u.alive; }
      x /= men; z /= men;
      let r = 40; for (const u of units) r = Math.max(r, dist(u.cx, u.cz, x, z) + Math.min(40, u.radius));
      out.push({ x, z, r: Math.min(190, r), men, units });
    }
    return out;
  }

  private plan(foes: Unit[]) {
    const w = this.w;
    const bands = w.units.filter(u => this.free(u) && !this.has(u) && u.ai.mode !== 'rush' && u.ai.mode !== 'resupply' && !u.inMelee && u.state !== 'wavering' && u.confidence > 42);
    if (!bands.length) return;
    const open = w.objectives.list.filter(o => w.objectives.owner(o) !== this.side);
    const bodies = this.bodies(foes).filter(b => b.men > 25 && !this.rings.some(g => dist(g.x, g.z, b.x, b.z) < 200));
    // bands that come late join an attack still forming near them
    for (const u of bands.slice()) {
      const g = this.rings.find(g => g.phase === 'form' && w.time - g.t0 < 150 && dist(u.cx, u.cz, g.x, g.z) < 900 && g.members.size < 10);
      if (g) { this.assign(g, [u], foes); bands.splice(bands.indexOf(u), 1); }
    }
    while (bands.length >= 2 && bodies.length) {
      // the body that is weak for the men who can reach it, near an objective, and not far to go
      let best: (typeof bodies)[0] | null = null, bs = -Infinity;
      for (const b of bodies) {
        let d = 0, men = 0; for (const u of bands) { d += dist(u.cx, u.cz, b.x, b.z); men += u.alive; } d /= bands.length;
        if (d > 1300) continue;
        const prize = open.some(o => dist(o.x, o.z, b.x, b.z) < o.radius + b.r) ? 1 : 0;
        const s = prize * 1.2 + clamp(men / b.men / 3, 0, 1.2) - d / 700;
        if (s > bs) { bs = s; best = b; }
      }
      if (!best) return;
      bodies.splice(bodies.indexOf(best), 1);
      // enough men for it: three to one, or everybody; a second attack elsewhere only with men enough of its own
      const b = best, take: Unit[] = []; let men = 0;
      const all = bands.reduce((a, u) => a + u.alive, 0);
      if (all < b.men * 1.2 && w.time - this.pauseT < 150) return;
      if (all < b.men * 2.2 && this.rings.length) return;
      bands.sort((p, q) => dist(p.cx, p.cz, b.x, b.z) - dist(q.cx, q.cz, b.x, b.z));
      while (bands.length && take.length < 10 && (take.length < 3 || men < b.men * 3)) { const u = bands.shift()!; take.push(u); men += u.alive; }
      const rest = bands.reduce((a, u) => a + u.alive, 0), other = bodies.reduce((a, q) => q.men > 60 ? Math.min(a, q.men) : a, Infinity);
      if (bands.length < 2 || rest < other * 2.2) while (bands.length && take.length < 10) take.push(bands.shift()!);
      const g: Ring = { phase: 'form', t0: w.time, x: b.x, z: b.z, r: b.r, members: new Map() };
      this.rings.push(g);
      this.assign(g, take, foes);
      if (!g.members.size) this.rings.pop();
    }
  }

  // ---------------- telling the bands off to their sides ----------------
  /** posts all round the enemy: near enough to rush from, out of his sight if the ground allows */
  private posts(g: Ring, foes: Unit[], from: Unit) {
    const w = this.w, t = w.terrain, out: (Post & { s: number; k: number })[] = [];
    const eyes = foes.filter(f => !f.isRouting && dist(f.cx, f.cz, g.x, g.z) < g.r + 350).slice(0, 10);
    for (let k = 0; k < BEARINGS; k++) {
      const ang = k / BEARINGS * Math.PI * 2;
      let best: (Post & { s: number; k: number }) | null = null;
      // how near they can wait to the men they will rush (not to the middle of a long position): every yard is a yard under fire
      const clear = (d: number) => { let m = Infinity; for (const f of eyes) m = Math.min(m, dist(f.cx, f.cz, g.x + Math.sin(ang) * d, g.z + Math.cos(ang) * d)); return m; };
      for (const out_ of [130, 165, 205, 260]) {
        let d = 60; while (d < g.r + 300 && clear(d) < out_) d += 15;
        const x = g.x + Math.sin(ang) * d, z = g.z + Math.cos(ang) * d;
        if (!t.inBounds(x, z, 30) || !w.pf.isPassable(x, z, from.def.mobility) || !w.pf.connected(from.cx, from.cz, x, z, from.def.mobility)) continue;
        const h = t.heightAt(x, z);
        let seen = 0; for (const f of eyes) if (t.los(f.cx, f.cy + 2, f.cz, x, h + 1.4, z) > 0.25) seen++;
        const hid = 1 - seen / Math.max(1, eyes.length);
        let s = hid * 1.4 + t.coverAt(x, z) * 0.8 - Math.abs(out_ - 165) / 200 + clamp((h - t.heightAt(g.x, g.z)) / 60, -0.4, 0.4);
        for (const f of eyes) if (dist(f.cx, f.cz, x, z) < 125) s -= 1;
        const bad = this.failed.get(k); if (bad !== undefined && w.time - bad < 600) s -= 0.7;
        if (!best || s > best.s) best = { ang, x, z, s, k };
      }
      if (best) out.push(best);
    }
    return out;
  }

  private assign(g: Ring, bands: Unit[], foes: Unit[]) {
    const have = new Map<Post, number>();
    for (const m of g.members.values()) have.set(m.post, (have.get(m.post) ?? 0) + 1);
    // two sides for two or three bands, three for up to five, four for more
    const n = g.members.size + bands.length, sides = n <= 3 ? 2 : n <= 5 ? 3 : 4;
    const cand = this.posts(g, foes, bands[0]);
    while (have.size < sides && cand.length) {
      let best: (typeof cand)[0] | null = null, bs = -Infinity;
      for (const p of cand) {
        let sep = Math.PI; for (const q of have.keys()) sep = Math.min(sep, Math.abs(angleDiff(q.ang, p.ang)));
        if (have.size && sep < 0.95) continue;
        // the nearest band's march there, round the enemy
        let near = Infinity; for (const u of bands) near = Math.min(near, this.way(g, u, p));
        const s = p.s + (have.size ? Math.min(sep, 2.2) * 0.7 : 0) - near / 700;
        if (s > bs) { bs = s; best = p; }
      }
      if (!best) break;
      have.set(best, 0); cand.splice(cand.indexOf(best), 1);
    }
    if (!have.size) return;
    // each band to the side nearest it, no side with more than its share
    const cap = Math.ceil(n / have.size), left = bands.slice();
    while (left.length) {
      let bu: Unit | null = null, bp: Post | null = null, bd = Infinity;
      for (const u of left) for (const [p, k] of have) {
        if (k >= cap) continue;
        const d = this.way(g, u, p) + (k ? 60 : 0);
        if (d < bd) { bd = d; bu = u; bp = p; }
      }
      if (!bu || !bp) break;
      left.splice(left.indexOf(bu), 1);
      const k = have.get(bp)!; have.set(bp, k + 1);
      // bands sharing a side stand beside one another
      const lat = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 70;
      const p = this.w.pf.nearestPassable(bp.x + Math.cos(bp.ang) * lat, bp.z - Math.sin(bp.ang) * lat, bu.def.mobility);
      g.members.set(bu, { post: bp, via: [...this.round(g, bu, bp), p], goT: 0 });
      bu.ai.mode = 'post'; bu.ai.modeT = this.w.time;
      bu.ai.farm = undefined; bu.occupy = false; bu.clearQueue(); bu.ai.creepTo = undefined;
      if (bu.order.type !== 'idle') bu.orderHalt();
    }
  }
  private way(g: Ring, u: Unit, p: Post) {
    const a = yawTo(u.cx - g.x, u.cz - g.z), d = dist(u.cx, u.cz, g.x, g.z);
    return Math.max(dist(u.cx, u.cz, p.x, p.z), Math.abs(angleDiff(a, p.ang)) * Math.min(d, g.r + 330));
  }
  /** way-points round the enemy, well out, for a band that must pass from one side of him to another */
  private round(g: Ring, u: Unit, p: Post) {
    const w = this.w, a0 = yawTo(u.cx - g.x, u.cz - g.z), turn = angleDiff(a0, p.ang), n = Math.floor(Math.abs(turn) / 0.7), out: { x: number; z: number }[] = [];
    const R = clamp(dist(u.cx, u.cz, g.x, g.z), g.r + 340, g.r + 520);
    for (let i = 1; i <= n; i++) {
      const a = a0 + turn * i / (n + 1), x = g.x + Math.sin(a) * R, z = g.z + Math.cos(a) * R;
      if (!w.terrain.inBounds(x, z, 30)) continue;
      const q = w.pf.nearestPassable(x, z, u.def.mobility);
      if (dist(q.x, q.z, x, z) < 90 && w.pf.connected(u.cx, u.cz, q.x, q.z, u.def.mobility)) out.push(q);
    }
    return out;
  }

  // ---------------- carrying it out ----------------
  private end(g: Ring) {
    for (const u of g.members.keys()) if (u.ai.mode === 'post') { u.ai.mode = 'hold'; u.ai.home = { x: u.ax, z: u.az, facing: u.facing }; }
    this.rings.splice(this.rings.indexOf(g), 1); this.pauseT = this.w.time;
  }
  private run(g: Ring, foes: Unit[]) {
    const w = this.w, age = w.time - g.t0;
    for (const u of [...g.members.keys()]) if (!this.free(u) || u.ai.mode === 'resupply') g.members.delete(u);
    if (!g.members.size) { this.end(g); return; }
    const near = foes.filter(f => !f.isRouting && f.alive > 0 && dist(f.cx, f.cz, g.x, g.z) < g.r + 130);
    if (g.phase === 'form') {
      // the enemy has moved off, or was never there in strength
      if (age > 20 && !near.length) { this.end(g); return; }
      let there = 0, fit = 0, men = 0; const sides = new Set<Post>(), all = new Set<Post>();
      for (const [u, m] of g.members) {
        all.add(m.post);
        // thrown into something else on the way (a rush at a broken enemy, falling back under shell): it comes back to its post
        if (u.ai.mode !== 'post') { if (u.ai.mode === 'hold') u.ai.mode = 'post'; else continue; }
        const p = m.via[0];
        if (dist(u.ax, u.az, p.x, p.z) < (m.via.length > 1 ? 70 : 30)) {
          if (m.via.length > 1) m.via.shift(); else { there++; men += u.alive; if (u.fatigue < 55 && u.confidence > 55) fit++; sides.add(m.post); if (u.order.type === 'idle') u.order.facing = yawTo(g.x - u.cx, g.z - u.cz); continue; }
        }
        if (u.state === 'wavering' || u.inMelee) continue;
        const q = m.via[0];
        const on = u.ai.creepTo as { x: number; z: number } | undefined, creeping = u.order.type === 'move' && !!on && dist(on.x, on.z, q.x, q.z) < 5;
        if (!creeping && (u.order.type === 'idle' || dist(u.order.x, u.order.z, q.x, q.z) > 25)) {
          if (u.formation !== 'skirmish' && !u.pendingFormation) u.setFormation('skirmish');
          // by ravines and dead ground where there are any (ground.ts)
          if (dist(u.cx, u.cz, q.x, q.z) > 120 && this.ground?.creep(u, q.x, q.z, 20, yawTo(g.x - q.x, g.z - q.z))) continue;
          u.orderMove(q.x, q.z, yawTo(g.x - q.x, g.z - q.z), dist(u.cx, u.cz, g.x, g.z) < g.r + 330 && u.fatigue < 25);
        }
      }
      const n = g.members.size, want = clamp(0.8 * this.keen(), 0.5, 1);
      // rested, in heart, in number and on every side; after a while with what there is
      const foe = near.reduce((a, f) => a + f.alive, 0);
      const go = (fit >= Math.ceil(n * want) && sides.size === all.size && men > foe * 1.1 * this.keen()) || (age > 210 && there >= n * 0.6 && sides.size >= Math.min(2, all.size) && men > foe * 0.8 * this.keen()) || (age > 360 && there >= Math.min(2, n) && men > foe * 0.5);
      if (go) this.launch(g, near.length ? near : foes);
      else if (age > 420) this.end(g);
    } else if (g.phase === 'assault') {
      let on = 0;
      for (const [u, m] of g.members) {
        if (!m.back && w.time >= m.goT && u.ai.mode === 'post') {
          let tg = m.tg; if (!tg || tg.removed || tg.alive === 0) tg = this.target(u, near, new Map()) ?? undefined;
          if (!tg || u.state === 'wavering') { m.back = true; continue; }
          u.setFormation('mass'); u.setFireMode('hold'); u.orderAttack(tg, true, true);
          u.ai.mode = 'rush'; u.ai.modeT = w.time; u.ai.wave = true; m.back = true; // (gone in)
        }
        if (u.ai.mode === 'rush' || u.inMelee || !m.back) on++;
      }
      if ((!on && age > 10) || age > 150) {
        // did it carry? if the enemy still stands there, the sides tried are remembered as bad ones
        const won = !near.length || w.objectives.list.some(o => dist(o.x, o.z, g.x, g.z) < o.radius + g.r && w.objectives.owner(o) === this.side);
        if (!won) for (const m of g.members.values()) this.failed.set(Math.round(m.post.ang / (Math.PI * 2) * BEARINGS) % BEARINGS, w.time);
        g.phase = 'regroup'; g.t0 = w.time;
        for (const u of g.members.keys()) { u.ai.wave = undefined; if (won) g.members.delete(u); }
      }
    } else {
      // those not broken draw off the way they came and rest
      for (const [u, m] of g.members) {
        if (u.ai.mode !== 'hold' && u.ai.mode !== 'relocate' || u.inMelee) continue;
        const d = dist(u.cx, u.cz, g.x, g.z), out = g.r + 300;
        if (d < out - 60 && u.ai.mode === 'hold') {
          const q = w.pf.nearestPassable(g.x + Math.sin(m.post.ang) * out, g.z + Math.cos(m.post.ang) * out, u.def.mobility);
          u.orderMove(q.x, q.z, yawTo(g.x - q.x, g.z - q.z), true); u.ai.mode = 'post';
        } else u.ai.mode = 'post';
      }
      if (age > 60 * clamp(this.keen(), 0.5, 1.3)) this.end(g);
    }
  }

  private launch(g: Ring, near: Unit[]) {
    const w = this.w, taken = new Map<Unit, number>();
    let far = 0; const run = new Map<Unit, number>();
    for (const [u, m] of g.members) {
      if (u.ai.mode !== 'post' || u.state === 'wavering') { m.back = true; continue; }
      m.tg = this.target(u, near, taken) ?? undefined;
      if (!m.tg) { m.back = true; continue; }
      taken.set(m.tg, (taken.get(m.tg) ?? 0) + 1);
      const d = dist(u.cx, u.cz, m.tg.cx, m.tg.cz);
      // a band still far off follows when it can; it does not keep the others waiting
      if (dist(u.ax, u.az, m.post.x, m.post.z) < 160) far = Math.max(far, d);
      run.set(u, d); u.setFormation('mass');
    }
    for (const [u, d] of run) g.members.get(u)!.goT = w.time + clamp((far - d) / RUSH_SPEED, 0, 45);
    g.phase = 'assault'; g.t0 = w.time;
    this.waves++;
  }
  /** how many concerted attacks have gone in */
  waves = 0;
  /** each band takes a different company if it can: the nearest on its side, better one that shows it a flank */
  private target(u: Unit, near: Unit[], taken: Map<Unit, number>): Unit | null {
    let best: Unit | null = null, bs = Infinity;
    for (const f of near) {
      if (f.removed || f.alive === 0 || f.isRouting) continue;
      const d = dist(u.cx, u.cz, f.cx, f.cz);
      if (d > 520) continue;
      const rel = Math.abs(angleDiff(f.facing, yawTo(u.cx - f.cx, u.cz - f.cz)));
      const s = d + (taken.get(f) ?? 0) * 90 - (rel > 1.05 && f.formation !== 'square' ? 60 : 0) - (f.art ? 50 : 0) - (f.state !== 'steady' ? 50 : 0) + (f.def.category === 'cavalry' ? 120 : 0);
      if (s < bs) { bs = s; best = f; }
    }
    return best;
  }
}
