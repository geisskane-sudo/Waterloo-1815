// Formation movement: anchor path-following, facing/wheeling, and per-soldier steering to slots.
import type { World } from './world';
import { avgCoverFrom } from './combat';
import type { PlannedTask, Unit, Soldier } from './unit';
import { giveTask } from './purpose';
import { angleDiff, clamp, strideOf, yawTo } from '../core/math';
import { isLineLike, frontage, defaultFiles, spacing } from './formation';
import type { FormationType } from '../data/units';
import { Ground, type Box } from '../terrain/terrain';

/** files a formation can still be called a line with: fewer, and it is a column */
const LEAST = (u: Unit, f: FormationType) => f === 'line' ? (u.def.category === 'cavalry' ? 8 : 16) : 5;
/**
 * Drilled troops fit themselves to the ground (owner, 2026-12-26: horse went into column for a whole march because of
 * one tight spot on it). Twice a second they measure the way just ahead: a line too wide for it closes up to
 * as many files as will pass, and opens out again beyond; only where not even a narrow line fits (a bridge, a gateway)
 * does it form column, when it gets there. Irregular bodies just squeeze through in their loose order.
 */
export function fitNarrows(w: World, u: Unit) {
  if (u.art || u.isRouting || u.def.discipline === 'irregular' || u.def.category === 'hq' || u.charging || u.inMelee || u.pendingFormation || u.occupying) return;
  const a = u.ai, cat = u.def.category, marching = (u.order.type === 'move' || u.order.type === 'attack') && u.path.length > 0;
  if (!marching && !(a.fullFiles && u.order.type === 'idle') && !(u.formation === 'column' && u.order.type === 'attack' && u.speedNow < 0.3)) return;
  const inColumn = u.formation === 'column'; if (inColumn && !a.restoreForm) return;
  const f: FormationType = inColumn ? a.restoreForm : u.formation, lineLike = f === 'line' || f === 'extended' || f === 'skirmish';
  const full: number = inColumn ? a.restoreFiles || defaultFiles(f, u.alive, cat) : a.fullFiles ?? (u.files || defaultFiles(f, u.alive, cat));
  const front = lineLike ? frontage(f, Math.min(full, u.alive), cat) : Math.max(8, u.radius * 1.2);
  if (front < 14) return;
  // the narrowest place in the next stretch of the route
  let gap = 999;
  const look = (x: number, z: number, dx: number, dz: number) => { gap = Math.min(gap, w.pf.passageWidth(x, z, dx, dz, u.def.mobility, Math.max(60, front * 1.3))); };
  if (!marching) look(u.ax, u.az, Math.sin(u.facing), Math.cos(u.facing));
  else {
    let px = u.ax, pz = u.az, left = cat === 'cavalry' ? 80 : 50;
    for (let i = u.pathIdx; i < u.path.length && left > 0; i++) {
      const dx = u.path[i].x - px, dz = u.path[i].z - pz, L = Math.hypot(dx, dz);
      if (L > 1) for (let d = 0; d < Math.min(L, left); d += 7) look(px + dx * d / L, pz + dz * d / L, dx / L, dz / L);
      px = u.path[i].x; pz = u.path[i].z; left -= L;
    }
  }
  const sx = lineLike ? spacing(f, cat).sx : 1, want = gap >= front * 0.95 ? full : Math.min(full, Math.floor(gap * 0.88 / sx)), least = Math.min(full, lineLike ? LEAST(u, f) : 12);
  // the tail must be through as well before it opens out
  if (want < full) a.tightT = w.time;
  const clear = w.time - (a.tightT ?? -99) > 3 + u.radius / Math.max(1, u.speedNow);
  if (inColumn) {
    if (want < Math.min(full, least * 1.4) || a.pinchT > w.time) a.pinchT = w.time;
    // (halted to fire: into line there and then, if there is room)
    if ((marching || want < least) && w.time - (a.pinchT ?? -99) < 4 + u.radius / Math.max(1, u.speedNow)) return;
    a.restoreFiles = want; a.fullFiles = want < full ? full : undefined; restoreAfterNarrows(u); return;
  }
  if (!lineLike) { if (marching && u.order.type === 'move' && gap < Math.min(front * 0.85, 24) && u.def.formations.includes('column')) toColumn(u, u.files); return; }
  const cur = Math.min(u.files || full, u.alive);
  if (marching && want < least) {
    if (u.order.type === 'move' && u.def.formations.includes('column')) { toColumn(u, full); return; }
    if (cur > least) setFiles(u, least, full);
  } else if (want < cur * 0.94) setFiles(u, want, full);
  else if (a.fullFiles && (want === full ? clear : want > cur * 1.25)) setFiles(u, want, full);
}
function toColumn(u: Unit, full: number) { u.ai.restoreForm = u.formation; u.ai.restoreFiles = full; u.ai.fullFiles = undefined; u.ai.pinchT = 1e9; u.setFormation('column'); }
/** close up or open out on the march: the outer files double in behind the rest, or come up again */
function setFiles(u: Unit, n: number, full: number) { u.files = n; u.ai.fullFiles = n < full ? full : undefined; u.recomputeSlots(); u.cohesion = Math.max(10, u.cohesion - 3); }

export function restoreAfterNarrows(u: Unit) { u.endMarchColumn(); }

/**
 * Broken ground across the unit's frontage, checked once a second: samples along the front of its
 * formation where it stands and a little ahead. Sets `ai.rough` (share of samples that are impassable
 * or very slow), `ai.paceTf` (the slow end of the going, which paces the whole body) and closes the
 * formation up (`ai.compact`) on such ground; it opens out again once clear, or halted on ground that is not too broken.
 */
