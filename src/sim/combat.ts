// Small-arms fire resolved at formation level: rate of fire × firers × hit probability → casualties.
import { SQUARE_CLOSE, DRILL, drillEdge } from './formation';
import { aimAt, misfire } from './conditions';
import type { World } from './world';
import type { Unit, Soldier } from './unit';
import { busyWithHurt } from './rear';
import { clamp, lerp, angleDiff, yawTo } from '../core/math';
import { FIRE_MODE_NAMES } from '../data/units';
import { FIREARMS, type FirearmDef } from '../data/weapons';

/** gameplay multiplier on small-arms hit probability so engagements resolve in minutes (abstraction) */
export const FIRE_TEMPO = 1.1; // 1.5 before 2026-12-22 (owner: fights too quick; fire now pins more than it kills)

export function avgCover(w: World, u: Unit): number {
  if (u.ai.coverT !== undefined && w.time - u.ai.coverT < 1) return u.ai.cover;
  let c = 0, n = 0;
  for (let i = 0; i < u.soldiers.length; i += 3) { const s = u.soldiers[i]; if (s.alive && s.kind !== 'gun') { c += w.terrain.coverAt(s.x, s.z); n++; } }
  u.ai.cover = n ? c / n : 0; u.ai.coverT = w.time;
  return u.ai.cover;
}

/**
 * Average cover of a unit's men against fire from (fx,fz): a wall counts only for the men it stands between
 * and the shooter (2026-11-18). Cached per unit for each of eight directions for a second.
 */
export function avgCoverFrom(w: World, u: Unit, fx: number, fz: number): number {
  const yaw = Math.atan2(fx - u.cx, fz - u.cz);
  const k = ((Math.round(yaw / (Math.PI / 4)) % 8) + 8) % 8;
  const cache: { t: number; v: number }[] = u.ai.covDir ?? (u.ai.covDir = []);
  const e = cache[k];
  if (e && w.time - e.t < 1) return e.v;
  const a = k * Math.PI / 4, dx = Math.sin(a), dz = Math.cos(a);
  let c = 0, n = 0;
  const step = u.soldiers.length > 60 ? 3 : 2;
  for (let i = 0; i < u.soldiers.length; i += step) { const s = u.soldiers[i]; if (s.alive && s.kind !== 'gun') { c += w.terrain.coverFrom(s.x, s.z, dx, dz); n++; } }
  const v = n ? c / n : 0;
  cache[k] = { t: w.time, v };
  return v;
}
/** a man's cover against a blast or shot from (fx,fz) */
export function manCoverFrom(w: World, x: number, z: number, fx: number, fz: number): number {
  const dx = fx - x, dz = fz - z, d = Math.hypot(dx, dz);
  if (d < 0.5) return w.terrain.cover[w.terrain.idxAt(x, z)];
  return w.terrain.coverFrom(x, z, dx / d, dz / d);
}

/**
 * Long jezails among a lashkar (2026-12-08 review): tribesmen on the heights killed at 300–500 m and more, though
 * a lashkar's mixed arms average to 160 m. A band at least 15 m above its mark fires with a fifth of its men,
 * those with long jezails, out to 500 m.
 */
export const HIGH_JEZAIL = { share: 0.2, range: 500, rise: 15 };
export function highFire(u: Unit, t: Unit, range: number): boolean {
  return u.def.firearm === 'tribal_mixed' && range > u.firearm!.effectiveRangeM * 1.3 && range <= HIGH_JEZAIL.range && u.cy - t.cy >= HIGH_JEZAIL.rise;
}
/** the furthest a unit's small arms can reach at all */
export function reachOf(u: Unit): number { return !u.firearm ? 0 : u.def.firearm === 'tribal_mixed' ? HIGH_JEZAIL.range : u.firearm.maxRangeM; }

export function moraleMod(u: Unit) {
  return u.state === 'steady' ? 1 : u.state === 'shaken' ? 0.88 : u.state === 'wavering' ? 0.7 : 0.3;
}

