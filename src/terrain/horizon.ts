// The country beyond the field (seen, never entered): a level plain with separate rocky ridges standing on it in
// line, and a higher range on one side only (2026-12-22, owner: the hills were too severe and came from nowhere; every
// open map lay in a bowl that rose all round it). The ridge profile is measured from elevation data of the real ridges
// west of Kandahar (Pir Paimal, 31.65 N 65.63 E): about 160 m high, 240 m wide at half height, faces about 25 degrees
// on average, the foot running out some 350 m on either side.
import { Rng, fbm } from '../core/rng';
import { smoothstep } from '../core/math';
import { segDist } from './tracks';

/** height left (0..1) at 0, 40, 80 … 400 m from the crest of a ridge 160 m high */
const PROFILE = [1, 0.9, 0.7, 0.51, 0.38, 0.275, 0.2, 0.13, 0.085, 0.035, 0];
/** the profile of a real ridge; d is the distance from the crest in units of the ridge's scale (1 = 160 m high) */
export function ridgeProfile(d: number) {
  const f = Math.abs(d) / 40, i = Math.floor(f);
  if (i >= 10) return 0;
  const k = f - i, a = PROFILE[i], b = PROFILE[i + 1];
  // (rounded over at the top: a crest men can stand on, not a knife edge)
  return f < 1 ? 1 - 0.1 * f * f : a + (b - a) * k;
}

export interface HorizonOptions {
  /** half the size of the field */
  hw: number; hd: number;
  seed: number;
  /** the ground the ridges stand on */
  plain: (x: number, z: number) => number;
  /** bearing the ridges run along, radians from east towards south (−π/4 = north-east) */
  strike: number;
  /** where the higher range lies, as a direction (x east, z south); none if left out */
  range?: { x: number; z: number };
  /** how many separate ridges */
  ridges: number;
}

/** the ground beyond the field: `near` (the map's own shape) at the edge, passing into the open country further out */
export function horizon(o: HorizonOptions, near: (x: number, z: number) => number, blend: [number, number] = [60, 700]) {
  const rng = new Rng(o.seed);
  const R: { a: { x: number; z: number }; b: { x: number; z: number }; h: number; s: number; x: number; z: number; r: number }[] = [];
  const add = (x: number, z: number, len: number, h: number, yaw: number) => {
    const c = Math.cos(yaw) * len / 2, s = Math.sin(yaw) * len / 2;
    R.push({ a: { x: x - c, z: z - s }, b: { x: x + c, z: z + s }, h, s: h / 160, x, z, r: len / 2 + 420 * h / 160 * 1.3 });
  };
  for (let tries = 0; tries < 400 && R.length < o.ridges; tries++) {
    const ang = rng.range(0, Math.PI * 2), rad = rng.range(1500, 4600), x = Math.cos(ang) * rad, z = Math.sin(ang) * rad;
    const len = rng.range(900, 2400), h = rng.range(70, 210) * (0.6 + 0.4 * smoothstep(1500, 3500, rad)), yaw = o.strike + rng.range(-0.3, 0.3);
    const c = Math.cos(yaw) * len / 2, s = Math.sin(yaw) * len / 2;
    // clear of the field and of each other's middles
    let ok = R.every(q => Math.hypot(q.x - x, q.z - z) > 1000);
    for (let k = -1; k <= 1 && ok; k += 0.25) if (Math.max(Math.abs(x + c * k) - o.hw, Math.abs(z + s * k) - o.hd) < 380) ok = false;
    if (ok) add(x, z, len, h, yaw);
  }
  if (o.range) {
    const l = Math.hypot(o.range.x, o.range.z), ux = o.range.x / l, uz = o.range.z / l;
    for (let k = -3; k <= 3; k++) for (const row of [0, 1]) {
      const along = k * 1150 + rng.range(-250, 250), out = 3500 + row * 950 + rng.range(-200, 200);
      add(ux * out - uz * along, uz * out + ux * along, rng.range(1500, 2600), rng.range(240, 330) * (row ? 1.35 : 1), Math.atan2(ux, -uz) + rng.range(-0.35, 0.35));
    }
  }
  const country = (x: number, z: number) => {
    let top = 0, apron = 0;
    for (const q of R) {
      if (Math.abs(x - q.x) > q.r || Math.abs(z - q.z) > q.r) continue;
      const g = segDist(x, z, q.a, q.b);
      const w = 1 + 0.35 * fbm(x / 260, z / 260, o.seed + 5, 3);
      // highest towards the middle, sinking to both ends, the crest rising and falling a little
      const along = (0.35 + 0.65 * Math.sqrt(Math.max(0, Math.sin(Math.PI * Math.min(0.97, Math.max(0.03, g.t)))))) * (1 + 0.35 * fbm(x / 330, z / 330, o.seed + 7, 3));
      const v = q.h * along * ridgeProfile(g.d / (q.s * w));
      top = Math.max(top, v); apron = Math.max(apron, smoothstep(700 * q.s + 200, 0, g.d));
    }
    // gullies on the rock, a gentle apron at its foot
    return o.plain(x, z) + 7 * apron + top * (1 + 0.16 * fbm(x / 70, z / 70, o.seed + 9, 3));
  };
  return (x: number, z: number) => {
    const out = Math.hypot(Math.max(0, Math.abs(x) - o.hw), Math.max(0, Math.abs(z) - o.hd)), k = smoothstep(blend[0], blend[1], out);
    return k <= 0 ? near(x, z) : k >= 1 ? country(x, z) : near(x, z) * (1 - k) + country(x, z) * k;
  };
}