function roughGround(w: World, u: Unit, moving: boolean) {
  const t = w.terrain, def = u.def;
  const eligible = !u.art && !u.isRouting && !u.occupying && !u.charging && !u.inMelee && def.category !== 'hq'
    && (u.formation === 'line' || u.formation === 'extended' || u.formation === 'skirmish' || u.formation === 'column' || u.formation === 'mass');
  u.ai.compactN = (u.ai.compactN ?? 99) + 1; u.ai.fileN = (u.ai.fileN ?? 99) + 1;
  if (!eligible) { u.ai.rough = 0; u.ai.paceTf = undefined; setCompact(u, false, true); setFile(u, false, true); return; }
  const fx = Math.sin(u.facing), fz = Math.cos(u.facing), rx = Math.cos(u.facing), rz = -Math.sin(u.facing);
  const half = Math.max(6, u.formation === 'column' || u.formation === 'mass' ? u.radius * 0.7 : frontage(u.formation, u.files || defaultFiles(u.formation, u.alive, def.category), def.category) / 2);
  const tfs: number[] = [], steepF: number[] = [];
  let bad = 0, n = 0;
  for (const ahead of [0, 14]) for (let k = -4; k <= 4; k++) {
    const x = u.ax + fx * ahead + rx * half * k / 4, z = u.az + fz * ahead + rz * half * k / 4;
    // only hillside counts: rivers, buildings and the map edge are handled by routing and march columns
    if (!t.inBounds(x, z, 2) || t.isSolid(x, z) || t.groundAt(x, z) === Ground.Water) continue;
    n++;
    const steep = t.slopeAt(x, z) > 0.15;
    if (!w.pf.isPassable(x, z, def.mobility)) { if (steep) bad++; continue; }
    const f = t.speedFactor(x, z, fx, fz, def.mobility, def.terrainFamiliarity);
    tfs.push(f); if (f < 0.55 && steep) steepF.push(f);
  }
  // broken ground is uneven ground: a slow patch counts only if it is well below the going over the rest
  // of the front. A steady climb up an open grass slope slows the whole body alike and strings nobody out;
  // before 2026-12-19 it counted, and companies on the Khyber slopes kept closing up, filing and opening
  // out again every few seconds (owner: 'silly with all the reforming and wheeling')
  tfs.sort((a, b) => a - b);
  const med = tfs.length ? tfs[Math.floor(tfs.length / 2)] : 1;
  for (const f of steepF) if (f < med * 0.75) bad++;
  const rough = n ? bad / n : 0;
  u.ai.rough = rough;
  u.ai.paceTf = rough > 0.2 && tfs.length ? Math.max(0.3, tfs[Math.floor(tfs.length * 0.25)]) : undefined;
  u.ai.stillT = moving ? 0 : (u.ai.stillT ?? 0) + 1;
  const lineLike = u.formation === 'line' || u.formation === 'extended' || u.formation === 'skirmish';
  // halted, it opens out again to fire, unless it stands on ground so broken that the open line would be
  // strung out over the rocks
  if (!lineLike || (u.ai.stillT >= 2 && rough < 0.35)) setCompact(u, false);
  else if (rough >= 0.3 && moving && Math.hypot(u.order.x - u.ax, u.order.z - u.az) > 50) setCompact(u, true);
  else if (rough < 0.12) setCompact(u, false);
  // on the steepest going the body files along its track two to four abreast (a mountain path); it forms
  // again once over it, or halted where the ground allows
  // only on a real march: not for the last 50 m, nor while a fighting body edges after a target within 250 m
  const left = Math.hypot(u.order.x - u.ax, u.order.z - u.az);
  const marching = moving && left > (u.order.type === 'attack' ? 250 : 50);
  if (!moving && u.ai.stillT >= 2 && rough < 0.45) setFile(u, false);
  else if (u.ai.file && moving && left < 40) setFile(u, false, true);
  else if (marching && rough >= 0.5) setFile(u, true);
  else if (rough < 0.3) setFile(u, false);
}
function setFile(u: Unit, on: boolean, force = false) {
  if (!!u.ai.file === on) return;
  if (!force && (u.ai.fileN ?? 99) < 15) return;
  u.ai.file = on; u.ai.slotsDirty = true; u.ai.fileN = 0;
}
function setCompact(u: Unit, on: boolean, force = false) {
  if (!!u.ai.compact === on) return;
  // no flickering in and out on patchy ground: a change holds for at least 15 checks (seconds)
  if (!force && (u.ai.compactN ?? 99) < 15) return;
  u.ai.compact = on; u.ai.slotsDirty = true; u.ai.compactN = 0;
}

const tmp = { x: 0, z: 0 };

/**
 * A man who fires stands to do it (owner, 2026-12-22: Afghans slid along while shooting). He keeps still for the shot;
 * in a body halted to fire he does not shift for a place a pace or two off. In a loose body on the move only the man
 * who is to fire stops (combat.ts), and runs to catch up; the rest carry on (owner, 2026-12-23).
 */
function stands(w: World, u: Unit, s: Soldier, d: number, speed: number): boolean {
  if (s.aimT > 0 || w.time - (s.haltT ?? -9) < 0.7) return true;
  if (speed > 0) return false;
  // (loose bodies do not dress their ranks under fire: a man stays where he is unless well out of his place)
  const slack = u.formation === 'skirmish' || u.formation === 'mass' ? 3 : u.formation === 'extended' ? 1.6 : 1;
  return s.speed === 0 && d < slack && u.shotsFired > 0 && w.time - u.firedT < 20;
}

/** men already making for each enemy, counted afresh every step (called once, before the units move) */
export function countFoes(w: World) {
  for (const e of w.hash.entries) e.s.beset = 0;
  for (const e of w.hash.entries) if (e.s.foe) { if (e.s.alive && e.s.foe.alive && !e.u.removed) e.s.foe.beset!++; else e.s.foe = undefined; }
}

/**
 * The enemy a man makes for in close combat. Each picks the nearest, but passes over one whom two comrades already
 * have in hand for another a little further off, and keeps to him about a second. Before 2026-12-22 all made for the
 * nearest man, and stood on the same spot to do it (owner: 78 horsemen merged into about three).
 */
function pickFoe(w: World, u: Unit, s: Soldier, r: number): Soldier | null {
  const cur = s.foe;
  if (cur && cur.alive && w.time < (s.foeT ?? 0) && Math.hypot(cur.x - s.x, cur.z - s.z) < r) return cur;
  if (cur) { cur.beset = Math.max(0, (cur.beset ?? 0) - 1); s.foe = undefined; }
  let best: Soldier | null = null, bd = Infinity;
  w.hash.query(s.x, s.z, r, (e, d2) => {
    if (e.u.side === u.side || !e.s.alive) return;
    const d = Math.sqrt(d2) + Math.max(0, (e.s.beset ?? 0) - 1) * 4;
    if (d < bd && !w.terrain.highWallBetween(s.x, s.z, e.s.x, e.s.z)) { bd = d; best = e.s; }
  });
  if (best) { s.foe = best; s.foeT = w.time + 0.7 + 0.6 * s.v; (best as Soldier).beset = ((best as Soldier).beset ?? 0) + 1; }
  return best;
}