/** probability that one shot from `u` incapacitates a man of `t` at `range` */
export function hitChance(w: World, u: Unit, t: Unit, range: number, mode: string, arm?: FirearmDef): number {
  const fa = arm ?? u.firearm!;
  if (range > fa.maxRangeM) return 0;
  // FIRE_TEMPO compresses firefights for play (abstraction); relative weapon performance is unchanged
  let p = FIRE_TEMPO * fa.baseHit / (1 + (range / fa.r50) ** 2);
  // beyond 500 m fire falls away steeply (2026-12-08 review): long-range volleys hit very few
  if (range > 500) p /= 1 + ((range - 500) / 210) ** 2;
  p *= u.def.marksmanship * (0.75 + 0.5 * u.experience);
  const cmd = u.commander;
  p *= mode === 'volley' ? 1.12 * (0.85 + 0.3 * (cmd ? cmd.competence : 0.3)) : mode === 'atWill' ? 0.75 : 1;
  p *= moraleMod(u);
  p *= 1 - (u.suppression / 100) * 0.6;
  p *= 1 - Math.max(0, u.fatigue - 40) / 100 * 0.5;
  // the dark and the weather (sim/conditions.ts)
  p *= aimAt(w, range, t.cx, t.cz);
  if (u.speedNow > 0.3) p *= 0.4; // men who stop for a hurried shot out of a moving band
  if (u.formation === 'mass') p *= 0.85;
  // target factors
  const dh = u.cy - t.cy;
  let cover = avgCoverFrom(w, t, u.cx, u.cz);
  // the wall a company holds is no cover to men who have come up to the other side of it
  if (range < 60 && avgCover(w, u) > 0.4 && u.def.category === 'infantry') cover = Math.min(cover, 0.2);
  if (dh > 0) cover *= 1 - Math.min(0.5, dh / 120); else cover *= 1 + Math.min(0.15, -dh / 300);
  p *= t.props.exposure * (1 - clamp(cover, 0, 0.9) * 0.85);
  if (t.soldiers.some(s => s.alive && s.kneel)) p *= 0.75;
  if (t.def.category === 'cavalry') p *= 1.35;
  // enfilade (2026-11-18 review): fire running along a formation's long axis finds more men
  if (t.formation === 'line' || t.formation === 'column') {
    const rel = Math.abs(angleDiff(t.facing, yawTo(u.cx - t.cx, u.cz - t.cz)));
    const end = rel < 0.6 || rel > Math.PI - 0.6, side = rel > 1.05 && rel < Math.PI - 1.05;
    if (t.formation === 'line' && side) p *= 1.3;
    if (t.formation === 'column' && end) p *= 1.5;
  }
  if (t.art && t.deployState === 'deployed') p *= 0.8;
  p *= 1 + Math.max(-0.1, Math.min(0.15, dh / 300));
  return clamp(p, 0, 0.6);
}

