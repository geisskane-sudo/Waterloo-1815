// Artillery: deployment, reload cycles, ammunition types, ballistic projectiles and their effects.
import { gunSpread } from './conditions';
import type { World } from './world';
import type { Unit } from './unit';
import type { ShellType } from '../data/weapons';
import { clamp, yawTo, angleDiff } from '../core/math';
import { shellStrike } from './demolition';
import { validFireTarget, avgCoverFrom, manCoverFrom } from './combat';

export interface Projectile {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  px: number; py: number; pz: number;
  shell: ShellType; owner: Unit; burstT: number; t: number; alive: boolean; bounces: number;
}

const G = 9.81;
export const SHELL_NAMES: Record<ShellType, string> = { common: 'Common shell', shrapnel: 'Shrapnel', case: 'Case shot', roundshot: 'Round shot' };

function chooseShell(w: World, u: Unit, t: Unit, range: number): ShellType | null {
  const has = (s: ShellType) => (u.shells[s] ?? 0) > 0;
  const art = u.art!;
  if (!u.autoShell && has(u.shellType)) {
    if (u.shellType === 'case' && range > art.caseRangeM) return null;
    return u.shellType;
  }
  if (range <= art.caseRangeM && has('case')) return 'case';
  const cov = avgCoverFrom(w, t, u.cx, u.cz);
  if (cov > 0.35 && has('common')) return 'common';
  if (has('shrapnel')) return 'shrapnel';
  if (has('roundshot')) return 'roundshot';
  if (has('common')) return 'common';
  return null;
}

function reloadGuns(u: Unit, dt: number) {
  for (let g = 0; g < u.gunReload.length; g++) {
    const crew = u.crewForGun(g);
    if (crew < 2) continue;
    const crewF = clamp(crew / 6, 0.35, 1);
    u.gunReload[g] -= dt * crewF * (1 - Math.max(0, u.fatigue - 50) / 200);
  }
}

export function updateArtillery(w: World, u: Unit, dt: number) {
  const art = u.art!;
  const horse = u.def.draught === 'horse';
  if (u.deployState === 'deploying') { u.status = horse ? 'Unlimbering…' : 'Assembling guns…'; return; }
  if (u.deployState === 'limbering') { u.status = horse ? 'Limbering up…' : 'Loading guns on mules…'; return; }
  if (u.deployState === 'limbered') { if (u.order.type === 'idle') u.status = 'Limbered (press Deploy to fire)'; return; }
  if (u.fireMode === 'hold' || u.isRouting || u.inMelee) return;
  const dhBonus = 1 + clamp((u.cy - 30) / 600, 0, 0.12);
  const t = u.fireTarget;
  // laid on a spot of ground (a wall, a house, a gateway): the guns keep firing there, turning to case
  // only against enemies who come within case range
  if (u.groundTarget) {
    const near = t && (u.shells.case ?? 0) > 0 ? validFireTarget(w, u, t, art.caseRangeM) : -1;
    if (near < 0) { bombard(w, u, dt, dhBonus); return; }
  }
  // traverse the trails toward the chosen target (the guns can only lay within a limited arc)
  if (t && !t.removed) u.rotateFacingToward(yawTo(t.cx - u.cx, t.cz - u.cz), dt * 0.5);
  const range = validFireTarget(w, u, t, art.maxRangeM * dhBonus);
  reloadGuns(u, dt);
  if (range < 0 || !t) {
    const totalAmmo = Object.values(u.shells).reduce((a, b) => a + (b ?? 0), 0);
    u.status = totalAmmo <= 0 ? 'Out of ammunition!' : 'Deployed – no target in view';
    return;
  }
  if (range < 25) return;
  for (let g = 0; g < u.gunReload.length; g++) {
    if (u.gunReload[g] > 0 || u.crewForGun(g) < 2) continue;
    const shell = chooseShell(w, u, t, range);
    if (!shell) { u.status = 'Out of suitable ammunition'; return; }
    u.shells[shell] = (u.shells[shell] ?? 0) - 1;
    u.gunReload[g] = art.reloadS * (0.85 + 0.35 * (1 - u.experience)) * (0.9 + w.rng.next() * 0.2);
    t.suppression = Math.min(100, t.suppression + 6);
    t.lastShellT = w.time;
    if (shell === 'case') fireCase(w, u, g, t);
    else fireGun(w, u, g, t, t.cx, t.cz, t.cy, range, shell);
    u.status = `Firing ${SHELL_NAMES[shell].toLowerCase()} at ${t.short} (${Math.round(range)} m)${rangeState(w, u) === 'ranging' ? ', finding the range' : ''}`;
    break; // one gun per tick keeps salvoes ragged, as in practice
  }
}

