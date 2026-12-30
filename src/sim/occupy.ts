// Occupying villages, walls and sangars: a halted unit ordered to occupy spreads its men to the
// best-covered positions near where it stands (walls, house corners, orchard walls, rocks), on the side
// of each wall that faces the enemy (2026-11-18: before, men took any cover and half a company could end
// up behind a wall with its back to the enemy).
import type { World } from './world';
import type { Unit } from './unit';
import { angleDiff } from '../core/math';

export const OCCUPY_RADIUS = 45;
/** the threat must swing this far (rad) round, for this long (s), before the men change walls */
const RESORT_ANGLE = Math.PI / 3, RESORT_DELAY = 10;

/**
 * Direction (yaw) the unit expects to be attacked from: the enemies it knows of within 800 m, nearer ones
 * counting more; with none in sight, the way the unit faces (a drag order sets that).
 */
export function threatYaw(w: World, u: Unit, x = u.ax, z = u.az): number {
  let sx = 0, sz = 0;
  for (const e of w.enemiesOf(u)) {
    if (!e.spotted[u.side] || e.isRouting) continue;
    const dx = e.cx - x, dz = e.cz - z, d = Math.hypot(dx, dz);
    if (d > 800 || d < 1) continue;
    const k = e.alive / (d + 60) / d;
    sx += dx * k; sz += dz * k;
  }
  if (Math.hypot(sx, sz) < 1e-6) return u.order.type === 'idle' ? u.order.facing ?? u.facing : u.facing;
  return Math.atan2(sx, sz);
}

/** good covered standing positions near (x,z) against fire from direction `yaw`, best first */
export function coverSpots(w: World, x: number, z: number, max: number, yaw: number): { x: number; z: number; c: number }[] {
  const t = w.terrain, out: { x: number; z: number; c: number; s: number; r: number }[] = [];
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  for (let dz = -OCCUPY_RADIUS; dz <= OCCUPY_RADIUS; dz += 1.5)
    for (let dx = -OCCUPY_RADIUS; dx <= OCCUPY_RADIUS; dx += 1.5) {
      const d = Math.hypot(dx, dz);
      if (d > OCCUPY_RADIUS) continue;
      const px = x + dx, pz = z + dz;
      if (!t.passable(px, pz, 'foot')) continue;
      if (t.coverAt(px, pz) < 0.4) continue; // nothing here at all: skip the costlier test
      if (t.insideBox(px, pz, 0.25)) continue; // not standing in the thickness of a wall
      // cover toward the threat, or a little either side of it (fire comes from more than one point)
      const c = Math.min(t.coverFrom(px, pz, fx, fz),
        Math.max(t.coverFrom(px, pz, Math.sin(yaw + 0.5), Math.cos(yaw + 0.5)), t.coverFrom(px, pz, Math.sin(yaw - 0.5), Math.cos(yaw - 0.5))));
      if (c < 0.4) continue;
      // the walls facing the enemy are manned first, then open ground in a yard or orchard (its cover counts from every
      // side); shelter behind the buildings, and the foot of a wall with the enemy beyond the yard behind it, come last
      // (2026-12-22: most of a garrison stood in the yard or at the far walls while the near ones were half empty)
      const fwd = dx * fx + dz * fz;
      const front = t.shieldFrom(px, pz, fx, fz) > 0.3;
      const post = front ? (fwd > -8 ? 2 : -2.5) : t.shieldFrom(px, pz, -fx, -fz) > 0.3 ? -3 : 0;
      out.push({ x: px, z: pz, c, s: c * 10 + post - d * 0.06 + fwd * 0.02, r: front ? 1.4 : 1.6 });
    }
  out.sort((a, b) => b.s - a.s);
  // greedy pick with a minimum spacing between men (closer at the walls facing the enemy, so that more of them man those)
  const pick: { x: number; z: number; c: number }[] = [];
  for (const p of out) {
    if (pick.length >= max) break;
    if (pick.some(q => (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < p.r * p.r)) continue;
    pick.push(p);
  }
  return pick;
}

/**
 * Men for whom there is no place at the wall stand in ranks behind those who have one, on the sheltered side (owner,
 * 2026-12-23: ten or so stood in a line astride the wall, being left in the company's ordinary line across it).
 * `at` are the manned places; returns up to n more.
 */
export function supportSpots(w: World, at: { x: number; z: number }[], n: number, yaw: number): { x: number; z: number }[] {
  const t = w.terrain, fx = Math.sin(yaw), fz = Math.cos(yaw), out: { x: number; z: number }[] = [];
  const free = (x: number, z: number) => t.passable(x, z, 'foot') && !t.insideBox(x, z, 0.35);
  const clear = (x: number, z: number, r: number) => !at.some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < r * r) && !out.some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < r * r);
  for (let rank = 1; rank <= 14 && out.length < n; rank++) for (const p of at) {
    if (out.length >= n) break;
    const d = rank * 1.3, x = p.x - fx * d, z = p.z - fz * d;
    if (!free(x, z) || !clear(x, z, 1.05)) continue;
    // not through another wall behind him
    let ok = true; for (let k = 0.65; k < d && ok; k += 0.65) ok = !t.insideBox(p.x - fx * k, p.z - fz * k, 0.1);
    if (ok) out.push({ x, z });
  }
  return out;
}