export function pickCasualty(w: World, t: Unit, fromX: number, fromZ: number, preferOfficers: boolean): Soldier | null {
  const alive: Soldier[] = [];
  for (const s of t.soldiers) if (s.alive && s.kind !== 'gun') alive.push(s);
  if (!alive.length) return null;
  if (preferOfficers && w.rng.chance(0.08)) { // officers hit ~2–3× the men's rate (was 0.3: ~10×)
    const offs = alive.filter(s => s.officer >= 0);
    if (offs.length) return w.rng.pick(offs);
  }
  let best: Soldier | null = null, bd = Infinity;
  for (let k = 0; k < 3; k++) {
    const s = alive[Math.floor(w.rng.next() * alive.length)];
    let d = Math.hypot(s.x - fromX, s.z - fromZ);
    if (s.officer >= 0) d *= t.state === 'steady' ? 0.85 : 0.7; // conspicuous, the more when he goes among shaken men
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}

export function validFireTarget(w: World, u: Unit, t: Unit | null, maxRange: number): number {
  if (!t || t.removed || t.alive === 0) return -1;
  if (!t.spotted[u.side]) return -1;
  const range = Math.hypot(t.cx - u.cx, t.cz - u.cz);
  if (range > maxRange) return -1;
  if (t.inMelee && range > 20 && !(w.strongpoint(u) && t.contacts < t.alive * 0.3)) return -1; // don't fire into a melee
  const arc = u.props.arc;
  if (Math.abs(angleDiff(u.facing, yawTo(t.cx - u.cx, t.cz - u.cz))) > arc + 0.15) return -1;
  if (w.losFraction(u, t) < 0.12) return -1;
  if (w.fireMask(u, t).v > 0.8) return -1; // own men in the way
  return range;
}

/** accuracy of men firing from occupied walls and buildings, relative to a formed line (abstraction) */
export const GARRISON_ACCURACY = 0.85;

/** share (0.15..1) of a garrison's men posted on the side facing the target */
export function garrisonFacing(u: Unit, t: Unit): number {
  const occ = u.ai.occ as { x: number; z: number }[] | undefined;
  if (!occ || !occ.length) return 1;
  const dx = t.cx - u.cx, dz = t.cz - u.cz, d = Math.hypot(dx, dz) || 1;
  // drilled men along a wall all bear on an enemy in front of it, to either hand too
  if (u.mansWall && Math.abs(angleDiff(u.ai.occYaw ?? u.facing, Math.atan2(dx, dz))) < 1) return 1;
  let n = 0;
  for (const p of occ) if (((p.x - u.cx) * dx + (p.z - u.cz) * dz) / d > -2) n++;
  return clamp(n / occ.length, 0.15, 1);
}

const armed = (s: Soldier) => s.alive && s.officer < 0 && s.kind !== 'gun' && !s.sword && !s.climb;
/** a man with a firearm who is standing still: nobody fires as he walks or runs (owner, 2026-12-22) */
const canFire = (s: Soldier) => armed(s) && (s.speed <= 0.3 || s.kind === 'rider');

/** one man's shot, as seen and heard */
function showShot(w: World, u: Unit, s: Soldier, t: Unit, high: boolean, aim: number) {
  s.aimT = aim;
  const dir = yawTo(t.cx - s.x, t.cz - s.z), i = Math.floor(s.v * 100);
  w.emit({ type: 'shot', x: s.x, y: w.terrain.heightAt(s.x, s.z) + (s.kneel ? 1.0 : 1.45), z: s.z, dx: Math.sin(dir), dz: Math.cos(dir), side: u.side, old: true, shell: high ? 'jezail' : u.def.firearm === 'tribal_mixed' ? (i % 2 ? 'jezail' : 'matchlock') : u.def.firearm });
}
/** men who stopped out of a moving band half a second ago now fire (the hits were reckoned when they were picked) */
function stoppedToFire(w: World, u: Unit) {
  const q = u.ai.toFire as { s: Soldier; t: Unit; high: boolean }[];
  u.ai.toFire = q.filter(e => {
    if (!e.s.alive || u.isRouting || u.inMelee || u.charging) return false;
    if (w.time - e.s.haltT! < 0.5) return true;
    showShot(w, u, e.s, e.t, e.high, 1.1); return false;
  });
  if (!u.ai.toFire.length) u.ai.toFire = undefined;
}

export function updateFire(w: World, u: Unit, dt: number) {
  const fa = u.firearm;
  u.volleyTimer += dt;
  if (u.ai.toFire) stoppedToFire(w, u);
  if (!fa || u.fireMode === 'hold' || u.isRouting || w.locked(u) || u.charging) return;
  if (u.ammo <= 0) { u.status = 'Out of ammunition!'; return; }
  // formed bodies halt to fire; tribesmen and skirmishers fire as they go, one man here and there stopping for his shot
  const free = u.def.category === 'infantry' && (u.def.discipline === 'irregular' || u.formation === 'skirmish') && u.formation !== 'column';
  if (u.speedNow > 0.4 && !free) return;
  const t = u.fireTarget;
  const range = validFireTarget(w, u, t, reachOf(u));
  const high = !!t && range >= 0 && highFire(u, t, range);
  if (range >= 0 && range > fa.maxRangeM && !high) return;
  if (range < 0 || !t) {
    if (t && !t.removed && t.alive > 0) { const m = w.fireMask(u, t); if (m.v > 0.8 && m.by) u.status = `Fire masked by ${m.by.short}`; }
    return;
  }
  const mask = w.fireMask(u, t).v;
  let mode = u.fireMode;
  if (mode === 'volley' && !u.canVolley) mode = 'independent';
  // under a charge, drilled troops open rapid fire at close range
  const charged = t.charging && t.order.target === u && range < 250;
  if (charged && mode === 'volley') mode = 'atWill';
  // beyond effective range, only volleys are delivered (by regulations); others hold
  if (range > fa.effectiveRangeM * 1.6 && mode !== 'volley' && !high) return;
  const arm = high ? FIREARMS.jezail : fa;
  if (high) mode = 'independent';
  const rates = arm.battleRpm[mode as 'volley' | 'independent' | 'atWill'];
  const k = clamp((range - 120) / (fa.effectiveRangeM * 1.5), 0, 1);
  let rpm = Math.min(arm.mechanicalRpm, lerp(rates[1], rates[0], k));
  rpm *= w.scenario.tempo ?? 1;
  rpm *= 1 - (u.suppression / 100) * 0.5;
  rpm *= 1 - Math.max(0, u.fatigue - 50) / 100 * 0.4;
  if (u.state === 'wavering' && mode !== 'volley') rpm *= 1.1;
  let men = 0;
  // swordsmen carry no firearm: only the men with guns fire
  // a man on the move has to stop first, so he gets off fewer shots than one standing, fewer still at a run
  const go = !free ? 0 : u.speedNow > 0.3 && u.order.run ? 0.35 : 0.6;
  for (const s of u.soldiers) if (canFire(s)) men++; else if (go && armed(s)) men += go;
  men = Math.max(0, Math.round(men - busyWithHurt(u)));
  if (high) men = Math.round(men * HIGH_JEZAIL.share);
  if (men === 0) return;
  const los = w.losFraction(u, t);
  // a garrison fires only from the walls and windows facing the enemy
  const side = u.occupying ? garrisonFacing(u, t) : 1;
  const firers = Math.max(1, Math.round(men * (u.formation === 'square' && range < SQUARE_CLOSE.range ? SQUARE_CLOSE.fireFraction : u.mansWall ? 1 : u.props.fireFraction) * side * clamp(los * 1.3, 0.25, 1) * (1 - mask)));
  let shots = 0;
  if (mode === 'volley') {
    const cmd = u.commander;
    const interval = 60 / rpm + (1 - (cmd ? cmd.discipline : 0.3)) * 2;
    // the officer's words of command, timed so that 'Fire!' comes as the volley goes off (sound only)
    if (u.side === 'british' && w.phase === 'battle') {
      const lead = interval > 6 ? 4.5 : 0.8, at = interval - lead;
      if (u.volleyTimer < at && u.volleyTimer + dt >= at) w.emit({ type: 'command', x: u.cx, y: u.cy, z: u.cz, side: u.side, n: lead > 1 ? 0 : 1, seen: u.side === w.playerSide || u.spotted[w.playerSide] });
    }
    if (u.volleyTimer >= interval && u.formedFrac > 0.6 && !u.pendingFormation && u.speedNow < 0.2) { shots = firers; u.volleyTimer = 0; }
  } else {
    u.shotAccum += firers * rpm / 60 * dt;
    shots = Math.floor(u.shotAccum);
    u.shotAccum -= shots;
  }
  if (shots <= 0) { u.status = `${FIRE_MODE_NAMES[mode]}: ${t.short} (${Math.round(range)} m)`; return; }
  shots = Math.min(shots, u.ammo);
  u.ammo -= shots; u.shotsFired += shots;
  // wet powder: some locks only flash in the pan (the round is spent all the same)
  const mis = misfire(w, high ? 'jezail' : u.def.firearm, arm.loading);
  if (mis > 0) { const lost = w.rng.binomial(shots, mis); shots -= lost; u.misfires = (u.misfires ?? 0) + lost; if (shots <= 0) { u.firedT = w.time; return; } }
  if (u.ammo <= 0) w.note(u.side, 'dry', `${u.short} ran out of ammunition`, u.short);
  u.firedT = w.time;
  if (u.ammo / Math.max(1, u.ammoMax) < 0.2 && !u.ai.lowAmmoWarned && u.side === w.playerSide) { u.ai.lowAmmoWarned = true; w.message(`${u.short} is running low on ammunition`, u.side); }
  // ambush: irregulars opening fire from concealment, unseen by their target, get a telling first fire
  const ambush = !(globalThis as any).__noAmbush && u.def.discipline === 'irregular' && !u.spotted[t.side] && w.time - (u.ai.revealedT ?? -999) > 90;
  u.ai.revealedT = w.time;
  // firing over walls and from loopholes is less accurate than from a formed line (GARRISON_ACCURACY)
  const p = Math.min(0.7, hitChance(w, u, t, range, mode, arm) * (ambush ? 1.5 : 1) * (u.occupying && !u.mansWall ? GARRISON_ACCURACY : 1));
  const disc = drillEdge(u);
  const hits = w.rng.binomial(shots, Math.min(0.7, p * (1 + disc * (mode === 'volley' || charged ? DRILL.volley : DRILL.fire))));
  if (hits) t.shock += hits * DRILL.shock * disc;
  if (ambush) {
    t.shock += 4 + hits * 0.8; t.suppression = Math.min(100, t.suppression + 25);
    if (u.side === w.playerSide || t.side === w.playerSide) w.message(`Ambush! ${u.side === w.playerSide ? u.short : 'Hidden marksmen'} open fire on ${t.short}`, u.side);
  }
  const prefOff = u.def.id === 'jezailchi';
  for (let i = 0; i < hits; i++) {
    const s = pickCasualty(w, t, u.cx, u.cz, prefOff);
    if (s) { w.killSoldier(t, s, 'fire'); u.kills++; }
  }
  // suppression & shock on target
  const supp = shots * 40 / Math.max(20, t.alive) * (range < 200 ? 1.5 : 1) * (mode === 'volley' ? 1.3 : 1);
  t.suppression = Math.min(100, t.suppression + supp);
  if (mode === 'volley') t.shock += hits * 0.5;
  // smoke
  w.smoke.add(u.cx, u.cz, shots * fa.smoke);
  // visuals: muzzle flashes from firing soldiers, dust at target
  const shooters: Soldier[] = [];
  u.soldiers.forEach(s => { if (canFire(s) || (go && armed(s) && w.time - (s.haltT ?? -99) > 4)) shooters.push(s); });
  const vis = Math.min(shots, mode === 'volley' ? 70 : 10);
  for (let i = 0; i < vis; i++) {
    const s = mode === 'volley' ? shooters[Math.floor(i * shooters.length / vis)] : shooters[Math.floor(w.rng.next() * shooters.length)];
    if (!s || s.haltT === w.time) continue;
    // on the move: he stops, brings his piece up, and the shot is seen a moment later
    if (s.speed > 0.3 && s.kind !== 'rider') { s.haltT = w.time; (u.ai.toFire ??= []).push({ s, t, high }); continue; }
    showShot(w, u, s, t, high, mode === 'volley' ? 1.6 : 1.1);
  }
  if (mode === 'volley') w.emit({ type: 'volley', x: u.cx, y: u.cy, z: u.cz, n: shots, side: u.side });
  for (let i = 0; i < Math.min(shots, 8); i++) {
    const x = t.cx + (w.rng.next() - 0.5) * t.radius * 2.2, z = t.cz + (w.rng.next() - 0.5) * t.radius * 1.5;
    w.emit({ type: 'dust', x, y: w.terrain.heightAt(x, z), z, shell: 'ball' });
  }
  u.status = `${high ? 'Long jezails' : FIRE_MODE_NAMES[mode]}: ${t.short} (${Math.round(range)} m)`;
}