/** can the battery see a spot (the top of any wall or roof there, else a man's height above the ground)? */
export function canSeeSpot(w: World, u: Unit, x: number, z: number): boolean {
  const ter = w.terrain;
  const ty = ter.heightAt(x, z) + Math.max(1.4, ter.block[ter.idxAt(x, z)] + 0.4);
  return ter.los(u.cx, ter.heightAt(u.cx, u.cz) + 1.8, u.cz, x, ty, z, w.smoke) >= 0.12;
}

/** height above the ground at a marked spot to aim at: the lowest of a few points up a wall that is in view */
function spotAimHeight(w: World, u: Unit, x: number, z: number): number {
  const ter = w.terrain, blk = ter.block[ter.idxAt(x, z)], oy = ter.heightAt(u.cx, u.cz) + 1.8, gy = ter.heightAt(x, z);
  for (const h of blk > 0.5 ? [0.5, blk * 0.4, blk * 0.7, blk * 0.9] : [0.5, 1.4])
    if (ter.los(u.cx, oy, u.cz, x, gy + h, z) >= 0.3) return h;
  return blk > 0.5 ? blk * 0.9 : 0.5;
}

/** firing on a spot of ground: direct fire, so the guns must see it */
function bombard(w: World, u: Unit, dt: number, dhBonus: number) {
  const art = u.art!, gt = u.groundTarget!;
  const yaw = yawTo(gt.x - u.cx, gt.z - u.cz);
  u.rotateFacingToward(yaw, dt * 0.5);
  reloadGuns(u, dt);
  const range = Math.hypot(gt.x - u.cx, gt.z - u.cz);
  if (range > art.maxRangeM * dhBonus) { u.status = 'The spot is out of range'; return; }
  if (Math.abs(angleDiff(u.facing, yaw)) > u.props.arc + 0.15) { u.status = 'Laying the guns…'; return; }
  if (w.tick % 15 === 0 || u.ai.spotSeen === undefined) u.ai.spotSeen = canSeeSpot(w, u, gt.x, gt.z);
  if (!u.ai.spotSeen) { u.status = 'Cannot see the spot'; return; }
  if (range < 25) return;
  const has = (s: ShellType) => (u.shells[s] ?? 0) > 0;
  for (let g = 0; g < u.gunReload.length; g++) {
    if (u.gunReload[g] > 0 || u.crewForGun(g) < 2) continue;
    // common shell for walls and houses, else round shot; shrapnel is wasted on mud brick and kept for men
    const shell: ShellType | null = !u.autoShell && u.shellType !== 'case' && has(u.shellType) ? u.shellType
      : has('common') ? 'common' : has('roundshot') ? 'roundshot' : null;
    if (!shell) {
      u.groundTarget = null;
      if (u.side === w.playerSide) w.message(`${u.short}: no common shell left for the walls – the guns take their own targets`, u.side);
      return;
    }
    u.shells[shell] = (u.shells[shell] ?? 0) - 1;
    u.gunReload[g] = art.reloadS * (0.85 + 0.35 * (1 - u.experience)) * (0.9 + w.rng.next() * 0.2);
    // lay on the lowest part of the mark that can be seen (over a nearer wall, the upper part of the far one)
    if (u.ai.aimFor !== gt) { u.ai.aimFor = gt; u.ai.aimUp = spotAimHeight(w, u, gt.x, gt.z); }
    fireGun(w, u, g, gt, gt.x, gt.z, w.terrain.heightAt(gt.x, gt.z), range, shell, u.ai.aimUp);
    u.status = `Firing ${SHELL_NAMES[shell].toLowerCase()} on the marked spot (${Math.round(range)} m)`;
    break;
  }
}