/** half the ground a man takes up in a fight: across, and front to back (a horse is about 2.4 m long) */
const ROOM = { rider: [0.55, 1.2], man: [0.35, 0.35] };
/** how far to push a man in a fight clear of those standing on his ground, friend or foe, this step */
function elbowRoom(w: World, s: Soldier, rider: boolean, dt: number): { x: number; z: number } | null {
  const [a, b] = rider ? ROOM.rider : ROOM.man, sn = Math.sin(s.yaw), cs = Math.cos(s.yaw);
  let px = 0, pz = 0;
  w.hash.query(s.x, s.z, rider ? 2.4 : 1.6, e => {
    const o = e.s; if (o === s || !o.alive) return;
    const [oa, ob] = o.kind === 'rider' ? ROOM.rider : ROOM.man;
    // seen in his own frame: across (positive to one side) and fore and aft
    const dx = s.x - o.x, dz = s.z - o.z;
    let side = dx * cs - dz * sn, fore = dx * sn + dz * cs;
    if (Math.abs(side) + Math.abs(fore) < 0.02) { side = (s.v - o.v) || 0.01; fore = 0.01; }
    const A = a + oa, B = b + ob, k = Math.hypot(side / A, fore / B);
    if (k >= 1) return;
    // out along the line between them, by half the overlap (the other man gives the other half)
    const f = Math.min(4, 1 / Math.max(0.05, k) - 1) * 0.5, L = Math.hypot(side, fore), m = Math.min(f * L, 0.6) + 0.02;
    side *= m / L; fore *= m / L;
    px += side * cs + fore * sn; pz += -side * sn + fore * cs;
  });
  const L = Math.hypot(px, pz); if (L < 0.03) return null;
  const step = Math.min(L, (rider ? 3 : 1.8) * dt); // he edges clear at a walk
  return { x: px / L * step, z: pz / L * step };
}

/**
 * Where a man should head for when he cannot walk straight to his place in the formation (a river, a
 * building, a cliff in the way): along the route his unit actually took, so the whole body funnels
 * through the same ford, bridge or gateway. A place that lies in water or on impassable ground is moved
 * back to the last good ground between the unit's anchor and it. Returns null to walk straight there.
 */
function routeVia(w: World, u: Unit, s: Soldier, tx: number, tz: number): NonNullable<Soldier['via']> | null {
  const pf = w.pf, m = u.def.mobility, tr = w.terrain;
  let clamped = false, over = !!tr.highWallBetween(s.x, s.z, tx, tz);
  // a man posted at a wall or house goes to his own place, by the gate or over the wall
  if (u.occupying) return !over && (Math.hypot(tx - s.x, tz - s.z) < 7 || pf.clearLine(s.x, s.z, tx, tz, m)) ? null : ownRoute(w, u, s, tx, tz);
  // a place the wrong side of a high wall from the body: he stops short of the wall
  if (pf.isPassable(tx, tz, m) && (over || Math.hypot(tx - s.x, tz - s.z) >= 4) && tr.highWallBetween(u.ax, u.az, tx, tz)) {
    const dx = tx - u.ax, dz = tz - u.az, L = Math.hypot(dx, dz);
    let lx = u.ax, lz = u.az;
    for (let d = 1; d < L; d++) { const x = u.ax + dx * d / L, z = u.az + dz * d / L; if (tr.wallHit(lx, lz, x, z) || tr.highWallBetween(lx, lz, x, z)) break; lx = x; lz = z; }
    tx = lx; tz = lz; clamped = true; over = !!tr.highWallBetween(s.x, s.z, tx, tz);
  }
  if (!pf.isPassable(tx, tz, m)) {
    const dx = tx - u.ax, dz = tz - u.az, L = Math.hypot(dx, dz);
    let lx = u.ax, lz = u.az;
    for (let d = 2; d < L; d += 2) { const x = u.ax + dx * d / L, z = u.az + dz * d / L; if (!pf.isPassable(x, z, m)) break; lx = x; lz = z; }
    tx = lx; tz = lz; clamped = true;
  }
  // (or on a spot no route crosses, pinned there: a deep band can be set down with a man or two in a pocket among rocks)
  if (pf.isPassable(s.x, s.z, m)) s.astray = false; else if ((s.stuckT ?? 0) > 6) s.astray = true;
  if (!w.terrain.passable(s.x, s.z, m) || s.astray) {
    // off good ground (a stream bed, a bank): back onto the nearest ground that is good on both the fine terrain and the route grid
    // (of the places equally near, the one furthest on his way: before 2026-12-22 riders who had cut a corner of a
    // mountain road were sent back round it for ever)
    const on = s.trailN === undefined ? undefined : (u.ai.trail as { x: number; z: number; n: number }[] | undefined)?.find(q => q.n > s.trailN!);
    const gx = on?.x ?? tx, gz = on?.z ?? tz;
    for (let r = 2; r <= 40; r += 2) {
      let best: { x: number; z: number } | null = null, bd = Infinity;
      for (let k = 0; k < 16; k++) {
        const x = s.x + Math.cos(k * Math.PI / 8) * r, z = s.z + Math.sin(k * Math.PI / 8) * r, d = Math.hypot(x - gx, z - gz);
        if (d < bd && w.terrain.passable(x, z, m) && pf.isPassable(x, z, m) && !tr.highWallBetween(s.x, s.z, x, z)) { best = { x, z }; bd = d; }
      }
      if (best) return best;
    }
    return null;
  }
  // horses and guns also go round walls and flooded plots (very slow going for them) by the unit's own track,
  // so a squadron funnels through the gateways instead of each rider scrambling over the wall in front of him
  const line = m === 'mounted' || m === 'guns' ? (ax: number, az: number, bx: number, bz: number) => pf.easyLine(ax, az, bx, bz, m) : (ax: number, az: number, bx: number, bz: number) => pf.clearLine(ax, az, bx, bz, m);
  if ((!over && Math.hypot(tx - s.x, tz - s.z) < 4) || line(s.x, s.z, tx, tz)) { s.route = undefined; s.trailN = undefined; return clamped ? { x: tx, z: tz } : null; }
  if (line(s.x, s.z, u.ax, u.az)) { s.route = undefined; s.trailN = undefined; return { x: u.ax, z: u.az }; }
  const trail = u.ai.trail as { x: number; z: number; n: number; over?: boolean }[] | undefined;
  if (trail && trail.length) {
    const done = s.trailN ?? -1;
    // points of the track he has reached are behind him
    for (const q of trail) if (q.n > done && Math.hypot(q.x - s.x, q.z - s.z) < 3) s.trailN = q.n;
    const at = s.trailN ?? -1;
    // the newest point further along that he can walk straight to; once on the track, else simply the next one
    let first = trail.length; while (first > 0 && trail[first - 1].n > at) first--;
    const span = trail.length - first, stride = Math.max(1, Math.ceil(span / 10));
    for (let i = trail.length - 1; i >= first; i -= stride) if (line(s.x, s.z, trail[i].x, trail[i].z)) return trail[i];
    if (s.trailN !== undefined) { const next = trail.find(q => q.n > at); if (next && ((next.over && m !== 'mounted' && m !== 'guns') || !tr.highWallBetween(s.x, s.z, next.x, next.z)) && (Math.hypot(next.x - s.x, next.z - s.z) < 5 || line(s.x, s.z, next.x, next.z))) return next; }
  }
  // cut off from his unit altogether: a route of his own back to it
  return ownRoute(w, u, s, u.ax, u.az) ?? (clamped ? { x: tx, z: tz } : null);
}
function ownRoute(w: World, u: Unit, s: Soldier, tx: number, tz: number): NonNullable<Soldier['via']> | null {
  if (s.route) {
    let i = s.routeI ?? 0;
    while (i < s.route.length - 1 && Math.hypot(s.route[i].x - s.x, s.route[i].z - s.z) < 3) i++;
    s.routeI = i;
    // (pushed to the wrong side of a wall that his route does not go over: he plans again)
    if (i < s.route.length && !s.route[i].over && w.terrain.highWallBetween(s.x, s.z, s.route[i].x, s.route[i].z)) s.route = undefined;
    else
    // (at its end, while his unit has gone on: he plans again)
    if (i < s.route.length - 1 || (i < s.route.length && Math.hypot(s.route[i].x - s.x, s.route[i].z - s.z) > 1)) return s.route[i];
  }
  // (men plan only every fourth step and each at most every 2 s: whole units, broken ones above all, need the routes more)
  // (`plan`: he is asked again on the next such step; before 2026-12-27 three men in four never came round to one)
  s.plan = w.time - (s.routeT ?? -9) > 2;
  if (s.plan && w.tick % 4 === 0 && w.routeAllowed()) { s.plan = false; s.routeT = w.time; s.route = w.pf.find(s.x, s.z, tx, tz, u.def.mobility); s.routeI = 0; overs(w, s.x, s.z, s.route); if (s.route.length) return s.route[0]; }
  return null;
}

