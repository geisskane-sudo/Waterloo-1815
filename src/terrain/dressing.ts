// Small things that make a plain look lived in (owner, 2026-12-22: Garmab looked empty, Deh-i-Kalan's fields stopped at
// a line): fields that thin out from their water, karez lines, ruined forts, hamlets, shrines with graves, sheepfolds,
// scrub along the ravines. Call them after the ground is classified and before `addFieldPatchwork`/`finalizeCover`,
// except `karezMounds`, which shapes the heights and must come before.
import { Terrain, Ground } from './terrain';
import { Rng, fbm } from '../core/rng';
import { pickSp, stampTree } from './flora';

/** is (x, z) tilled, `d` metres from the water or village it depends on? Solid near by, patches further out, none past `reach` */
export function tilled(d: number, reach: number, x: number, z: number, seed: number) {
  if (d > reach) return false;
  return fbm(x / 80, z / 80, seed, 3) + 0.35 * fbm(x / 26, z / 26, seed + 7, 2) > -0.95 + 1.4 * (d / reach);
}

export interface P2 { x: number; z: number }

/** the shafts of a karez along a line, a mound of spoil round each; returns them so the ground can be marked */
export function karezMounds(t: Terrain, line: P2[], skip: (x: number, z: number) => boolean, step = 26): P2[] {
  const out: P2[] = [];
  let left = 0;
  for (let k = 0; k + 1 < line.length; k++) {
    const a = line[k], b = line[k + 1], L = Math.hypot(b.x - a.x, b.z - a.z);
    for (; left < L; left += step) { const f = left / L, x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f; if (t.inBounds(x, z, 12) && !skip(x, z)) out.push({ x, z }); }
    left -= L;
  }
  for (const s of out) for (let j = t.vz(s.z - 8); j <= t.vz(s.z + 8); j++) for (let i = t.vx(s.x - 8); i <= t.vx(s.x + 8); i++) {
    const d = Math.hypot(t.minX + i * t.res - s.x, t.minZ + j * t.res - s.z);
    t.heights[j * t.nx + i] += 1.7 * Math.max(0, 1 - (d / 7) ** 2) - (d < 1.5 ? 1.2 : 0);
  }
  return out;
}
export function markKarez(t: Terrain, shafts: P2[]) {
  for (const s of shafts) for (let j = t.vz(s.z - 8); j <= t.vz(s.z + 8); j++) for (let i = t.vx(s.x - 8); i <= t.vx(s.x + 8); i++)
    if (Math.hypot(t.minX + i * t.res - s.x, t.minZ + j * t.res - s.z) < 7 && t.ground[j * t.nx + i] !== Ground.Track) t.ground[j * t.nx + i] = Ground.Karez;
}

/** an old mud fort fallen in: stretches of wall of uneven height with gaps, the stumps of its towers, heaps of brick */
export function ruinedFort(t: Terrain, c: P2, half: number, yaw: number, rng: Rng) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw), P = (u: number, v: number) => ({ x: c.x + u * cs + v * sn, z: c.z - u * sn + v * cs });
  for (let k = 0; k < 4; k++) {
    const n = 5, len = half * 2 / n;
    for (let q = 0; q < n; q++) {
      const m = -half + (q + 0.5) * len, e = [P(m, -half), P(half, m), P(-m, half), P(-half, -m)][k], y = yaw + (k % 2 ? Math.PI / 2 : 0);
      // the gateway in the middle of the south side, and a breach here and there
      if ((k === 2 && q === 2) || rng.chance(0.2)) { if (k !== 2 || q !== 2) t.addBox({ ...e, w: len * 0.8, d: 3, h: 0.7, yaw: y, kind: 'rubble' }); continue; }
      t.addBox({ ...e, w: len + 0.4, d: 1.1, h: q === 0 || q === n - 1 ? rng.range(2.2, 3.4) : rng.range(1.2, 2.5), yaw: y, kind: 'wall' });
    }
    const w = P(k === 0 || k === 3 ? -half : half, k < 2 ? -half : half);
    if (k === 1) t.addBox({ ...w, w: 7, d: 6, h: 0.9, yaw, kind: 'rubble' });
    else t.addBox({ ...w, w: 6, d: 6, h: rng.range(3.5, 6.5), yaw, kind: 'tower' });
  }
  for (const [u, v] of [[-0.5, -0.55], [0.45, -0.5]]) { const p = P(u * half, v * half); t.addBox({ ...p, w: 8, d: 6, h: 0.8, yaw, kind: 'rubble' }); }
}

/** a few houses about a yard, with a mulberry or two */
export function hamlet(t: Terrain, c: P2, rng: Rng) {
  for (const [ox, oz, w, d] of [[-16, -9, 11, 8], [1, -13, 9, 8], [15, -4, 8, 11], [-14, 9, 9, 9], [6, 13, 12, 8]] as [number, number, number, number][])
    t.addBox({ x: c.x + ox, z: c.z + oz, w, d, h: rng.range(3.1, 4), yaw: rng.range(-0.12, 0.12), kind: 'house' });
  t.addBox({ x: c.x - 24, z: c.z + 1, w: 26, d: 0.8, h: 2.2, yaw: Math.PI / 2, kind: 'wall' });
  for (const [ox, oz] of [[24, 14], [-4, 25], [-30, -16]]) { const tr = { x: c.x + ox, z: c.z + oz, h: rng.range(6, 9), r: rng.range(2.6, 3.6), kind: 'tree' as const, sp: 'mulberry' }; t.trees.push(tr); stampTree(t, tr); }
}

