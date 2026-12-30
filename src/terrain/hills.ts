// Hill country built as the real frontier hills are (2026-12-22, measured from elevation data of the hills at the edge
// of the Khost plain, 33.3 N 69.9 E, and of the Kurram valley, 33.8 N 70.1 E): a high spine throwing out finger spurs
// 300–400 m apart that sink into a gently sloping plain, each with the profile of a real ridge; then worn by water.
import { fbm } from '../core/rng';
import { smoothstep } from '../core/math';
import { segDist, streamBeds } from './tracks';
import { erode } from './erosion';
import { ridgeProfile } from './horizon';
import type { Terrain } from './terrain';

/** a ridge or spur: its crest line as [x, z, height above the plain], and how broad it is for its height (1 = measured) */
export interface Spur { pts: [number, number, number][]; wide?: number }

/** height of the hills above the plain */
export function hillsAt(spurs: Spur[], seed: number) {
  const R = spurs.map(s => {
    const xs = s.pts.map(p => p[0]), zs = s.pts.map(p => p[1]), hm = Math.max(...s.pts.map(p => p[2])), r = 2.5 * hm * (s.wide ?? 1) * 1.3 + 40;
    return { s, x0: Math.min(...xs) - r, x1: Math.max(...xs) + r, z0: Math.min(...zs) - r, z1: Math.max(...zs) + r };
  });
  return (x: number, z: number) => {
    // crests wander a little and broaden and narrow, so no line looks ruled
    const wx = x + fbm(x / 130, z / 130, seed + 51, 2) * 26, wz = z + fbm(x / 130, z / 130, seed + 52, 2) * 26;
    const broad = 1 + 0.3 * fbm(x / 170, z / 170, seed + 53, 2);
    let top = 0;
    for (const q of R) {
      if (wx < q.x0 || wx > q.x1 || wz < q.z0 || wz > q.z1) continue;
      const P = q.s.pts; let v = 0;
      for (let k = 0; k + 1 < P.length; k++) {
        const a = P[k], b = P[k + 1], g = segDist(wx, wz, { x: a[0], z: a[1] }, { x: b[0], z: b[1] }), h = a[2] + (b[2] - a[2]) * g.t;
        if (h > 0.5) v = Math.max(v, h * ridgeProfile(g.d / (h / 160 * (q.s.wide ?? 1) * broad)));
      }
      // joined with a soft hollow where two meet
      const k = Math.min(8, 0.6 * Math.min(top, v)) + 1e-3, m = Math.max(0, k - Math.abs(top - v)) / k;
      top = Math.max(top, v) + m * m * k / 4;
    }
    return top;
  };
}

/** wear the hills into gullies and lay the stream beds; the plain and any `keep` sites (x, z, radius) are spared. Returns the beds. */
export function wearHills(t: Terrain, hills: (x: number, z: number) => number, seed: number, keep: { x: number; z: number; r: number }[] = [], k = 0.026): Uint8Array {
  const spare = (x: number, z: number) => keep.reduce((m, q) => Math.min(m, smoothstep(q.r, q.r * 1.8, Math.hypot(x - q.x, z - q.z))), 1);
  const d = erode(t, { iters: 7, k, m: 0.5, creep: 0.09, erodibility: (x, z) => (0.06 + 0.94 * smoothstep(3, 18, hills(x, z))) * (0.1 + 0.9 * spare(x, z)) });
  // the gullies end in fans at the foot of the hills; on the plain only the mapped nullahs run
  for (let j = 0; j < t.nz; j++) for (let i = 0; i < t.nx; i++) if (hills(t.minX + i * t.res, t.minZ + j * t.res) < 3) d.area[j * t.nx + i] = 0;
  return streamBeds(t, d.area, seed, 9);
}