/** mark the legs of a route that go over a high wall */
function overs(w: World, x: number, z: number, r: NonNullable<Soldier['route']>) {
  for (const q of r) { if (w.terrain.highWallBetween(x, z, q.x, q.z)) q.over = true; x = q.x; z = q.z; }
}

/** how long it takes to get over a wall, a second for each metre of it: hill-men swarm up, laden soldiers give each other a back */
const climbTime = (u: Unit, h: number) => h * (u.def.mobility === 'hillfoot' ? 2.2 : 3.2);
/**
 * A man on foot come up to a high wall that his way goes over (owner, 2026-12-27): he climbs it if nobody else is
 * climbing just there, else shifts along to find room, or waits his turn. A company takes a minute or two.
 */
function climbWall(w: World, u: Unit, s: Soldier, b: Box, dt: number) {
  const c = Math.cos(b.yaw), sn = Math.sin(b.yaw), lx = (s.x - b.x) * c - (s.z - b.z) * sn, lz = (s.x - b.x) * sn + (s.z - b.z) * c, far = (lz > 0 ? -1 : 1) * (b.d / 2 + 0.5);
  const at = (x: number, z: number) => ({ x: b.x + x * c + z * sn, z: b.z - x * sn + z * c });
  let busy: Soldier | null = null;
  w.hash.query(s.x, s.z, 1.6, e => { if (e.s !== s && e.s.climb) busy = e.s; });
  const lim = Math.max(0, b.w / 2 - 1.2), x = clamp(lx, -lim, lim), to = at(x, far);
  if (!busy && !w.terrain.isSolid(to.x, to.z)) {
    s.climb = { t: 0, T: climbTime(u, b.h), x0: s.x, z0: s.z, x1: to.x, z1: to.z, h: b.h }; s.speed = 0; s.stuckT = 0;
    s.yaw = yawTo(to.x - s.x, to.z - s.z);
    if (u.side === w.playerSide && !u.isRouting && w.time - (u.ai.climbT ?? -999) > 90) w.message(`${u.short} is climbing the wall`, u.side);
    u.ai.climbT = w.time; return;
  }
  // along the wall one way for some yards, then the other
  s.queueX ??= lx; s.queueD ??= lx > lim ? -1 : lx < -lim ? 1 : s.v > 0.5 ? 1 : -1;
  const nx = lx + s.queueD * 1.1 * dt, p = at(nx, lz);
  if ((Math.abs(nx) < lim || Math.abs(nx) < Math.abs(lx)) && (nx - s.queueX) * s.queueD < 9 && !w.terrain.isSolid(p.x, p.z) && !w.terrain.wallHit(s.x, s.z, p.x, p.z)) { s.x = p.x; s.z = p.z; s.speed = 1.1; } else { s.queueD = -s.queueD; s.speed = 0; }
}
function stepClimb(s: Soldier, dt: number) {
  const c = s.climb!; c.t += dt;
  const k = clamp((c.t / c.T - 0.55) / 0.2, 0, 1); // (up the near side, over the top, down the far one)
  s.x = c.x0 + (c.x1 - c.x0) * k; s.z = c.z0 + (c.z1 - c.z0) * k; s.speed = 0; s.phase += dt * 3.5;
  if (c.t >= c.T) { s.climb = undefined; s.queueX = s.queueD = undefined; }
}

/** the general direction of the way ahead: to the point of the route about 80 m on */
function aheadYaw(u: Unit, travel: number): number {
  let left = 80, x = u.ax, z = u.az;
  for (let i = u.pathIdx; i < u.path.length && left > 0; i++) {
    const p = u.path[i], d = Math.hypot(p.x - x, p.z - z), k = d > left ? left / d : 1;
    x += (p.x - x) * k; z += (p.z - z) * k; left -= d;
  }
  return Math.hypot(x - u.ax, z - u.az) > 5 ? yawTo(x - u.ax, z - u.az) : travel;
}

