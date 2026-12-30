// How the tribes use the ground (owner, 2026-12-25; stage 3 of the realism list). `Viewshed` (sim/sight.ts) keeps a map of
// what the enemy bodies this side knows of can see; from it
//  - `creep` lays a way forward along ravines, dead ground and the lee of walls, in hops, instead of the nearest way;
//  - `farm` finds a walled farm, garden or hamlet worth holding: near, empty, and within reach of the enemy with fire.
import type { World } from '../sim/world';
import type { Unit } from '../sim/unit';
import type { Side } from '../data/units';
import { Viewshed, SEEN_CELL } from '../sim/sight';
import { occupyValue } from '../sim/occupy';

const CELL = 24;
interface Strong { x: number; z: number; r: number }

export class GroundSense {
  readonly seen: Viewshed;
  private strong?: Strong[];
  private budget = 0;
  constructor(private w: World, private side: Side) {
    this.seen = new Viewshed(w, u => u.side !== side && !!u.spotted[side] && !u.ai.stranded, 900);
  }
  /** every step or so while there are tribesmen to guide */
  look() { this.seen.update(); }
  /** at each round of the army AI: one long way may be laid */
  tick() { this.budget = 1; }

  /** how far a spot is open to the enemy's view, 0–1 */
  exposed(x: number, z: number): number {
    const t = this.w.terrain, v = this.seen, i = Math.floor((x - t.minX) / SEEN_CELL), j = Math.floor((z - t.minZ) / SEEN_CELL);
    return i < 0 || j < 0 || i >= v.gx || j >= v.gz ? 0 : v.now[j * v.gx + i] / 255;
  }