function fireCase(w: World, u: Unit, g: number, t: Unit) {
  const gun = u.soldiers.find(s => s.kind === 'gun' && s.gunIndex === g)!;
  gun.aimT = 1.2;
  const gy = w.terrain.heightAt(gun.x, gun.z) + 1.0;
  const dir = yawTo(t.cx - gun.x, t.cz - gun.z);
  const sx = Math.sin(dir), sz = Math.cos(dir);
  const mx = gun.x + sx * 1.6, mz = gun.z + sz * 1.6;
  u.firedT = w.time;
  w.emit({ type: 'cannon', x: mx, y: gy + 0.2, z: mz, dx: sx, dz: sz, side: u.side });
  w.smoke.add(mx, mz, 10);
  resolveCase(w, u, mx, gy, mz, dir, u.art!.caseRangeM, t);
}

/** the spread of the first shots brought down by about two thirds of what practice can do: the range is found */
const ON_TARGET = 0.8;
/** a battery in action with shell or round shot: still finding the range, or on the target? (null: neither, or case shot) */
export function rangeState(w: World, u: Unit): 'ranging' | 'on' | null {
  const t = u.groundTarget ?? u.fireTarget;
  if (!u.art || !t || u.deployState !== 'deployed' || u.rangingTarget !== t || w.time < u.firedT || w.time - u.firedT > 40) return null;
  if (t === u.fireTarget && (u.shells.case ?? 0) > 0 && Math.hypot(t.cx - u.cx, t.cz - u.cz) < u.art.caseRangeM) return null;
  return u.ai.ranged ? 'on' : 'ranging';
}

