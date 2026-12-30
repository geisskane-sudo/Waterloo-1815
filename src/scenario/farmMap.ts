// La Haye Sainte and the ground round it, at full size. North is −z: the allied ridge and the crossroads lie to the
// north, the French come from the south. The Brussels road runs north–south along x = 0 with the farm on its west side.
// Documented (docs/HISTORICAL_NOTES.md): a walled court with the house to the north, stables to the west and the great
// barn to the south; main gate on the road; the barn's west doorway open (its door had been burnt); a kitchen garden
// (about 60 m) to the north, an orchard (about 200 m) to the south; the sandpit across the road by the garden.
// Interpretation: exact lengths of walls, the heights of the ground, the crops.
import { Terrain, Ground, type Box } from '../terrain/terrain';
import { Rng, fbm } from '../core/rng';
import { smoothstep } from '../core/math';
import { stampTree } from '../terrain/flora';
import type { MapResult, Landmark } from './types';

export const W = 1000, D = 920, RES = 2;
export const YARD = { x: -36, z: -4 }, ORCHARD = { x: -40, z: 118 }, GARDEN = { x: -36, z: -63 }, SANDPIT = { x: 42, z: -78 }, CREST = -265;
/** the ways in: `gate` names the closed gate standing in it (sim/gates.ts) */
export const ENTRIES = [
  { name: 'the barn doorway', x: -60, z: 22.5, nx: -1, nz: 0 },
  { name: 'the main gate', x: -10, z: 6, nx: 1, nz: 0, gate: 'main' },
  { name: 'the west gate', x: -60, z: -6, nx: -1, nz: 0, gate: 'west' },
  { name: 'the garden passage', x: -32.5, z: -30, nx: 0, nz: -1 },
];

function height(x: number, z: number) {
  const ridge = smoothstep(-40, CREST, z), back = smoothstep(CREST - 10, -460, z), french = smoothstep(200, 460, z), hollow = 1 - smoothstep(60, 200, Math.abs(z - 160));
  return 34 + 11 * ridge - 7 * back + 9 * french - 2.5 * hollow + 1.6 * fbm(x / 260, z / 260, 1815, 3) + 0.25 * fbm(x / 40, z / 40, 1816, 2);
}