/** our own guns have opened across the way ahead since the route was laid: find another, if there is one (owner, 2026-12-27) */
function keepOffGuns(w: World, u: Unit) {
  if (u.isRouting || u.charging || u.inMelee || u.art || !u.path.length || (u.order.type !== 'move' && (u.order.type !== 'attack' || wantsMelee(u))) || w.time - (u.ai.laneT ?? -99) < 12) return;
  const m = w.gunLanes(u.side); if (!m || m[w.pf.cell(u.ax, u.az)]) return;
  let px = u.ax, pz = u.az, left = 160;
  for (let i = u.pathIdx; i < u.path.length && left > 0; i++) {
    const q = u.path[i], L = Math.hypot(q.x - px, q.z - pz);
    for (let d = 0; d < Math.min(L, left); d += 4) if (m[w.pf.cell(px + (q.x - px) * d / L, pz + (q.z - pz) * d / L)] === 1) { u.ai.laneT = w.time; u.path = []; u.pathIdx = 0; u.ai.needPath = true; return; }
    px = q.x; pz = q.z; left -= L;
  }
}
/** a place just off the line of fire of our own guns, to one side of (x, z) as seen from (fx, fz) */
function offLane(w: World, u: Unit, x: number, z: number, fx: number, fz: number): { x: number; z: number } | null {
  if (!w.inGunLane(u.side, x, z)) return null;
  const L = Math.hypot(x - fx, z - fz) || 1, px = (z - fz) / L, pz = -(x - fx) / L, first = ((u.ax - x) * px + (u.az - z) * pz) >= 0 ? 1 : -1;
  for (let k = 12; k <= 120; k += 9) for (const s of [first, -first]) {
    const qx = x + px * k * s, qz = z + pz * k * s, e = u.radius * 0.8 * s;
    if (w.pf.isPassable(qx, qz, u.def.mobility) && !w.inGunLane(u.side, qx, qz) && !w.inGunLane(u.side, qx - px * e, qz - pz * e) && w.pf.clearLine(u.ax, u.az, qx, qz, u.def.mobility)) return { x: qx, z: qz };
  }
  return null;
}
/** a short lateral move that clears a masked field of fire, or null */
function sidestep(w: World, u: Unit, tg: Unit, d: number): { x: number; z: number } | null {
  const cur = u.ai.side as { x: number; z: number; until: number } | undefined;
  if (cur) {
    if (w.time > cur.until || Math.hypot(cur.x - u.ax, cur.z - u.az) < 2) { u.ai.side = undefined; u.path = []; return null; }
    return cur;
  }
  if (u.art || u.holdGround || u.formation === 'square' || u.def.discipline === 'irregular' || w.tick % 30 !== u.id % 30) return null;
  // standing in front of our own guns: aside, so that they can fire too
  const off = offLane(w, u, u.ax, u.az, tg.cx, tg.cz);
  if (off) { const st = { ...off, until: w.time + 90 }; u.ai.side = st; u.ai.sideNew = true; u.status = 'Moving clear of the guns'; return st; }
  const m = w.fireMask(u, tg);
  if (m.v < 0.3 || !m.by) return null;
  const fx = (tg.cx - u.cx) / d, fz = (tg.cz - u.cz) / d, px = fz, pz = -fx;
  const lat = (m.by.cx - u.cx) * px + (m.by.cz - u.cz) * pz;
  const sgn = lat > 0 ? -1 : 1;
  const shift = (u.radius + m.by.radius) * m.v + 4;
  for (const k of [sgn, -sgn]) {
    const p = w.pf.nearestPassable(u.ax + px * shift * k, u.az + pz * shift * k, u.def.mobility);
    if (w.pf.clearLine(u.ax, u.az, p.x, p.z, u.def.mobility)) {
      const st = { x: p.x, z: p.z, until: w.time + 12 };
      u.ai.side = st; u.ai.sideNew = true;
      if (u.side === w.playerSide) u.status = `Moving clear of ${m.by.short} to fire`;
      return st;
    }
  }
  return null;
}

export function chargeRange(u: Unit) {
  if (u.def.category === 'cavalry') return 150;
  return u.def.discipline === 'irregular' ? 100 : 60;
}

export function standoffRange(u: Unit): number {
  if (u.art) return u.art.effectiveRangeM * 0.9;
  if (!u.firearm) return 0;
  // a player's attack with drilled troops on volleys: halt and fire at long range (1879 practice: volleys
  // at 600–1,000 yards), as the long-range fire rule in combat.ts allows only volleys past 1.6× effective
  if (u.order.longRange && u.fireMode === 'volley' && u.canVolley) return Math.min(u.firearm.maxRangeM * 0.9, u.firearm.effectiveRangeM * 1.8);
  return u.firearm.effectiveRangeM * (u.firearm.id === 'jezail' ? 0.95 : 0.72);
}

function wantsMelee(u: Unit) {
  return u.order.charge || (!u.firearm && !u.art) || (u.def.category === 'cavalry' && u.fireMode === 'hold');
}

/** the nearest part of an enemy body: the men within 10 m of its nearest man, refreshed once a second */
function nearPart(w: World, u: Unit, tg: Unit): { x: number; z: number } {
  const a = u.ai;
  if (a.npTg === tg && w.time - a.npT < 1) return a.np;
  let best: { x: number; z: number } | null = null, bd = Infinity;
  for (const s of tg.soldiers) {
    if (!s.alive) continue;
    const d = (s.x - u.cx) ** 2 + (s.z - u.cz) ** 2;
    if (d < bd) { bd = d; best = s; }
  }
  let x = tg.cx, z = tg.cz;
  if (best) {
    let sx = 0, sz = 0, n = 0;
    for (const s of tg.soldiers) if (s.alive && (s.x - best.x) ** 2 + (s.z - best.z) ** 2 < 100) { sx += s.x; sz += s.z; n++; }
    x = sx / n; z = sz / n;
  }
  a.npTg = tg; a.npT = w.time; a.np = { x, z };
  return a.np;
}