/** fire one gun at an aim point (a unit's centre or a marked spot); `key` identifies the target for ranging-in */
function fireGun(w: World, u: Unit, g: number, key: object, tx: number, tz: number, ty: number, range: number, shell: ShellType, aimUp = 0.5) {
  const art = u.art!;
  const gun = u.soldiers.find(s => s.kind === 'gun' && s.gunIndex === g)!;
  gun.aimT = 1.2;
  const gy = w.terrain.heightAt(gun.x, gun.z) + 1.0;
  const dir = yawTo(tx - gun.x, tz - gun.z);
  const sx = Math.sin(dir), sz = Math.cos(dir);
  const mx = gun.x + sx * 1.6, mz = gun.z + sz * 1.6;
  u.firedT = w.time;
  w.emit({ type: 'cannon', x: mx, y: gy + 0.2, z: mz, dx: sx, dz: sz, side: u.side });
  w.smoke.add(mx, mz, 10);
  // finding the range by trial shots: begun again at a new target or from a new place, and partly when the target shifts
  // (owner, 2026-12-25; shots beyond what practice can use no longer count towards the next range, 2026-12-27)
  const at = u.ai.rangedAt as { x: number; z: number; gx: number; gz: number } | undefined;
  if (u.rangingTarget !== key || !at || Math.hypot(at.gx - gun.x, at.gz - gun.z) > 25) { u.rangingTarget = key; u.rangingShots = 0; u.ai.rangedAt = { x: tx, z: tz, gx: gun.x, gz: gun.z }; }
  else if (Math.hypot(at.x - tx, at.z - tz) > 45) { u.rangingShots = Math.floor(Math.min(u.rangingShots, Math.ceil(0.85 / (0.25 * Math.max(0.2, u.experience)))) * 0.4); u.ai.ranged = false; u.ai.rangedAt = { x: tx, z: tz, gx: gun.x, gz: gun.z }; }
  else u.rangingShots++;

  // aim point with dispersion (range error dominates; ranging-in and elevation improve it)
  // practised crews range in faster (2026-11-18 review): each shot tightens the fall by 0.2 × experience
  // (the fall of shot is hard to mark through smoke)
  const ranging = Math.max(0.45, 1.3 - 0.25 * u.experience * u.rangingShots * (w.smoke.density(tx, tz) > 0.01 ? 0.6 : 1));
  if (u.rangingShots === 0) u.ai.ranged = false;
  if (!u.ai.ranged && ranging <= ON_TARGET) {
    u.ai.ranged = true;
    // called out once for each target (owner, 2026-12-27)
    const told = (u.ai.rangeTold ??= new WeakSet()) as WeakSet<object>;
    if (u.side === w.playerSide && !told.has(key)) { told.add(key); w.message(`${u.short}: “Range found, ${(Math.round(range * 1.0936 / 50) * 50).toLocaleString('en-GB')} yards”`, u.side); }
  }
  const elev = u.cy - ty > 20 ? 0.8 : 1;
  const sig = range * art.dispersion * (1.3 - 0.6 * u.experience) * ranging * elev * (1 + u.suppression / 150) * gunSpread(w, range, tx, tz);
  const er = w.rng.gauss() * sig, el = w.rng.gauss() * sig * 0.35;
  const ax = tx + sx * er + sz * el, az = tz + sz * er - sx * el;
  const ay = w.terrain.heightAt(ax, az) + aimUp;
  const dx = Math.hypot(ax - mx, az - mz), dy = ay - gy;
  const v = Math.sqrt(G * art.maxRangeM * 1.05);
  const disc = v ** 4 - G * (G * dx * dx + 2 * dy * v * v);
  const th = disc > 0 ? Math.atan((v * v - Math.sqrt(disc)) / (G * dx)) : Math.PI / 4;
  const vh = v * Math.cos(th);
  const p: Projectile = { x: mx, y: gy + 0.3, z: mz, px: mx, py: gy, pz: mz, vx: vh * sx, vy: v * Math.sin(th), vz: vh * sz, shell, owner: u, burstT: Infinity, t: 0, alive: true, bounces: 0 };
  if (shell === 'shrapnel') {
    const tHit = dx / vh;
    // hand-set time fuzes (2026-12-08 review): one in four goes wrong – half burst high and far short,
    // harmless; half fail and the shell grazes, bursting weakly on the ground if at all
    const bad = w.rng.next();
    if (bad < 0.125) p.burstT = Math.max(0.3, tHit * (1 - clamp(200 + w.rng.next() * 200, 0, dx * 0.8) / dx));
    else if (bad < 0.25) p.burstT = Infinity;
    else {
      const burstShort = clamp(55 + w.rng.gauss() * 25, 10, 110);
      p.burstT = Math.max(0.3, tHit * (1 - burstShort / dx));
    }
  }
  w.projectiles.push(p);
}

function resolveCase(w: World, u: Unit, x: number, y: number, z: number, dir: number, maxR: number, t: Unit) {
  let kills = 0;
  const sx = Math.sin(dir), sz = Math.cos(dir);
  w.hash.query(x + sx * maxR / 2, z + sz * maxR / 2, maxR / 2 + 10, (e) => {
    if (e.u.side === u.side || kills >= 10) return;
    const dx = e.s.x - x, dz = e.s.z - z, d = Math.hypot(dx, dz);
    if (d > maxR || d < 1) return;
    const off = Math.abs(dx * sz - dz * sx);
    if (off > d * 0.14 + 2) return;
    const p = 0.22 * u.art!.shellPower * (1 - d / maxR) ** 2 * (1 - manCoverFrom(w, e.s.x, e.s.z, x, z) * 0.7) * e.u.props.exposure;
    if (w.rng.chance(p)) { e.s.blast = { x, z, k: 0.3 * (1 - d / maxR) }; w.killSoldier(e.u, e.s, 'case'); kills++; e.u.shock += 1.2; }
  });
  t.suppression = Math.min(100, t.suppression + 30);
  for (let i = 0; i < 6; i++) { const d = w.rng.range(30, maxR); w.emit({ type: 'dust', x: x + sx * d + w.rng.gauss() * d * 0.1, y, z: z + sz * d + w.rng.gauss() * d * 0.1 }); }
  u.kills += kills;
}