export function canOccupy(u: Unit) { return !u.art && (u.def.category === 'infantry') ; }

function menOf(u: Unit) { return u.soldiers.filter(s => s.alive && s.officer < 0 && s.kind !== 'gun').length; }

/** how much cover there is to occupy around a point (0..1), for the interface and the AI */
export function occupyValue(w: World, x: number, z: number, men: number, yaw: number): number {
  const spots = coverSpots(w, x, z, men, yaw);
  return spots.length / Math.max(1, men);
}

/** share of a unit's men who would find a place at a wall or breastwork they can fire over, if it manned those near (x, z) */
export function wallValue(w: World, x: number, z: number, men: number, yaw: number): number {
  return coverSpots(w, x, z, men, yaw).filter(p => overWall(w, p, yaw)).length / Math.max(1, men);
}
/** he fires over a wall there, not from a house, rocks or an orchard */
function overWall(w: World, p: { x: number; z: number }, yaw: number) {
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  return [0.8, 1.6, 2.4, 3.2].some(d => { const b = w.terrain.insideBox(p.x + fx * d, p.z + fz * d, 0.2); return !!b && (b.kind === 'sangar' || b.kind === 'wall' || b.kind === 'emplacement'); });
}

/** where a unit's men would go if it occupied the position it is at (for the order-bar preview), cached 1 s */
export function occupyPreview(w: World, u: Unit): { x: number; z: number }[] {
  if (u.occupying) return u.ai.occ;
  const c = u.ai.occPrev as { t: number; x: number; z: number; spots: { x: number; z: number }[] } | undefined;
  if (c && w.time - c.t < 1 && Math.hypot(c.x - u.ax, c.z - u.az) < 2) return c.spots;
  const men = menOf(u);
  let spots = coverSpots(w, u.ax, u.az, men, threatYaw(w, u));
  if (spots.length < Math.min(12, men * 0.3)) spots = [];
  u.ai.occPrev = { t: w.time, x: u.ax, z: u.az, spots };
  return spots;
}

/** called every half second */
export function updateOccupation(w: World) {
  for (const u of w.units) {
    if (u.removed || !u.occupy || !canOccupy(u)) { if (u.ai.occ) { u.ai.occ = undefined; u.ai.slotsDirty = true; } continue; }
    if (u.order.type !== 'idle' || u.isRouting) { if (u.ai.occ) { u.ai.occ = undefined; } continue; }
    const at = u.ai.occAt as { x: number; z: number; n: number; v: number; yaw: number } | undefined;
    const yaw = threatYaw(w, u);
    // the men look out toward the enemy, whichever way the company was facing when it halted
    if (u.ai.occYaw === undefined || Math.abs(angleDiff(u.ai.occYaw, yaw)) > 0.2) u.ai.occYaw = yaw;
    if (u.ai.occ && at && Math.hypot(at.x - u.ax, at.z - u.az) < 3 && at.n === u.alive && at.v === w.terrain.version) {
      // the enemy has come round: after a few seconds the men move to the walls that face him
      if (Math.abs(angleDiff(at.yaw, yaw)) < RESORT_ANGLE) { u.ai.occShiftT = undefined; continue; }
      u.ai.occShiftT ??= w.time;
      if (w.time - u.ai.occShiftT < RESORT_DELAY) continue;
      u.ai.occShiftT = undefined;
      if (u.side === w.playerSide) w.message(`${u.short} man the walls facing the enemy`, u.side);
    }
    const men = menOf(u);
    const spots = coverSpots(w, u.ax, u.az, men, yaw);
    // too little cover here: stay in ordinary formation (the order remains, and applies where there is cover)
    u.ai.occ = spots.length >= Math.min(12, men * 0.3) ? spots : undefined;
    if (u.ai.occ) {
      // the men left over, then the officers, behind those at the wall
      const officers = u.soldiers.filter(s => s.alive && s.officer >= 0).length, more = supportSpots(w, spots, men - spots.length + officers, yaw);
      u.ai.occOff = more.splice(Math.max(0, men - spots.length), officers);
      u.ai.occ = [...spots, ...more];
      // most of the places are at a wall one fires over, not at houses, rocks or in an orchard
      u.ai.occWall = spots.filter(p => overWall(w, p, yaw)).length > spots.length * 0.5;
    }
    u.ai.occAt = { x: u.ax, z: u.az, n: u.alive, v: w.terrain.version, yaw };
    if (u.ai.occ && u.side === w.playerSide && !at) w.message(`${u.short} occupies the ${w.terrain.groundAt(u.ax, u.az) === 5 ? 'village' : 'position'}`, u.side);
  }
}