export function updateMovement(w: World, u: Unit, dt: number) {
  for (const s of u.soldiers) { s.px = s.x; s.pz = s.z; s.pyaw = s.yaw; if (s.aimT > 0) s.aimT -= dt; }
  if (u.removed) return;
  u.tickTimers(dt);
  // a queued order waiting on a formation change or gun drill goes on once that is done
  if (u.queue.length && !u.planning && u.order.type === 'idle' && !u.isRouting && !u.busy() && !u.task) u.nextQueued();
  if (u.ai.taskDue) { const p = u.ai.taskDue as PlannedTask, rest = u.queue; u.ai.taskDue = undefined; giveTask(w, u, p.kind, p.x, p.z, p.unit, p.group, rest); }
  const t = w.terrain, def = u.def;
  let goalX = u.ax, goalZ = u.az, moving = false;
  let run = u.order.run;

  if (u.isRouting) {
    goalX = u.ai.routX ?? u.ax + w.rear(u.side).x * 600; goalZ = u.ai.routZ ?? u.az + w.rear(u.side).z * 600;
    moving = true; run = true;
    if ((!u.path.length || u.ai.needPath) && w.routeAllowed()) { u.path = w.pf.find(u.ax, u.az, goalX, goalZ, def.mobility); u.pathIdx = 0; u.ai.needPath = false; }
  } else if (u.order.type === 'attack') {
    const tg = u.order.target;
    if (!tg || tg.removed || tg.alive === 0) { const q = u.queue; u.orderHalt(); u.queue = q; u.nextQueued(); }
    else {
      const d = Math.hypot(tg.cx - u.cx, tg.cz - u.cz);
      const melee = wantsMelee(u);
      if (melee) {
        // close with the nearest part of the enemy body, not its centre (owner, 2026-12-08: charges always went for
        // the middle, so horsemen rode round or across a column's length, or into the nullah it was crossing)
        const aim = nearPart(w, u, tg);
        const da = Math.hypot(aim.x - u.cx, aim.z - u.cz);
        if (da < chargeRange(u) && !u.charging && u.state !== 'wavering' && (w.canSee(u, tg) || (da < 70 && avgCoverFrom(w, tg, u.cx, u.cz) > 0.15))) {
          // (men crouched behind a wall are out of sight, but those coming at the wall know they are there: before 2026-12-23
          // such a rush was never counted a charge, so no rapid fire met it and it could not falter)
          u.charging = true; u.chargeT = 0;
          // a unit already locked in the fight (cavalry cutting in again and again) is not a new charge:
          // announce it once, and not again for the same target within 30 s
          const fresh = !u.inMelee && (u.ai.chargeMsgTarget !== tg || w.time - (u.ai.chargeMsgT ?? -99) > 30);
          if (fresh) {
            u.ai.chargeMsgTarget = tg; u.ai.chargeMsgT = w.time;
            w.emit({ type: 'charge', x: u.cx, y: u.cy, z: u.cz, side: u.side, n: u.def.discipline === 'regular' ? 1 : 0, seen: u.side === w.playerSide || u.spotted[w.playerSide] });
            if (u.side === w.playerSide) w.message(`${u.short} charges ${tg.short}!`, u.side);
            else if (u.spotted[w.playerSide] && tg.side === w.playerSide) w.message(`${tg.short} is charged!`, u.side);
          }
        }
        // horse closes at a trot or canter before the charge itself (it walked the whole way: 2 min from 500 m)
        if (u.def.category === 'cavalry') run = true;
        // the body drives on through the near men, so its rear ranks are carried into the fight with it
        goalX = aim.x; goalZ = aim.z; moving = da > 2;
        if (u.charging && da > 0.1) { goalX += (aim.x - u.cx) / da * 8; goalZ += (aim.z - u.cz) / da * 8; moving = true; }
        if (!u.ai.lastRepath || w.time - u.ai.lastRepath > 2.5) { u.ai.needPath = true; }
      } else {
        const stand = standoffRange(u);
        const see = w.canSee(u, tg);
        if (d > stand + 8 || !see) {
          // approach along a path to a point at standoff distance; a target out of sight is closed on only
          // to within 60 m (marksmen and firing lines must not blunder into close combat looking for it)
          const k = see ? Math.max(0, (d - stand * 0.9) / d) : Math.max(0, (d - Math.min(60, stand * 0.9)) / d);
          goalX = u.cx + (tg.cx - u.cx) * k; goalZ = u.cz + (tg.cz - u.cz) * k;
          // group attacks: each unit takes its own stretch of the firing line instead of converging on one spot
          const off = u.order.lateral ?? 0;
          if (off && d > 1) {
            const ex = (tg.cx - u.cx) / d, ez = (tg.cz - u.cz) / d;
            const p = w.pf.nearestPassable(goalX + ez * off * Math.min(1, k * 1.5), goalZ - ex * off * Math.min(1, k * 1.5), def.mobility);
            goalX = p.x; goalZ = p.z;
          }
          moving = true;
          if (!u.ai.lastRepath || w.time - u.ai.lastRepath > 3) u.ai.needPath = true;
          if (u.art && u.deployState === 'deployed') { u.startLimber(); }
        } else {
          moving = false;
          u.order.facing = yawTo(tg.cx - u.cx, tg.cz - u.cz);
          if (u.art && u.deployState === 'limbered') u.startDeploy();
          // drilled troops whose fire is masked by friends edge sideways to find a clear field of fire
          const side = sidestep(w, u, tg, d);
          if (side) { goalX = side.x; goalZ = side.z; moving = true; if (!u.path.length || u.ai.sideNew) { u.path = [side]; u.pathIdx = 0; u.ai.sideNew = false; } }
        }
      }
      // re-plan only if the target has moved appreciably since the last plan (or the route ran out)
      if (moving && u.ai.needPath && u.path.length && u.ai.goalX !== undefined && u.pathIdx < u.path.length - 1
        && Math.hypot(goalX - u.ai.goalX, goalZ - (u.ai.goalZ ?? 0)) < 15) { u.ai.needPath = false; u.ai.lastRepath = w.time; }
      if (moving && u.ai.needPath && w.routeAllowed()) {
        u.path = w.pf.find(u.ax, u.az, goalX, goalZ, def.mobility, melee ? null : w.gunLanes(u.side)); u.pathIdx = 0; u.ai.needPath = false; u.ai.lastRepath = w.time;
        u.ai.goalX = goalX; u.ai.goalZ = goalZ;
      }
    }
  } else if (u.order.type === 'move' || u.order.type === 'withdraw') {
    moving = true; goalX = u.order.x; goalZ = u.order.z;
    if (u.ai.needPath && w.routeAllowed()) { u.path = w.pf.find(u.ax, u.az, goalX, goalZ, def.mobility, w.gunLanes(u.side)); u.pathIdx = 0; u.ai.needPath = false; }
  }

  // artillery cannot move while (un)limbering or deployed
  if (u.art && u.deployState !== 'limbered') moving = false;
  if (u.formation === 'deployed') moving = false;
  if (u.pendingFormation && !u.isRouting) moving = false;

  if (w.tick % 45 === u.id % 45) keepOffGuns(w, u);
  if (w.tick % 15 === u.id % 15) fitNarrows(w, u);
  if (w.tick % 30 === u.id % 30) roughGround(w, u, moving);
  let speed = 0;
  if (moving && u.path.length) {
    const wp = u.path[Math.min(u.pathIdx, u.path.length - 1)];
    let dx = wp.x - u.ax, dz = wp.z - u.az;
    let d = Math.hypot(dx, dz);
    const last = u.pathIdx >= u.path.length - 1;
    if (d < (last ? 0.8 : 4)) {
      if (!last) { u.pathIdx++; }
      else if (!u.isRouting && u.order.type !== 'attack') {
        u.order.type = 'idle';
        restoreAfterNarrows(u);
        if (u.nextQueued()) return;
        if (u.art && u.def.side === 'british' && u.fireMode !== 'hold') u.startDeploy();
        if (u.art && u.def.side === 'french') u.startDeploy();
      }
    } else {
      dx /= d; dz /= d;
      const props = u.props;
      let base = u.charging ? def.charge : run ? def.run : def.walk;
      // horse going in to charge closes at a canter, then gallops the last 150 m
      if (!u.charging && u.order.type === 'attack' && def.category === 'cavalry' && wantsMelee(u)) base = def.run * 1.2;
      if (u.ai.after?.own === 'back') base = def.run * 1.3;
      if (u.order.type === 'withdraw') base = def.walk * 0.75;
      let tf = t.speedFactor(u.ax, u.az, dx, dz, def.mobility, def.terrainFamiliarity);
      // one pace for the whole body: on broken ground it goes no faster than its men on the worst of it
      // (horse in column on a road: the road's own pace, not that of the hillside beside it, 2026-12-22)
      const onRoad = def.category === 'cavalry' && u.formation === 'column' && t.groundAt(u.ax, u.az) === Ground.Track;
      if (!u.charging && !u.isRouting && !onRoad && u.ai.paceTf !== undefined) tf = Math.min(tf, u.ai.paceTf);
      const fat = 1 - (u.fatigue / 100) * 0.45;
      // the body waits for its men: it does not march on while most of them are still catching up
      // (on rough ground it waits for more of them; never for ever, if some cannot get through)
      const rough = (u.ai.rough ?? 0) > 0.2;
      const away = u.ai.after?.own === 'back'; // (cavalry getting away after a charge form up as they ride: aftercharge.ts)
      let cohesionWait = u.charging || u.isRouting ? 1 : away ? Math.max(0.7, u.formedFrac)
        : rough ? (u.formedFrac < 0.45 ? 0 : u.formedFrac < 0.6 ? 0.4 : u.formedFrac < 0.8 ? 0.75 : 1)
        : u.formedFrac < 0.25 ? 0 : u.formedFrac < 0.4 ? 0.5 : u.formedFrac < 0.7 ? 0.8 : 1;
      u.ai.waitT = cohesionWait === 0 ? (u.ai.waitT ?? 0) + dt : 0;
      // after a long wait the body creeps on, but only while its men are close behind: before 2026-12-09 it crept
      // on regardless, and a band whose men were held below a crag left its standard alone up the slope (owner)
      const lead = Math.hypot(u.ax - u.cx, u.az - u.cz);
      if (cohesionWait === 0 && u.ai.waitT > 15 && lead < 25) cohesionWait = 0.3;
      // still parted from its men after a long wait: the body re-forms where the men are and finds a way from there
      if (cohesionWait === 0 && u.ai.waitT > 25 && lead > 35 && !u.art) {
        const p = w.pf.nearestPassable(u.cx, u.cz, def.mobility);
        u.ax = p.x; u.az = p.z; u.ai.waitT = 0; u.ai.needPath = true;
      }
      speed = base * (u.isRouting ? 1 : props.speed || 1) * tf * fat * cohesionWait;
      if (u.speedCap > 0 && !u.charging && !u.isRouting) speed = Math.min(speed, u.speedCap * tf);
      if (u.ai.carrying) speed *= 0.8; // their wounded with them (rear.ts)
      if (u.inMelee && !u.isRouting) speed *= 0.2;
      const step = Math.min(d, speed * dt);
      u.ax += dx * step; u.az += dz * step;
      // facing
      const travel = yawTo(dx, dz);
      const remaining = Math.hypot(u.order.x - u.ax, u.order.z - u.az);
      // in close combat the body does not wheel at every shift of the nearest enemy (the ranks swung round)
      const settled = u.inMelee || (u.charging && Math.abs(angleDiff(travel, u.facing)) < 0.6);
      const keep = u.order.keepFacing || (isLineLike(u.formation) && u.order.type === 'move' && remaining < 60 && Math.abs(angleDiff(travel, u.order.facing)) < 2.2);
      if (u.loose) {
        // tribesmen do not wheel at each bend of the way: the band keeps its front while it goes roughly forward
        const want = keep ? u.order.facing : aheadYaw(u, travel);
        if (!settled && Math.abs(angleDiff(want, u.facing)) > 0.8 && w.time - (u.ai.turnT ?? -9) > 6) { u.ai.turnT = w.time; u.faceLoose(want, (x, z) => w.pf.isPassable(x, z, def.mobility)); }
      } else if (!settled) u.rotateFacingToward(keep ? u.order.facing : travel, dt);
    }
  } else if (!u.isRouting) {
    // stationary: wheel to ordered facing
    // a halted line does not creep round after every small change of target bearing (its flank men had to
    // walk, standing up, all the time): it wheels once the bearing is more than ~11° off, then all the way
    if (u.order.type === 'idle' || u.order.type === 'attack') {
      const off = Math.abs(angleDiff(u.facing, u.order.facing));
      if (u.loose) {
        // a halted band turns only when the enemy is well off its front (or as its player bids); each man faces him anyway
        if (!u.inMelee && off > (u.order.type === 'idle' && u.side === w.playerSide ? 0.3 : 0.9) && w.time - (u.ai.turnT ?? -9) > 4) { u.ai.turnT = w.time; u.faceLoose(u.order.facing, (x, z) => w.pf.isPassable(x, z, def.mobility)); }
      }
      else if (off > 2.1 && !u.art && !u.inMelee && !u.ai.file) { u.aboutTurn(u.order.facing); u.ai.wheeling = false; }
      else if (off > 0.2) u.ai.wheeling = true; else if (off < 0.02) u.ai.wheeling = false;
      if ((u.ai.wheeling && !u.loose) || u.art) u.rotateFacingToward(u.order.facing, dt);
    }
  }
  u.speedNow = speed;
  // the anchor's own track, for men who have to follow it round obstacles
  const trail: { x: number; z: number; n: number; over?: boolean }[] = u.ai.trail ??= [];
  const lastT = trail[trail.length - 1];
  if (!lastT || Math.hypot(lastT.x - u.ax, lastT.z - u.az) > 4) { trail.push({ x: u.ax, z: u.az, n: u.ai.trailN = (u.ai.trailN ?? 0) + 1, over: !!lastT && !!t.highWallBetween(lastT.x, lastT.z, u.ax, u.az) }); if (trail.length > 90) trail.shift(); }

  // ---------- soldiers ----------
  const seek = (u.charging || u.inMelee) && !u.isRouting;
  let formed = 0, count = 0;
  const runSp = def.run;
  const target = u.fireTarget;
  let si = 0;
  u.forEachSlotWorld((s, x, z, slotYaw) => {
    si++;
    if (s.kind === 'gun') {
      const v = t.highWallBetween(s.x, s.z, x, z) ? routeVia(w, u, s, x, z) : null; // (round by the gate, on the battery's own track)
      moveGun(w, u, s, v ? v.x : x, v ? v.z : z, dt, speed); return;
    }
    if (s.climb) { count++; stepClimb(s, dt); return; }
    let tx = x, tz = z, engagedTarget = false;
    if (seek) {
      // riders look further for a man to ride at, so the whole squadron joins in, not just its front
      const horse = u.def.category === 'cavalry';
      const foe = pickFoe(w, u, s, u.charging ? (horse ? 30 : 16) : horse ? 20 : 7);
      if (foe) {
        const dd = Math.hypot(foe.x - s.x, foe.z - s.z);
        const stop = s.kind === 'rider' ? 1.6 : 1.1;
        if (dd > stop) { tx = foe.x - (foe.x - s.x) / dd * stop; tz = foe.z - (foe.z - s.z) / dd * stop; }
        else { tx = s.x; tz = s.z; }
        engagedTarget = true;
        if (dd > 0.05) s.yaw = turnToward(s.yaw, yawTo(foe.x - s.x, foe.z - s.z), dt * 8);
      }
    } else s.foe = undefined;
    // round obstacles: follow the unit's route instead of walking straight into the river (re-planned in turn)
    if (!engagedTarget) {
      if (s.via === undefined || (s.plan && w.tick % 4 === 0) || (si + u.id * 7 + w.tick) % 12 === 0 || (s.via && Math.hypot(s.via.x - s.x, s.via.z - s.z) < 2.5)) s.via = routeVia(w, u, s, tx, tz);
      if (s.via) { tx = s.via.x; tz = s.via.z; }
    }
    let dx = tx - s.x, dz = tz - s.z;
    const d = Math.hypot(dx, dz);
    count++;
    if (Math.hypot(x - s.x, z - s.z) < (speed > 0.2 ? 4 : 2) || (s.via && d < 3) || (speed > 0.2 && w.time - (s.haltT ?? -99) < 25)) formed++; // (the band does not wait for a man who stopped to fire)
    if (s.engaged && !engagedTarget && !u.isRouting) { s.speed = 0; return; } // locked in combat
    const foot = s.kind !== 'rider' && !u.isRouting && !engagedTarget;
    if (foot && !u.charging && stands(w, u, s, d, speed)) s.speed = 0;
    else if (d > 0.05) {
      dx /= d; dz /= d;
      let maxSp: number;
      if (u.isRouting) maxSp = runSp * (0.85 + 0.3 * s.v);
      else if (u.charging) maxSp = def.charge * (0.92 + 0.12 * s.v);
      else if (speed > 0) maxSp = Math.min(runSp * (s.kind === 'rider' ? 1.35 : s.haltT !== undefined ? 1.3 : 1.1), speed + d * 0.8); // a horse can lengthen its stride to close up
      else maxSp = s.kneel && d < 7 ? Math.min(1.1, 0.3 + d * 0.4) : Math.min(def.run * 0.9, 0.5 + d * 0.6); // a kneeling man shuffles a pace or two crouched
      const tf = t.speedFactor(s.x, s.z, dx, dz, def.mobility, def.terrainFamiliarity);
      const step = Math.min(d, maxSp * tf * dt);
      let nx = s.x + dx * step, nz = s.z + dz * step;
      // buildings, deep water and rock faces too steep for his kind stop a man; he slides along them if he can.
      // A face counts only where the route grid also has it impassable, so men and routes agree; a man pinned
      // against one for a few seconds (pushed off his route in a melee, say) scrambles over it slowly; nobody
      // scrambles up a sheer face.
      const mob = def.mobility, scramble = (s.stuckT ?? 0) > 4;
      const blocked = (x: number, z: number) => t.isSolid(x, z) || t.groundAt(x, z) === Ground.Water || t.isSheer(x, z)
        || (!scramble && !w.pf.isPassable(x, z, mob) && t.stepBlocked(x, z, mob));
      // (one jammed in a corner squeezes along the face of the wall)
      const room = (s.stuckT ?? 0) > 3 ? -0.3 : 0.25, hw = t.wallHit(s.x, s.z, nx, nz, room);
      if (hw) {
        // his way goes over it, or he has found no other for some seconds
        if (s.kind !== 'rider' && (mob === 'foot' || mob === 'hillfoot') && (s.via?.over || (s.stuckT ?? 0) > (u.isRouting ? 2 : 10)) && t.highWallBetween(s.x, s.z, tx, tz) === hw) { climbWall(w, u, s, hw, dt); return; }
        const cx = Math.cos(hw.yaw), cz = -Math.sin(hw.yaw), al = (nx - s.x) * cx + (nz - s.z) * cz;
        nx = s.x + cx * al; nz = s.z + cz * al;
        if (blocked(nx, nz) || t.wallHit(s.x, s.z, nx, nz, room)) { nx = s.x; nz = s.z; }
        s.stuckT = Math.hypot(nx - s.x, nz - s.z) < step * 0.25 ? (s.stuckT ?? 0) + dt : Math.max(0, (s.stuckT ?? 0) - dt);
      } else if (blocked(nx, nz) && !blocked(s.x, s.z)) {
        if (!blocked(nx, s.z)) nz = s.z; else if (!blocked(s.x, nz)) nx = s.x; else { nx = s.x; nz = s.z; }
        s.stuckT = Math.hypot(nx - s.x, nz - s.z) < step * 0.25 ? (s.stuckT ?? 0) + dt : Math.max(0, (s.stuckT ?? 0) - dt);
      } else if (s.stuckT) {
        if (scramble) { nx = s.x + (nx - s.x) * 0.35; nz = s.z + (nz - s.z) * 0.35; }
        s.stuckT = scramble && t.stepBlocked(nx, nz, mob) ? s.stuckT : Math.max(0, s.stuckT - dt * 2);
      }
      s.speed = Math.hypot(nx - s.x, nz - s.z) / dt;
      s.x = nx; s.z = nz;
    } else s.speed = 0;
    if (!engagedTarget) {
      if (s.speed > 0.5) s.yaw = turnToward(s.yaw, yawTo(dx, dz), dt * 6);
      else if (target && (s.aimT > 0 || u.loose || w.time - (s.haltT ?? -9) < 0.7)) s.yaw = turnToward(s.yaw, yawTo(target.cx - s.x, target.cz - s.z), dt * 5);
      else s.yaw = turnToward(s.yaw, slotYaw, dt * 3);
    }
    if (seek || s.engaged) {
      const e = elbowRoom(w, s, s.kind === 'rider', dt);
      if (e && t.passable(s.x + e.x, s.z + e.z, def.mobility) && !t.isSolid(s.x + e.x, s.z + e.z) && !t.wallHit(s.x, s.z, s.x + e.x, s.z + e.z)) {
        s.x += e.x; s.z += e.z; s.speed = Math.max(s.speed, Math.hypot(e.x, e.z) / dt);
      }
    }
    s.phase += s.speed * dt * (s.kind === 'rider' ? 1.4 : Math.PI / strideOf(s.speed)); // (only seen, never reckoned with)
  }, tmp);
  u.formedFrac = count ? formed / count : 1;
  if (u.charging) u.chargeT += dt;
}