export function updateProjectiles(w: World, dt: number) {
  const ter = w.terrain;
  for (const p of w.projectiles) {
    if (!p.alive) continue;
    p.px = p.x; p.py = p.y; p.pz = p.z;
    p.t += dt;
    p.vy -= G * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (!ter.inBounds(p.x, p.z)) { p.alive = false; continue; }
    if (p.shell === 'shrapnel' && p.t >= p.burstT) { burstShrapnel(w, p); p.alive = false; continue; }
    // a shell covers several metres a tick: look along the path for a wall or roof it struck on the way
    // (2026-11-18: before this, shells jumped clean over walls narrower than a tick's travel)
    const seg = Math.hypot(p.x - p.px, p.z - p.pz), nSub = Math.ceil(seg / 1.5);
    for (let k = 1; k < nSub; k++) {
      const f = k / nSub, x = p.px + (p.x - p.px) * f, z = p.pz + (p.z - p.pz) * f, y = p.py + (p.y - p.py) * f;
      const b = ter.block[ter.idxAt(x, z)];
      if (b > 0 && y <= ter.heightAt(x, z) + b) { p.x = x; p.y = y; p.z = z; break; }
    }
    const gh = ter.heightAt(p.x, p.z) + ter.block[ter.idxAt(p.x, p.z)];
    if (p.shell === 'roundshot' && p.bounces > 0 && p.y - gh < 1.7) rollThrough(w, p);
    if (p.y <= gh) {
      // striking a wall, a house or the ground beside one: wears the structure down (sim/demolition.ts)
      if (p.shell !== 'shrapnel' || p.bounces === 0) shellStrike(w, p.x, Math.max(p.y, gh - 0.5), p.z, p.shell, p.owner);
      if (p.shell === 'roundshot' && p.bounces < 2 && Math.abs(p.vy) < Math.hypot(p.vx, p.vz) * 0.6) {
        p.bounces++; p.y = gh + 0.1; p.vy = Math.abs(p.vy) * 0.35; p.vx *= 0.6; p.vz *= 0.6;
        w.emit({ type: 'impact', x: p.x, y: gh, z: p.z, shell: 'roundshot' });
        rollThrough(w, p);
        continue;
      }
      if (p.shell === 'roundshot') { rollThrough(w, p); w.emit({ type: 'impact', x: p.x, y: gh, z: p.z, shell: 'roundshot' }); }
      // common shell: one in five fails to burst on soft ground (2026-12-08 review; percussion fuzes of the
      // day often did not act on soft earth); a grazing shrapnel shell whose fuze failed bursts only half the time
      else if (p.shell === 'common' && soft(w, p.x, p.z) && w.rng.chance(0.2)) w.emit({ type: 'impact', x: p.x, y: gh, z: p.z, shell: 'roundshot' });
      else if (p.shell === 'shrapnel' && w.rng.chance(0.5)) w.emit({ type: 'impact', x: p.x, y: gh, z: p.z, shell: 'roundshot' });
      else burstCommon(w, p, gh, p.shell === 'shrapnel' ? 0.5 : 1);
      p.alive = false;
    }
  }
  if (w.projectiles.length > 40) w.projectiles = w.projectiles.filter(p => p.alive);
}

function rollThrough(w: World, p: Projectile) {
  w.hash.query(p.x, p.z, 1.0, (e) => {
    if (e.u.side === p.owner.side || !e.s.alive) return;
    if (w.rng.chance(0.3 * (1 - manCoverFrom(w, e.s.x, e.s.z, p.x - p.vx, p.z - p.vz) * 0.6))) { e.s.blast = { x: e.s.x - p.vx * 0.01, z: e.s.z - p.vz * 0.01, k: 0.5 }; w.killSoldier(e.u, e.s, 'roundshot'); p.owner.kills++; e.u.shock += 0.8; }
  });
}

/** ploughland, fields, crops, gardens and plain earth, where a percussion fuze may not act */
function soft(w: World, x: number, z: number) {
  const g = w.terrain.groundAt(x, z);
  return g === 0 || g === 4 || g === 10 || g === 11 || g === 12 || g === 13 || g === 18 || g === 20 || g === 14 || g === 15;
}

