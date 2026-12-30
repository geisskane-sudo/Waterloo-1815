// Placing bodies of men by rule round a point of a map: used by the campaign's battles and, since 2026-12-22, by set
// battles with the roles reversed and the sandbox. Moved out of campaign/battle.ts unchanged but for `taken`.
import { UNIT_TYPES, type Side } from '../data/units';
import type { MapResult, Zone, ObjectiveDef } from './types';

/** the nearest ground a body of this kind can stand on, searching outwards */
export function standable(m: MapResult, x: number, z: number, mob: string) {
  const t = m.terrain;
  const ok = (px: number, pz: number) => t.inBounds(px, pz, 30) && t.passable(px, pz, mob as never) && !t.isSolid(px, pz);
  if (ok(x, z)) return { x, z };
  for (let r = 6; r < 300; r += 6) for (let k = 0; k < 16; k++) {
    const a = k / 16 * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    if (ok(px, pz)) return { x: px, z: pz };
  }
  return { x, z };
}

const RCELL = 4, RRAD = 520;
/** cells (4 m, within 520 m of the start) reachable from a point by this kind of body, by a flood over passable ground */
function reachable(m: MapResult, from: { x: number; z: number }, mob: string): Uint8Array | null {
  const t = m.terrain, n = Math.ceil(RRAD * 2 / RCELL), grid = new Uint8Array(n * n);
  const x0 = from.x - RRAD, z0 = from.z - RRAD;
  const ok = (i: number, j: number) => { const x = x0 + i * RCELL, z = z0 + j * RCELL; return t.inBounds(x, z, 30) && t.passable(x, z, mob as never)
    // (and the corners, as the route-finder asks, so a body is not put on a ledge it then gets nudged off: 2026-12-20)
    && t.passable(x - 1.5, z - 1.5, mob as never) && t.passable(x + 1.5, z - 1.5, mob as never) && t.passable(x - 1.5, z + 1.5, mob as never) && t.passable(x + 1.5, z + 1.5, mob as never); };
  const si = Math.floor(RRAD / RCELL), sj = si;
  if (!ok(si, sj)) return null;
  const q = [sj * n + si]; grid[q[0]] = 1;
  for (let h = 0; h < q.length; h++) {
    const c = q[h], i = c % n, j = (c - i) / n;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= n || b >= n) continue;
      const k = b * n + a;
      if (grid[k] || !ok(a, b)) continue;
      grid[k] = 1; q.push(k);
    }
  }
  Object.assign(grid, { x0, z0, n, count: q.length });
  return grid;
}

/**
 * The nearest point to `want` that the body can reach from the meeting point, on fairly level ground, and not on top
 * of a body already placed (38 m apart); relaxes the spacing, then the slope, if nothing is found within 300 m.
 */
function spotNear(m: MapResult, reach: Uint8Array | null, want: { x: number; z: number }, placed: { x: number; z: number }[], mob: string, toward: { x: number; z: number }) {
  if (!reach) return null;
  const t = m.terrain, g = reach as Uint8Array & { x0: number; z0: number; n: number };
  const inReach = (x: number, z: number) => {
    const i = Math.round((x - g.x0) / RCELL), j = Math.round((z - g.z0) / RCELL);
    return i >= 0 && j >= 0 && i < g.n && j < g.n && reach[j * g.n + i] === 1 && !t.isSolid(x, z);
  };
  // hillmen stand on a hillside as well as anyone stands on the flat
  const sl = mob === 'hillfoot' ? [0.7, 0.9, 1.1] : mob === 'foot' ? [0.35, 0.5, 0.8] : [0.3, 0.45, 0.6];
  for (const [gap, slope] of [[38, sl[0]], [24, sl[1]], [12, sl[2]], [0, 9]]) {
    // and no nearer the enemy than meant, less 40 m (bodies pushed aside must not end up in his lap)
    const minD = gap ? Math.hypot(want.x - toward.x, want.z - toward.z) - 40 : 0;
    const good = (x: number, z: number) => inReach(x, z) && Math.hypot(x - toward.x, z - toward.z) >= minD && t.slopeAt(x, z) <= slope && placed.every(p => Math.hypot(p.x - x, p.z - z) >= gap);
    if (good(want.x, want.z)) return { ...want };
    for (let r = 6; r < 300; r += 6) {
      const steps = Math.max(12, Math.round(r * Math.PI * 2 / 8));
      for (let k = 0; k < steps; k++) {
        const a = k / steps * Math.PI * 2, x = want.x + Math.cos(a) * r, z = want.z + Math.sin(a) * r;
        if (good(x, z)) return { x, z };
      }
    }
  }
  return null;
}