function moveGun(w: World, u: Unit, s: Soldier, x: number, z: number, dt: number, speed: number) {
  const dx = x - s.x, dz = z - s.z, d = Math.hypot(dx, dz);
  if (d > 0.05) {
    const sp = Math.min(Math.max(speed * 1.1, 0.4 + d * 0.5), u.def.run);
    const step = Math.min(d, sp * dt);
    let mx = dx / d * step, mz = dz / d * step;
    const hw = w.terrain.wallHit(s.x, s.z, s.x + mx, s.z + mz);
    if (hw) { const cx = Math.cos(hw.yaw), cz = -Math.sin(hw.yaw), al = mx * cx + mz * cz; mx = cx * al; mz = cz * al; if (w.terrain.wallHit(s.x, s.z, s.x + mx, s.z + mz)) mx = mz = 0; }
    s.x += mx; s.z += mz;
    s.speed = Math.hypot(mx, mz) / dt;
    if (s.speed > 0.3) s.yaw = turnToward(s.yaw, yawTo(dx, dz), dt * 3);
  } else s.speed = 0;
  if (s.speed <= 0.3) s.yaw = turnToward(s.yaw, u.facing, dt * 2);
  s.phase += s.speed * dt * 1.4;
}

export function turnToward(a: number, b: number, k: number) {
  const d = angleDiff(a, b);
  return a + d * clamp(k, 0, 1);
}