export function buildFarmMap(): MapResult {
  const t = new Terrain(W, D, RES), rng = new Rng(1815), { nx, nz } = t;
  const each = (fn: (x: number, z: number, i: number) => void) => { for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) fn(t.minX + i * RES, t.minZ + j * RES, j * nx + i); };
  const yard = height(YARD.x, YARD.z);
  each((x, z, i) => {
    let h = height(x, z);
    // the farm stands level
    const d = Math.max(Math.abs(x + 37) - 30, Math.abs(z) - 36); h += (yard - h) * smoothstep(26, 0, d);
    // the sandpit, and the lane sunk between banks along the crest, east of the road
    h -= 3.2 * smoothstep(17, 9, Math.hypot(x - SANDPIT.x, (z - SANDPIT.z) * 1.15));
    if (x > 14) h -= 1.1 * smoothstep(7, 3.5, Math.abs(z - CREST));
    t.heights[i] = h;
  });
  const inYard = (x: number, z: number) => x > -62 && x < -10 && z > -30 && z < 32;
  const inOrchard = (x: number, z: number) => x > -78 && x < -9 && z > 40 && z < 200;
  const inGarden = (x: number, z: number) => x > -64 && x < -10 && z > -94 && z < -36;
  each((x, z, i) => {
    let g = Ground.Dirt; // (grass: the colours are the renderer's)
    if (fbm(x / 60, z / 60, 1820, 3) > 0.2) g = Ground.Scrub;
    if (inYard(x, z)) g = Ground.Gravel; // (cobbles: no cover but the walls)
    if (inOrchard(x, z)) g = Ground.Orchard;
    if (inGarden(x, z)) g = Ground.Ploughed;
    if (Math.abs(x) < 4.5 || Math.abs(z - CREST) < 3.5) g = Ground.Track;
    t.ground[i] = g;
    if (g === Ground.Orchard) t.veg[i] = 0.008;
    if (g === Ground.Scrub) { t.ground[i] = Ground.Dirt; t.veg[i] = 0.002; }
    const p = Math.hypot(x - SANDPIT.x, (z - SANDPIT.z) * 1.15);
    if (p < 17) { t.ground[i] = p < 10 ? Ground.Gravel : Ground.Dirt; t.cover[i] = 0.5; }
    if (x > 14 && Math.abs(z - CREST) < 6) t.cover[i] = 0.45;
  });
  // standing rye, trodden near the farm and the roads: tall enough to hide a kneeling man
  const plot = (x: number, z: number, w: number, d: number, type: Ground) => {
    t.plots.push({ x, z, w, d, yaw: 0, type });
    each((px, pz, i) => { if (Math.abs(px - x) < w / 2 && Math.abs(pz - z) < d / 2) { t.ground[i] = type; t.crop[i] = type === Ground.Crop ? 1 : 0; } });
  };
  const C = Ground.Crop, G = Ground.Green, F = Ground.Field;
  for (const [x, z, w, d, k] of [
    [-190, -140, 150, 150, C], [-190, 30, 130, 150, G], [-200, 200, 160, 150, C], [-380, -120, 180, 210, G], [-380, 120, 190, 220, C], [-390, 335, 170, 160, F],
    [140, -170, 130, 120, C], [120, -10, 170, 150, C], [120, 170, 180, 160, G], [330, -120, 200, 220, G], [330, 110, 190, 200, C], [340, 330, 180, 170, F], [-200, -365, 260, 130, G], [190, -365, 260, 130, F],
  ] as [number, number, number, number, Ground][]) plot(x, z, w, d, k);

  // ---- the farm ----
  const wall = (x0: number, z0: number, x1: number, z1: number, h = 2.7, extra: Partial<Box> = {}) =>
    t.addBox({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: Math.hypot(x1 - x0, z1 - z0), d: 0.6, h, yaw: Math.atan2(-(z1 - z0), x1 - x0), kind: 'wall', ...extra });
  const house = (x0: number, x1: number, z0: number, z1: number, h: number, roof: number) => t.addBox({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0, h, yaw: 0, kind: 'house', roof });
  // the house (north), with the passage through it to the garden
  house(-56, -35, -36, -27, 5.2, 3.6); house(-30, -14, -36, -27, 6.2, 4.2);
  wall(-14, -31.5, -10, -31.5);
  // stables (west), the west gate between them
  house(-64, -56, -36, -9, 3.6, 3); house(-64, -56, -3, 19.5, 3.6, 3);
  wall(-60, -9, -60, -3, 2.8, { gate: 'west' });
  // the great barn (south); its west doorway stood open: the gap by the stables
  house(-64, -24, 25.5, 36, 4.6, 5);
  wall(-24, 31, -10, 31);
  // the wall along the road, with the main gate
  wall(-10, -31.5, -10, 3.5); wall(-10, 8.5, -10, 31); wall(-10, 3.5, -10, 8.5, 3, { gate: 'main' });
  house(-16, -11, 10.5, 16, 2.4, 1.2); // the piggery by the gate
  // the garden's low wall by the road
  wall(-10, -94, -10, -36, 1.2);
  // hedges: thick enough to hide men and slow a rush, but no wall
  const hedge = (x0: number, z0: number, x1: number, z1: number, gaps: [number, number][] = []) => {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L / 1.7);
    for (let k = 0; k <= n; k++) {
      const f = k / n, x = x0 + (x1 - x0) * f, z = z0 + (z1 - z0) * f; if (gaps.some(([a, b]) => f * L > a && f * L < b)) continue;
      t.trees.push({ x: x + rng.range(-0.3, 0.3), z: z + rng.range(-0.3, 0.3), h: rng.range(1.3, 1.9), r: rng.range(1.1, 1.5), kind: 'scrub' });
      for (const [ox, oz] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) { const i = t.idxAt(x + ox, z + oz); t.veg[i] = Math.max(t.veg[i], 0.16); t.cover[i] = Math.max(t.cover[i], 0.42); }
    }
  };
  hedge(-64, -38, -64, -94); hedge(-64, -94, -12, -94, [[24, 29]]);
  hedge(-78, 40, -78, 200, [[70, 76]]); hedge(-78, 200, -9, 200, [[30, 38]]); hedge(-9, 200, -9, 38, [[60, 66], [120, 126]]);
  for (let z = 50; z < 196; z += 11) for (let x = -71; x < -14; x += 10) if (rng.chance(0.85)) {
    const tr = { x: x + rng.range(-1.5, 1.5), z: z + rng.range(-1.5, 1.5), h: rng.range(4, 5.5), r: rng.range(2, 2.7), kind: 'tree' as const, sp: 'fruit' }; t.trees.push(tr); stampTree(t, tr);
  }
  // no horseman gets through the hedges, or into the court
  each((x, z, i) => { if (inGarden(x, z) || (x > -66 && x < -8 && z > -38 && z < 38) || (x > -81 && x < -6 && z > 37 && z < 203)) t.nohorse[i] = 1; });
  // the barricade across the road, and the elm at the crossroads
  t.addBox({ x: 0, z: 36, w: 10, d: 2.4, h: 1.2, yaw: 0, kind: 'abatis' });
  for (const [x, z, h] of [[-9, CREST - 9, 13], [26, -120, 6], [30, -98, 5]]) { const tr = { x, z, h, r: h * 0.38, kind: 'tree' as const, sp: 'walnut' }; t.trees.push(tr); stampTree(t, tr); }
  t.finalizeCover();
  const lm = (name: string, x: number, z: number): Landmark => ({ name, x, z });
  return {
    terrain: t, far: 4200,
    backdrop: (x, z) => 38 + 7 * fbm(x / 700, z / 700, 1830, 3) + 3 * fbm(x / 240, z / 240, 1831, 3),
    landmarks: {
      farm: lm('La Haye Sainte', YARD.x, YARD.z), orchard: lm('The Orchard', ORCHARD.x, ORCHARD.z), garden: lm('The Kitchen Garden', GARDEN.x, GARDEN.z),
      sandpit: lm('The Sandpit', SANDPIT.x, SANDPIT.z), crossroads: lm('The Crossroads', 0, CREST), ridge: lm('Mont-Saint-Jean Ridge', -220, CREST),
    },
  };
}