/** a small domed shrine in its low wall, with old trees and the graves about it */
export function shrine(t: Terrain, c: P2, rng: Rng) {
  t.addBox({ x: c.x, z: c.z, w: 6, d: 6, h: 4.8, yaw: 0, kind: 'house' });
  for (const [ox, oz, w, yaw] of [[0, -9, 20, 0], [-6, 9, 8, 0], [6, 9, 8, 0], [-10, 0, 18, Math.PI / 2], [10, 0, 18, Math.PI / 2]]) t.addBox({ x: c.x + ox, z: c.z + oz, w, d: 0.7, h: 1.1, yaw, kind: 'wall' });
  for (let gx = -27; gx <= 27; gx += 3.6) for (let gz = -24; gz <= 24; gz += 4.6) {
    if ((Math.abs(gx) < 13 && Math.abs(gz) < 12) || Math.hypot(gx, gz * 1.2) > 29 || !rng.chance(0.5)) continue;
    t.addBox({ x: c.x + gx + rng.range(-0.6, 0.6), z: c.z + gz + rng.range(-0.6, 0.6), w: 0.9, d: 2.1, h: 0.5, yaw: rng.range(-0.15, 0.15), kind: 'rubble' });
  }
  for (const [ox, oz] of [[-15, -13], [16, 11]]) { const tr = { x: c.x + ox, z: c.z + oz, h: rng.range(8, 11), r: rng.range(3.4, 4.6), kind: 'tree' as const, sp: 'mulberry' }; t.trees.push(tr); stampTree(t, tr); }
}

/** a herdsman's fold: a ring of piled stones, open on the lee side */
export function sheepfold(t: Terrain, c: P2, r: number, open: number) {
  const n = 9;
  for (let k = 0; k < n; k++) {
    const a = open + (k + 0.5) / n * Math.PI * 2; if (k === 0) continue;
    t.addBox({ x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r, w: 2 * r * Math.tan(Math.PI / n) + 0.3, d: 1, h: 1.1, yaw: -a + Math.PI / 2, kind: 'sangar' });
  }
}

/** tamarisk and thorn in clumps beside a ravine; `d` gives the distance to its middle line */
export function ravineScrub(t: Terrain, rng: Rng, d: (x: number, z: number) => number, half: number, seed: number) {
  for (let j = 1; j < t.nz - 1; j++) for (let i = 1; i < t.nx - 1; i++) {
    const x = t.minX + i * t.res, z = t.minZ + j * t.res, q = d(x, z), g = t.ground[j * t.nx + i];
    if (q < half + 4 || q > half + 26 || (g !== Ground.Dirt && g !== Ground.Scrub) || fbm(x / 45, z / 45, seed, 2) < 0.08) continue;
    if (rng.chance(0.075)) t.trees.push({ x: x + rng.range(-2, 2), z: z + rng.range(-2, 2), h: rng.range(0.9, 1.8), r: rng.range(0.8, 1.6), kind: 'scrub' });
    else if (rng.chance(0.02)) { const tr = { x, z, h: rng.range(2, 3.6), r: rng.range(1.2, 2), kind: 'tree' as const, sp: 'tamarisk' }; t.trees.push(tr); stampTree(t, tr); }
  }
}

/** a mud-walled orchard with a gateway on its south side */
export function walledOrchard(t: Terrain, c: P2, w: number, d: number, rng: Rng) {
  const wall = (x: number, z: number, L: number, yaw: number) => t.addBox({ x, z, w: L, d: 0.7, h: 2.3, yaw, kind: 'wall' });
  wall(c.x, c.z - d / 2, w, 0); wall(c.x - w / 2, c.z, d, Math.PI / 2); wall(c.x + w / 2, c.z, d, Math.PI / 2);
  wall(c.x - w / 4 - 2, c.z + d / 2, w / 2 - 4, 0); wall(c.x + w / 4 + 2, c.z + d / 2, w / 2 - 4, 0);
  for (let u = -w / 2 + 4; u <= w / 2 - 4; u += 6.5) for (let v = -d / 2 + 4; v <= d / 2 - 4; v += 6.5) {
    const x = c.x + u + rng.range(-1, 1), z = c.z + v + rng.range(-1, 1), i = t.idxAt(x, z);
    t.ground[i] = Ground.Orchard; t.veg[i] = 0.03;
    if (rng.chance(0.85)) { const tr = { x, z, h: rng.range(4, 6), r: rng.range(1.9, 2.8), kind: 'tree' as const, sp: pickSp(x, z, ['fruit', 'fruit', 'mulberry']) }; t.trees.push(tr); stampTree(t, tr); }
  }
}