function burstCommon(w: World, p: Projectile, gy: number, power: number) {
  const sp = p.owner.art?.shellPower ?? 1;
  const R = 7 * power * Math.sqrt(sp); // danger area in proportion to the weight of shell
  w.emit({ type: 'burst', x: p.x, y: gy, z: p.z, shell: 'common', big: power >= 1, n: power * sp });
  w.smoke.add(p.x, p.z, 4);
  const hitUnits = new Set<Unit>();
  w.hash.query(p.x, p.z, 35, (e) => {
    const d = Math.hypot(e.s.x - p.x, e.s.z - p.z);
    hitUnits.add(e.u);
    if (d > R) return;
    const pk = 0.1 * Math.pow(1 - d / R, 1.2) * (1 - manCoverFrom(w, e.s.x, e.s.z, p.x, p.z) * 0.55) * (e.s.kneel ? 0.8 : 1);
    if (w.rng.chance(pk)) { e.s.blast = { x: p.x, z: p.z, k: Math.min(1, (0.35 + 0.75 * (1 - d / R)) * Math.sqrt(power * sp)) }; w.killSoldier(e.u, e.s, 'shell'); if (e.u.side !== p.owner.side) p.owner.kills++; e.u.shock += 0.8; }
  });
  for (const u of hitUnits) { u.suppression = Math.min(100, u.suppression + 18); u.shock += u.def.discipline === 'irregular' ? 0.9 : 0.4; u.lastShellT = w.time; }
}

function burstShrapnel(w: World, p: Projectile) {
  w.emit({ type: 'burst', x: p.x, y: p.y, z: p.z, shell: 'shrapnel' });
  const sp = Math.hypot(p.vx, p.vy, p.vz);
  const fx = p.vx / sp, fy = p.vy / sp, fz = p.vz / sp;
  const fh = Math.hypot(fx, fz);
  const pw = p.owner.art?.shellPower ?? 1;
  const L = 160;
  // fewer bullets in a light shell; a third of the old toll (2026-12-08 review: 4–5 men a round against close
  // order, against well under one in the record)
  const cap = Math.max(1, Math.round(2.5 * pw));
  let kills = 0;
  const hitUnits = new Set<Unit>();
  w.hash.query(p.x + (fx / fh) * L / 2, p.z + (fz / fh) * L / 2, L / 2 + 12, (e) => {
    if (kills >= cap) return;
    const dx = e.s.x - p.x, dz = e.s.z - p.z;
    const sy = w.terrain.heightAt(e.s.x, e.s.z) + 1;
    const dy = sy - p.y;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1 || d > L) return;
    const cos = (dx * fx + dy * fy + dz * fz) / d;
    if (cos < 0.965) return; // ~15° half-angle cone
    hitUnits.add(e.u);
    const pk = 0.05 * pw * Math.exp(-d / 70) * (1 - manCoverFrom(w, e.s.x, e.s.z, p.x, p.z) * 0.6) * (e.s.kneel ? 0.8 : 1);
    // (bowled over the way the bullets were going, harder close under the burst)
    if (w.rng.chance(pk)) { e.s.blast = { x: e.s.x - fx / fh, z: e.s.z - fz / fh, k: 0.25 + 0.3 * Math.exp(-d / 40) }; w.killSoldier(e.u, e.s, 'shrapnel'); kills++; if (e.u.side !== p.owner.side) p.owner.kills++; e.u.shock += 0.5; }
  });
  for (const u of hitUnits) { u.suppression = Math.min(100, u.suppression + 22); u.lastShellT = w.time; }
  for (let i = 0; i < 7; i++) {
    const d = w.rng.range(20, 110);
    const x = p.x + fx / fh * d + w.rng.gauss() * d * 0.15, z = p.z + fz / fh * d + w.rng.gauss() * d * 0.15;
    w.emit({ type: 'dust', x, y: w.terrain.heightAt(x, z), z });
  }
}