  /** for each cell of the 24 m grid, its lowest passable spot, and how far that lies below the ground about it (0–1): the
   *  beds of ravines and ditches, which the map of the enemy's view is too coarse to show */
  private low = new Map<string, { x: Float32Array; z: Float32Array; deep: Float32Array }>();
  private lie(m: Unit['def']['mobility']) {
    let c = this.low.get(m); if (c) return c;
    const w = this.w, t = w.terrain, nx = Math.ceil(t.width / CELL), nz = Math.ceil(t.depth / CELL);
    c = { x: new Float32Array(nx * nz), z: new Float32Array(nx * nz), deep: new Float32Array(nx * nz).fill(-1) };
    for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
      let best = Infinity; const k = j * nx + i;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const x = t.minX + (i + 0.5) * CELL + a * 8, z = t.minZ + (j + 0.5) * CELL + b * 8, h = t.heightAt(x, z) + (a || b ? 0.3 : 0);
        if (h < best && w.pf.isPassable(x, z, m)) { best = h; c.x[k] = x; c.z[k] = z; }
      }
      if (best === Infinity) continue;
      // both banks must stand above it, one way or another: a valley floor is not a ravine
      let d = 0;
      for (let q = 0; q < 4; q++) { const sx = Math.sin(q * Math.PI / 4), sz = Math.cos(q * Math.PI / 4), up = (s: number) => Math.max(t.heightAt(c!.x[k] + sx * s * 18, c!.z[k] + sz * s * 18), t.heightAt(c!.x[k] + sx * s * 30, c!.z[k] + sz * s * 30)) - best; d = Math.max(d, Math.min(up(1), up(-1))); }
      c.deep[k] = Math.max(0, Math.min(1, (d - 0.6) / 1.8));
    }
    this.low.set(m, c); return c;
  }

  /** send a band to (gx, gz), or to within `stop` of it, by the ground the enemy sees least; false if there is no way or
   *  it is not this band's turn */
  creep(u: Unit, gx: number, gz: number, stop: number, facing: number | null, far = 9999): boolean {
    if (this.budget <= 0) return false;
    this.budget--;
    const w = this.w;
    const way = this.way(u, gx, gz, stop); if (!way || !way.length) return false;
    let left = far, first = true;
    for (let k = 0; k < way.length && left > 0; k++) {
      const p = way[k], from = k ? way[k - 1] : { x: u.cx, z: u.cz };
      left -= Math.hypot(p.x - from.x, p.z - from.z);
      // run where they can be seen, walk where they cannot
      const run = this.exposed((p.x + from.x) / 2, (p.z + from.z) / 2) > 0.5 && u.fatigue < 45 && w.op?.def.kind !== 'raid';
      const f = facing ?? Math.atan2(gx - p.x, gz - p.z);
      if (first) { u.clearQueue(); u.orderMove(p.x, p.z, f, run); first = false; }
      else u.queue.push({ type: 'move', x: p.x, z: p.z, facing: f, target: null, run, charge: false, keepFacing: false });
    }
    u.ai.creepTo = { x: gx, z: gz };
    return true;
  }

  /** the covered way: cheapest over a 24 m grid, open ground costing several times what hidden ground does */
  way(u: Unit, gx: number, gz: number, stop: number): { x: number; z: number }[] | null {
    const w = this.w, t = w.terrain, nx = Math.ceil(t.width / CELL), nz = Math.ceil(t.depth / CELL);
    const si = Math.min(nx - 1, Math.max(0, Math.floor((u.ax - t.minX) / CELL))), sj = Math.min(nz - 1, Math.max(0, Math.floor((u.az - t.minZ) / CELL)));
    const lie = this.lie(u.def.mobility), cx = (i: number, j: number) => lie.x[j * nx + i], cz = (i: number, j: number) => lie.z[j * nx + i];
    const g = new Float32Array(nx * nz).fill(Infinity), from = new Int32Array(nx * nz).fill(-1), done = new Uint8Array(nx * nz);
    const heap: [number, number][] = [];
    const push = (f: number, k: number) => { let i = heap.push([f, k]) - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], l = heap.pop()!; if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= heap[i][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return top; };
    const s0 = sj * nx + si; g[s0] = 0; push(0, s0);
    let end = -1;
    for (let n = 0; heap.length && n < 4000; n++) {
      const [, k] = pop(); if (done[k]) continue; done[k] = 1;
      const i = k % nx, j = (k / nx) | 0, hx = k === s0 ? u.ax : cx(i, j), hz = k === s0 ? u.az : cz(i, j);
      if (Math.hypot(hx - gx, hz - gz) <= Math.max(stop, CELL)) { end = k; break; }
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        if (!a && !b) continue;
        const ni = i + a, nj = j + b; if (ni < 1 || nj < 1 || ni >= nx - 1 || nj >= nz - 1) continue;
        const q = nj * nx + ni; if (done[q]) continue;
        if (lie.deep[q] < 0) continue;
        const x = cx(ni, nj), z = cz(ni, nj); if (!w.pf.isPassable((x + hx) / 2, (z + hz) / 2, u.def.mobility)) continue;
        const L = Math.hypot(x - hx, z - hz) || 1, up = Math.abs(t.heightAt(x, z) - t.heightAt(hx, hz)) / L;
        const c = g[k] + L * (1 + 4 * this.exposed(x, z) * (1 - 0.5 * t.coverAt(x, z)) * (1 - 0.85 * lie.deep[q]) + up);
        if (c < g[q]) { g[q] = c; from[q] = k; push(c + Math.hypot(x - gx, z - gz), q); }
      }
    }
    if (end < 0) return null;
    const all: { x: number; z: number }[] = [];
    for (let k = end; k !== s0 && k >= 0; k = from[k]) all.push({ x: lie.x[k], z: lie.z[k] });
    all.reverse();
    // keep the bends, and a point every hundred metres or so
    const out: { x: number; z: number }[] = []; let since = 0, lx = u.ax, lz = u.az;
    all.forEach((p, k) => {
      const n = all[k + 1]; since += Math.hypot(p.x - lx, p.z - lz);
      const bend = n ? Math.abs((p.x - lx) * (n.z - p.z) - (p.z - lz) * (n.x - p.x)) > 1 : true;
      if (!n || since > 90 || (bend && since > 40)) { out.push(p); since = 0; }
      lx = p.x; lz = p.z;
    });
    return out;
  }

  private spots(): Strong[] {
    if (this.strong) return this.strong;
    const w = this.w, out: Strong[] = w.terrain.qalas.map(q => ({ x: q.x, z: q.z, r: q.r }));
    for (const l of Object.values(w.map.landmarks)) if (!out.some(o => Math.hypot(o.x - l.x, o.z - l.z) < 50) && w.terrain.boxes.some(b => (b.kind === 'house' || b.kind === 'wall') && Math.hypot(b.x - l.x, b.z - l.z) < 35)) out.push({ x: l.x, z: l.z, r: 30 });
    return (this.strong = out);
  }
  /** a walled place this band could hold against the enemy it knows of */
  farm(u: Unit, foes: Unit[], reach: number): { x: number; z: number } | null {
    const w = this.w; let best: { x: number; z: number } | null = null, bs = 0;
    const range = Math.max(180, (u.firearm?.effectiveRangeM ?? 150) * 1.4);
    for (const s of this.spots()) {
      const d = Math.hypot(s.x - u.cx, s.z - u.cz); if (d > reach) continue;
      let near = Infinity; let nf: Unit | null = null;
      for (const f of foes) if (!f.isRouting) { const e = Math.hypot(f.cx - s.x, f.cz - s.z); if (e < near) { near = e; nf = f; } }
      // not under the enemy's nose, nor out of the fight, nor on the far side of him
      if (!nf || near < 130 || near > range + 260 || d > Math.hypot(nf.cx - u.cx, nf.cz - u.cz) + 40) continue;
      if (w.units.some(o => o !== u && o.side === this.side && !o.removed && o.alive > 0 && ((o.occupy && Math.hypot(o.cx - s.x, o.cz - s.z) < s.r + 25) || (o.ai.farm && Math.hypot(o.ai.farm.x - s.x, o.ai.farm.z - s.z) < 40)))) continue;
      const v = 1.4 - d / reach - Math.max(0, near - range) / 400;
      if (v <= bs) continue;
      const p = w.pf.nearestPassable(s.x, s.z, u.def.mobility);
      if (Math.hypot(p.x - s.x, p.z - s.z) > s.r + 10 || !w.pf.connected(u.cx, u.cz, p.x, p.z, u.def.mobility)) continue;
      if (occupyValue(w, p.x, p.z, u.alive, Math.atan2(nf.cx - s.x, nf.cz - s.z)) < 0.4) continue;
      bs = v; best = p;
    }
    return best;
  }
}