/** a body's row: infantry in front, horse behind them, then guns, the HQ and the trains */
function rowOf(type: string) {
  const d = UNIT_TYPES[type];
  return d.baggage ? 3 : d.category === 'infantry' ? 0 : d.category === 'cavalry' ? 1 : 2;
}

/**
 * Place a side round a point, facing a point: rows across the line between them (infantry 75 m apart in front,
 * horse 70 m behind, guns and HQ 140 m, trains 200 m), each body nudged onto ground it can use. Returns the
 * positions and a deployment zone round them.
 */
export function placeAround(m: MapResult, at: { x: number; z: number }, toward: { x: number; z: number }, types: string[], taken: { x: number; z: number }[] = []) {
  const t = m.terrain;
  const facing = Math.atan2(toward.x - at.x, toward.z - at.z);
  const fx = Math.sin(facing), fz = Math.cos(facing), rx = Math.cos(facing), rz = -Math.sin(facing);
  const rows: number[][] = [[], [], [], []];
  types.forEach((ty, i) => rows[rowOf(ty)].push(i));
  const pos: { x: number; z: number }[] = new Array(types.length);
  // the ground each kind can reach from the meeting point without climbing a cliff (owner, 2026-12-19: in the
  // Kotal's defile the rows across the line were pushed up onto the cliffs, bodies on top of one another)
  const reach: Record<string, Uint8Array | null> = {};
  // (if the meeting point is on a ledge cut off from the field, start from the nearest open ground instead)
  const reachOf = (mob: string) => {
    if (reach[mob] !== undefined) return reach[mob];
    let best: Uint8Array | null = null, bestN = 0;
    search: for (let r = 0; r <= 300; r += 20) for (let k = 0; k < (r ? 12 : 1); k++) {
      const a = k / 12 * Math.PI * 2, p = standable(m, at.x + Math.cos(a) * r, at.z + Math.sin(a) * r, mob);
      const g = reachable(m, p, mob), n = g ? (g as Uint8Array & { count: number }).count : 0;
      if (n > bestN) { best = g; bestN = n; }
      if (bestN >= 6000) break search;
    }
    return (reach[mob] = best);
  };
  let back = 0;
  for (let r = 0; r < 4; r++) {
    const idx = rows[r];
    if (!idx.length) continue;
    // long rows fold into a second line behind
    const per = r === 0 ? 6 : 4, gap = r === 0 ? 75 : 60;
    for (let k = 0; k < idx.length; k++) {
      const line = Math.floor(k / per), n = Math.min(per, idx.length - line * per), j = k % per;
      const lat = (j - (n - 1) / 2) * gap, dep = back + line * 55;
      const ty = types[idx[k]];
      const mob = UNIT_TYPES[ty].mobility;
      const want = { x: Math.max(t.minX + 40, Math.min(t.minX + t.width - 40, at.x + rx * lat - fx * dep)), z: Math.max(t.minZ + 40, Math.min(t.minZ + t.depth - 40, at.z + rz * lat - fz * dep)) };
      const p = spotNear(m, reachOf(mob), want, [...taken, ...pos.filter(Boolean)], mob, toward) ?? standable(m, want.x, want.z, mob);
      pos[idx[k]] = p;
    }
    back += (r === 0 ? 70 : 65) + Math.floor((idx.length - 1) / per) * 55;
  }
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of pos) { x0 = Math.min(x0, p.x); z0 = Math.min(z0, p.z); x1 = Math.max(x1, p.x); z1 = Math.max(z1, p.z); }
  const zone: Zone = {
    x0: Math.max(t.minX + 20, x0 - 70), z0: Math.max(t.minZ + 20, z0 - 70),
    x1: Math.min(t.minX + t.width - 20, x1 + 70), z1: Math.min(t.minZ + t.depth - 20, z1 + 70),
  };
  return { pos, zone, facing };
}

