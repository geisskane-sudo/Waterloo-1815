// The masonry road bridge on the river map (2026-12-22, at the owner's wish: period arches). Modelled on what stood
// on the Kabul road in 1878–80: burnt brick in lime, low pointed Mughal arches on thick piers, as at the twelve-arched
// Bara bridge by Peshawar (c. 1629); the Surkh Pul near Gandamak (1644) is the same work in a single arch.
// See docs/HISTORICAL_NOTES.md. Built in world coordinates; the parapets are ordinary (breachable) boxes.
import { MeshBuilder } from './gl';
import { PROP_STRIDE } from './meshes';

type V = [number, number, number];
const HALF_W = 5.7, ARCHES = 7, PITCH = 8.4, SPAN = 6;

const noise = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

export function buildBridge(b: { x: number; z: number; half: number; deck: number }, water: number): MeshBuilder {
  const mb = new MeshBuilder(PROP_STRIDE);
  /** a flat face, turned to look along n whatever order its corners come in */
  const face = (n: V, col: V, ...p: V[]) => {
    const u = p[1].map((v, i) => v - p[0][i]), w = p[p.length - 1].map((v, i) => v - p[0][i]);
    const turn = (u[1] * w[2] - u[2] * w[1]) * n[0] + (u[2] * w[0] - u[0] * w[2]) * n[1] + (u[0] * w[1] - u[1] * w[0]) * n[2];
    if (turn < 0) p.reverse();
    const l = Math.hypot(...n), o = mb.count;
    for (const q of p) mb.vertex(...q, n[0] / l, n[1] / l, n[2] / l, ...col);
    for (let k = 1; k < p.length - 1; k++) mb.tri(o, o + k, o + k + 1);
  };
  const foot = water - 4, spring = water + 0.15, rise = Math.min(3.1, b.deck - 0.8 - spring), top = b.deck + 0.03;
  /** the underside of the arches at z (from the middle of the bridge), or the foundations at a pier or abutment */
  const inArch = (z: number) => { const k = Math.round(z / PITCH); return Math.abs(k) <= (ARCHES - 1) / 2 ? (z - k * PITCH) / (SPAN / 2) : 2; };
  const curve = (u: number) => spring + rise * (0.68 * Math.sqrt(Math.max(0, 1 - u * u)) + 0.32 * (1 - Math.abs(u)));
  // brickwork: courses of slightly different burning, stained dark towards the water
  const brick = (y: number, z: number, k = 1): V => {
    const v = k * (0.9 + 0.13 * noise(Math.round(y * 9), 1) + 0.07 * noise(Math.round(y * 9), Math.round(z * 3))) * (0.7 + 0.3 * Math.min(1, Math.max(0, (y - water) / 1.1)));
    return [0.6 * v, 0.475 * v, 0.38 * v];
  };
  // where the faces are cut along the bridge: every edge of an arch, and steps between
  const cuts: number[] = [];
  for (let k = -(ARCHES - 1) / 2; k <= (ARCHES - 1) / 2; k++) for (let i = 0; i <= 14; i++) cuts.push(k * PITCH - Math.cos(i / 14 * Math.PI) * SPAN / 2);
  for (let k = -ARCHES / 2; k <= ARCHES / 2; k++) for (const o of [-0.6, 0, 0.6]) cuts.push(k * PITCH + o);
  for (let z = ARCHES / 2 * PITCH + 1.2; z < b.half; z += 1.2) cuts.push(z, -z);
  cuts.push(-b.half, b.half);
  cuts.sort((p, q) => p - q);
  const COURSE = 0.2, X = b.x;
  for (let i = 0; i < cuts.length - 1; i++) {
    const z0 = cuts[i], z1 = cuts[i + 1], zm = (z0 + z1) / 2;
    if (z1 - z0 < 1e-4) continue;
    const open = Math.abs(inArch(zm)) < 1;
    const y0 = open ? curve(inArch(z0)) : foot, y1 = open ? curve(inArch(z1)) : foot;
    for (const s of [-1, 1]) {
      const x = X + s * HALF_W;
      for (let y = foot; y < top; y += COURSE) {
        const a0 = Math.max(y, y0), a1 = Math.max(y, y1), c = Math.min(top, y + COURSE);
        if (a0 >= c && a1 >= c) continue;
        face([s, 0, 0], brick(y, zm), [x, Math.min(a0, c), b.z + z0], [x, Math.min(a1, c), b.z + z1], [x, c, b.z + z1], [x, c, b.z + z0]);
      }
      // the ring of bricks set on edge round the arch, standing a little proud
      if (open) {
        const xr = x + s * 0.09, t = 0.42, col = brick(y0, z0, noise(i, s) > 0.5 ? 1.16 : 1.05);
        face([s, 0, 0], col, [xr, y0, b.z + z0], [xr, y1, b.z + z1], [xr, y1 + t, b.z + z1], [xr, y0 + t, b.z + z0]);
        face([0, 1, 0], col, [x, y0 + t, b.z + z0], [x, y1 + t, b.z + z1], [xr, y1 + t, b.z + z1], [xr, y0 + t, b.z + z0]);
      }
    }
    // the vault beneath, darker towards the middle where little light comes
    if (open) {
      const N = 6, n: V = [0, -(z1 - z0), y1 - y0];
      for (let q = 0; q < N; q++) {
        const xa = X - HALF_W + q / N * 2 * HALF_W, xb = xa + 2 * HALF_W / N, dark = 0.8 - 0.35 * (1 - Math.abs((q + 0.5) / N * 2 - 1));
        face(n, brick(y0, z0 + q, dark), [xa, y0, b.z + z0], [xa, y1, b.z + z1], [xb, y1, b.z + z1], [xb, y0, b.z + z0]);
      }
    }
    // the roadway: beaten earth over the vaults
    const r = 0.985 + 0.03 * noise(i, 3);
    face([0, 1, 0], [0.8 * r, 0.7 * r, 0.54 * r], [X - HALF_W, top, b.z + z0], [X + HALF_W, top, b.z + z0], [X + HALF_W, top, b.z + z1], [X - HALF_W, top, b.z + z1]);
  }
  for (const s of [-1, 1]) {
    const z = b.z + s * b.half;
    face([0, 0, s], brick(top, s), [X - HALF_W, foot, z], [X + HALF_W, foot, z], [X + HALF_W, top, z], [X - HALF_W, top, z]);
  }
  // piers: their inner faces below the arches, and cutwaters up and down stream under sloping caps
  for (let k = -ARCHES / 2; k <= ARCHES / 2; k++) {
    const zc = b.z + k * PITCH, h = (PITCH - SPAN) / 2;
    for (const s of [-1, 1]) {
      if (Math.abs(k * PITCH + s * h) < ARCHES / 2 * PITCH) // (not the abutments' landward side)
        face([0, 0, s], brick(water, k, 0.8), [X - HALF_W, foot, zc + s * h], [X + HALF_W, foot, zc + s * h], [X + HALF_W, spring, zc + s * h], [X - HALF_W, spring, zc + s * h]);
      if (Math.abs(k) === ARCHES / 2) continue;
      const x = X + s * HALF_W, nose = x + s * 1.7, y = spring + 1.1;
      for (const e of [-1, 1]) {
        for (let q = foot; q < y; q += COURSE) {
          const c = Math.min(y, q + COURSE);
          face([s * h, 0, e * 1.7], brick(q, k * 5 + e), [x, q, zc + e * h], [nose, q, zc], [nose, c, zc], [x, c, zc + e * h]);
        }
        face([s * 0.6, 1, e * 0.7], brick(y, k + e, 1.08), [x, y, zc + e * h], [nose, y, zc], [x, y + 1, zc]);
      }
    }
  }
  // a short domed pillar at each end of the parapets
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const cx = X + sx * 5.4, cz = b.z + sz * (b.half + 0.1), R = 0.55, SIDES = 8;
    const prof: [number, number][] = [[R, b.deck - 1.5], [R, b.deck + 1.7], [R * 1.25, b.deck + 1.75], [R * 1.25, b.deck + 1.9], [R * 0.95, b.deck + 1.95], [R * 0.85, b.deck + 2.25], [R * 0.45, b.deck + 2.55], [0.02, b.deck + 2.8]];
    for (let p = 0; p < prof.length - 1; p++) for (let q = 0; q < SIDES; q++) {
      const a0 = q / SIDES * 2 * Math.PI, a1 = (q + 1) / SIDES * 2 * Math.PI, am = (a0 + a1) / 2, [r0, h0] = prof[p], [r1, h1] = prof[p + 1];
      const P = (r: number, y: number, a: number): V => [cx + r * Math.cos(a), y, cz + r * Math.sin(a)];
      face([Math.cos(am) * (h1 - h0), r0 - r1, Math.sin(am) * (h1 - h0)], brick(h0, q + p, p > 3 ? 1.3 : 1.05), P(r0, h0, a0), P(r0, h0, a1), P(r1, h1, a1), P(r1, h1, a0));
    }
  }
  return mb;
}