/** one side laid out: where each body stands, what it holds, and the zones it may be shifted in */
export interface Layout { pos: { x: number; z: number }[]; hold: (string | undefined)[]; facing: number[]; zones: Zone[] }

/** an attacker drawn up in close order at the front of its zone, not strung out from one side of the map to the other */
export function layoutAttack(m: MapResult, zone: Zone, facingNorth: boolean, types: string[]): Layout {
  const at = { x: (zone.x0 + zone.x1) / 2, z: facingNorth ? zone.z0 + 50 : zone.z1 - 50 };
  const L = placeAround(m, at, { x: at.x, z: at.z + (facingNorth ? -400 : 400) }, types);
  const cl = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
  for (const p of L.pos) if (p.x < zone.x0 || p.x > zone.x1 || p.z < zone.z0 || p.z > zone.z1) {
    const q = standable(m, cl(p.x, zone.x0 + 20, zone.x1 - 20), cl(p.z, zone.z0 + 20, zone.z1 - 20), 'foot'); p.x = q.x; p.z = q.z;
  }
  return { pos: L.pos, hold: types.map(() => undefined), facing: types.map(() => L.facing), zones: [zone] };
}

/**
 * A defender holds what he has to hold (owner, 2026-12-22: with the roles reversed the British were strung across the
 * mountains of the Khyber in one line): a body on each objective, the guns shared among them, and the rest with the
 * horse and the staff in reserve on open ground between and a little behind. His zones are drawn round these bodies.
 */
export function layoutDefence(m: MapResult, objectives: ObjectiveDef[], enemy: { x: number; z: number }, types: string[]): Layout {
  const n = types.length, pos: { x: number; z: number }[] = new Array(n), hold: (string | undefined)[] = new Array(n).fill(undefined), facing: number[] = new Array(n).fill(0);
  const zones: Zone[] = [], taken: { x: number; z: number }[] = [];
  const cat = (i: number) => UNIT_TYPES[types[i]].category;
  const all = types.map((_, i) => i), inf = all.filter(i => cat(i) === 'infantry'), guns = all.filter(i => cat(i) === 'artillery');
  const each = Math.max(1, Math.round(inf.length * (objectives.length > 1 ? 0.6 : 0.5) / objectives.length));
  // steady troops hold the posts, the tribes move about them
  inf.sort((a, b) => Number(UNIT_TYPES[types[a]].discipline === 'irregular') - Number(UNIT_TYPES[types[b]].discipline === 'irregular'));
  const groups = objectives.map((o, k) => ({ o: o as ObjectiveDef | null, ids: [] as number[], at: { x: o.x, z: o.z }, k }));
  for (let r = 0; r < each; r++) for (const g of groups) { const i = inf.shift(); if (i !== undefined) g.ids.push(i); }
  // guns with the garrisons where they can get up to them; the reserve takes one section in three
  guns.forEach((i, q) => { const g = groups[q % (groups.length + 1)]; if (g) g.ids.push(i); });
  const used = new Set(groups.flatMap(g => g.ids)), rest = all.filter(i => !used.has(i));
  const mx = objectives.reduce((a, o) => a + o.x, 0) / objectives.length, mz = objectives.reduce((a, o) => a + o.z, 0) / objectives.length;
  const d = Math.hypot(enemy.x - mx, enemy.z - mz) || 1, back = objectives.length > 1 ? 40 : 110;
  groups.push({ o: null, ids: rest, at: { x: mx - (enemy.x - mx) / d * back, z: mz - (enemy.z - mz) / d * back }, k: -1 });
  for (const g of groups) {
    if (!g.ids.length) continue;
    const L = placeAround(m, g.at, enemy, g.ids.map(i => types[i]), taken);
    g.ids.forEach((i, q) => { pos[i] = L.pos[q]; facing[i] = L.facing; taken.push(L.pos[q]); if (g.o && cat(i) === 'infantry') hold[i] = g.o.id; });
    zones.push(L.zone);
  }
  return { pos, hold, facing, zones };
}
