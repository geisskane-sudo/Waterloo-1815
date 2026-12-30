// Morale: confidence, cohesion, fatigue, suppression, leadership → Steady/Shaken/Wavering/Broken/Routing.
import { coldFatigue } from './conditions';
import type { World } from './world';
import type { Unit, Soldier } from './unit';
import { SQUARE_CLOSE } from './formation';
import { angleDiff, clamp, yawTo } from '../core/math';
import { avgCover } from './combat';
import { heatOf } from './rear';
import { checkStandardTaken } from './standards';

export function onSoldierKilled(w: World, u: Unit, s: Soldier, cause: string) {
  const perMan = 100 / Math.max(30, u.startMen);
  // Indian companies had few British officers and felt the loss of each the more (interpretation)
  const few = INDIAN.has(u.def.id) ? 1.3 : 1;
  u.shock += perMan * 1.1 * (1 - 0.4 * u.experience);
  if (s.officer >= 0) {
    const o = u.officers[s.officer];
    o.alive = false;
    u.officerLostT = w.time;
    const wasCmd = u.officers.findIndex(x => x.alive) > s.officer || s.officer === 0;
    u.shock += o.role === 'commander' || wasCmd ? 14 * few : 7 * few;
    u.leadership = u.computeLeadership();
    const visible = u.side === w.playerSide;
    // the enemy's officers fall unremarked (owner, 2026-12-08: the player knew too much)
    if (visible) w.message(`${o.rank} ${o.name} (${u.short}) has fallen${cause === 'fire' ? '' : ' – ' + cause}`, u.side);
    w.note(u.side, 'officer', `${o.rank} ${o.name} (${u.short}) fell`, u.short);
    if (!u.officers.some(x => x.alive)) {
      if (u.fireMode === 'volley') u.fireMode = 'independent';
      if (visible) w.message(`${u.short} has lost all its officers`, u.side);
    }
    if (u.def.category === 'hq' && o.role === 'commander') {
      if (u.side === w.playerSide) w.message(u.side === 'british' ? 'The brigade commander has fallen!' : 'The French commander has fallen!', u.side);
      w.note(u.side, 'commander', u.side === 'british' ? 'The brigade commander fell' : 'The French commander fell');
      for (const f of w.units) if (f.side === u.side) f.shock += 12;
    }
  }
  w.emit({ type: 'death', x: s.x, y: 0, z: s.z, side: u.side });
}

/** a wavering body not locked in close combat falls back 100–160 m from the nearest enemy and faces him again,
 *  rather than standing to be shot to pieces (once in 45 s; not garrisons at their walls, guns or the HQ) */
export function giveGround(w: World, u: Unit, dist = 140, why = 'falls back to re-form', force = false) {
  if ((u.inMelee && !force) || u.isRouting || u.art || u.def.category === 'hq' || u.def.baggage || u.occupying) return false;
  if (w.time - (u.ai.giveT ?? -999) < 45) return false;
  let foe: Unit | null = null, bd = 350;
  for (const o of w.units) if (o.side !== u.side && !o.removed && o.alive > 0 && !o.isRouting) { const d = Math.hypot(o.cx - u.cx, o.cz - u.cz); if (d < bd) { bd = d; foe = o; } }
  if (!foe) return false;
  let dx = u.cx - foe.cx, dz = u.cz - foe.cz; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
  const r = w.rear(u.side); dx = dx * 0.6 + r.x * 0.4; dz = dz * 0.6 + r.z * 0.4; const L2 = Math.hypot(dx, dz) || 1; dx /= L2; dz /= L2;
  const p = w.pf.nearestPassable(u.cx + dx * dist, u.cz + dz * dist, u.def.mobility);
  u.ai.giveT = w.time; u.ai.retireT = w.time + 30;
  u.orderMove(p.x, p.z, yawTo(foe.cx - p.x, foe.cz - p.z), false);
  if (u.side === w.playerSide || u.spotted[w.playerSide]) w.message(`${u.short} ${why}`, u.side);
  if (!force) w.note(u.side, 'fellback', `${u.short} fell back to re-form`, u.short, [...u.moraleReasons]);
  return true;
}

/** bands of tribesmen rushing together keep one another going (owner, 2026-12-23): with two other bands going in within
 *  450 m, a shock tells half as much; with one, three quarters. A band by itself is stopped as before. */
export function rushingTogether(w: World, u: Unit): number {
  const in_ = (o: Unit) => o.def.discipline === 'irregular' && o.def.category === 'infantry' && o.order.type === 'attack' && o.order.charge && !o.isRouting;
  if (!in_(u)) return 1;
  let n = 0;
  for (const o of w.units) if (o !== u && o.side === u.side && !o.removed && o.alive >= 20 && in_(o) && Math.hypot(o.cx - u.cx, o.cz - u.cz) < 450) n++;
  return n >= 2 ? 0.5 : n ? 0.75 : 1;
}

const INDIAN = new Set<string>();

/** share (0–1) of a unit's men with a living officer within 22 m: his own, or a neighbour's or the staff (owner,
 *  2026-12-25: officers steady the men near them, and can fall). Reckoned once a second. */
export function officerReach(w: World, u: Unit): number {
  if (w.time - (u.ai.reachT ?? -9) < 1) return u.ai.reach;
  const offs: Soldier[] = [];
  for (const o of w.units) {
    if (o.side !== u.side || o.removed || o.isRouting || (o !== u && Math.hypot(o.cx - u.cx, o.cz - u.cz) > o.radius + u.radius + 22)) continue;
    for (const s of o.soldiers) if (s.alive && s.officer >= 0) offs.push(s);
  }
  let n = 0, k = 0;
  if (offs.length) for (let i = 0; i < u.soldiers.length; i += 6) { const s = u.soldiers[i]; if (!s.alive || s.kind === 'gun') continue; n++; if (offs.some(o => (o.x - s.x) ** 2 + (o.z - s.z) ** 2 < 484)) k++; }
  u.ai.reachT = w.time; return (u.ai.reach = n ? k / n : offs.length ? 1 : 0);
}

export function moraleScore(u: Unit) {
  return u.confidence - u.suppression * 0.22 * (1 - (u.def.fervour ?? 0) * 0.7) - Math.max(0, u.fatigue - 55) * 0.35 - (100 - u.cohesion) * 0.12 + (u.leadership - 0.5) * 8;
}

export function updateMorale(w: World, u: Unit, dt: number) {
  if (u.alive === 0) {
    if (!u.removed) {
      checkStandardTaken(w, u);
      u.removed = true;
      if (u.side === w.playerSide || u.spotted[w.playerSide]) w.message(`${u.short} has been destroyed`, u.side);
      w.note(u.side, 'destroyed', `${u.short} was destroyed`, u.short);
    }
    return;
  }
  u.recentLoss *= Math.exp(-dt / 20);
  const reach = officerReach(w, u);
  u.suppression *= Math.exp(-dt * (0.075 + 0.03 * reach)); // an officer gets those near him up again; pinned men take longer to get up and fire again

  // fatigue
  const moving = u.speedNow > 0.25;
  let df = 0;
  if (u.charging) df += 1.0;
  else if (moving && (u.order.run || u.isRouting)) df += u.def.category === 'cavalry' ? 0.25 : 0.4;
  else if (moving) {
    const ahead = w.terrain.heightAt(u.ax + Math.sin(u.facing) * 4, u.az + Math.cos(u.facing) * 4) - w.terrain.heightAt(u.ax, u.az);
    df += 0.015 + Math.max(0, ahead / 4) * 0.45 * (1 - 0.5 * u.def.terrainFamiliarity);
  } else if (w.time - u.firedT > 10 || u.firedT > w.time) df -= 0.1; // (0.25 before 2026-12-25; men in action get no rest)
  if (u.inMelee) df += 1.1;
  // British regular infantry carried some 50 lb of kit, ammunition and water; tribesmen went light
  if (df > 0 && u.side === 'british' && u.def.category === 'infantry' && u.def.mobility === 'foot') df *= 1.15;
  const dry = heatOf(w) ? u.thirst / 100 : 0;
  if (df > 0) df *= coldFatigue(w) * (1 + heatOf(w) * 0.1 + dry * 0.5); else df *= 1 - dry * 0.8;
  // a quarter of all exertion stays in the legs for the day
  if (df > 0) u.wear = Math.min(40, u.wear + df * dt * 0.25);
  u.fatigue = clamp(u.fatigue + df * dt, u.wear, 100);

  // cohesion
  let ct = u.formedFrac * 100 - (u.inMelee ? 30 : 0) - Math.max(0, u.fatigue - 60) * 0.5 - u.suppression * 0.2;
  if (u.pendingFormation) ct -= 15;
  if (u.def.discipline === 'irregular') ct = Math.max(ct, 55);
  if (u.isRouting) ct = 5;
  const rateUp = 4 * u.props.cohesion * (0.5 + u.def.drill), rateDn = 9;
  u.cohesion += clamp(ct - u.cohesion, -rateDn * dt, rateUp * dt);
  u.cohesion = clamp(u.cohesion, 0, 100);

  // confidence: officers close by take some of the shock out of a blow
  if (u.shock > 0) { u.shock *= 1.08 - 0.2 * reach * u.leadership; u.strain += u.shock * 0.12 * (1 - 0.6 * (u.def.fervour ?? 0)) * (1.3 - 0.5 * u.experience); }
  u.confidence -= u.shock * (u.shock > 0 ? rushingTogether(w, u) : 1); u.shock = 0;
  if (u.inMelee) u.strain += 0.12 * dt; else if (u.suppression > 40) u.strain += 0.03 * dt;
  if (u.state === 'broken') {
    u.brokenT += dt;
    if (u.brokenT > 1.5) { u.state = 'routing'; u.ai.needPath = true; u.recomputeSlots(); }
  }
  if (u.isRouting) { u.morale = moraleScore(u); return; }
  const lossFrac = 1 - u.alive / Math.max(1, u.startMen);
  let target = u.def.baseConfidence + u.experience * 8 + (u.leadership - 0.5) * 20 - lossFrac * 55;
  let standard = u.hasStandard, friends = 0, routers = 0, flank = false, cavThreat = false, enemyRouting = false;
  // men on each side close by: a band among many friends fears a few horsemen less; horse beset by a crowd on foot fears it
  let ownNear = u.alive, cavNear = 0, footNear = 0;
  let nearestEnemyY = Infinity;
  for (const o of w.units) {
    if (o === u || o.removed || o.alive === 0) continue;
    const d = Math.hypot(o.cx - u.cx, o.cz - u.cz);
    if (o.side === u.side) {
      if (d < 220 && o.def.category === 'hq' && !o.isRouting) target += 8;
      if (d < 200 && !o.isRouting) friends++;
      if (d < 150 && !o.isRouting) ownNear += o.alive;
      if (d < 150 && o.hasStandard && !o.isRouting) standard = true;
      // friends running: only those this unit can see (owner, 2026-12-09: one rout no longer topples a whole crowd)
      if (d < 250 && o.isRouting && (d < 60 || w.losFraction(u, o) > 0.1)) routers++;
    } else {
      if (o.isRouting) { if (d < 300) enemyRouting = true; continue; }
      if (d < 220 && o.def.category === 'cavalry') cavNear += o.alive;
      if (d < 80 && o.def.category !== 'cavalry' && !o.art) footNear += o.alive;
      if (d < 400) nearestEnemyY = Math.min(nearestEnemyY, o.cy);
      if (d < 160 && u.formation !== 'square') {
        const rel = Math.abs(angleDiff(u.facing, yawTo(o.cx - u.cx, o.cz - u.cz)));
        if (rel > 1.25 && (o.spotted[u.side])) flank = true;
      }
      // horse near enough to charge (owner, 2026-12-08: men on a hilltop felt it from cavalry they could not see):
      // this unit must see the horsemen, and they must be able to ride to it (same ground for horses, and not
      // far below up a steep slope)
      if (!cavThreat && o.def.category === 'cavalry' && d < 220 && u.def.category !== 'cavalry' && u.formation !== 'square' && o.spotted[u.side]
        && u.cy - o.cy < Math.max(25, d * 0.35) && w.pf.connected(o.cx, o.cz, u.cx, u.cz, 'mounted') && w.losFraction(u, o) > 0.1) cavThreat = true;
    }
  }
  // readable reasons for the state (consumed by the interface)
  const reasons: string[] = [];
  if (flank) reasons.push('flanked');
  if (cavThreat) reasons.push('cavalry');
  if (w.time - u.lastShellT < 20) reasons.push('shelled');
  if (w.time - u.officerLostT < 40) reasons.push('officer');
  if (u.firearm && !u.art && u.ammo / Math.max(1, u.ammoMax) < 0.2) reasons.push(u.ammo <= 0 ? 'noammo' : 'lowammo');
  if (lossFrac > 0.3) reasons.push('losses');
  if (routers > 0) reasons.push('routers');
  if (u.suppression > 50) reasons.push('suppressed');
  if (u.fatigue > 70) reasons.push('exhausted');
  if (u.strain > 40) reasons.push('strained');
  if (dry > 0.6) reasons.push('thirst');
  if (u.inMelee) reasons.push('melee');
  if (!u.officers.some(o => o.alive)) reasons.push('noofficers');
  u.moraleReasons = reasons;
  target += Math.min(6, friends * 2) - Math.min(14, routers * 7);
  // men steady round a standard (their own, or a friend's close by)
  if (standard) target += 5;
  if (u.formation === 'square' && u.formedFrac > 0.6) target += SQUARE_CLOSE.steady;
  if (w.strongpoint(u)) target += 12; // walls about them, and nowhere better to go
  // fervour (ghazis): losses, flanking and fire count for less while they are still advancing
  const fv = u.def.fervour ?? 0;
  if (fv) target += lossFrac * 55 * fv * 0.6;
  if (flank) target -= 10 * (1 - fv);
  if (cavThreat) target -= (u.formation === 'skirmish' || u.formation === 'extended' || u.formation === 'limbered' ? 14 : 6) * (ownNear >= 3 * cavNear ? 0.5 : 1);
  if (dry > 0.5) target -= (dry - 0.5) * 16;
  // men lying hurt among them
  target -= Math.min(4, (u.ai.hurtNear ?? 0) * 0.3);
  // horse locked in a melee among far more men on foot
  if (u.def.category === 'cavalry' && u.inMelee && footNear > 3 * u.alive) target -= 10;
  if (enemyRouting) target += 5;
  if (nearestEnemyY !== Infinity && u.cy - nearestEnemyY > 25) target += 5;
  if (avgCover(w, u) > 0.4) target += 6;
  // a besieged garrison at its walls fights it out: there was no surrender to the tribes (scenarios)
  if ((u.opTag === 'garrison' || u.opTag === 'outpost') && u.occupying) target += 18;
  if (u.ammo <= 0 && u.firearm && !u.art) target -= 8;
  // nerve: worn down by the fighting, it comes back only out of it, over many minutes
  if (nearestEnemyY === Infinity && w.time - u.lastHitT > 45 && !u.inMelee) u.strain -= 0.012 * (0.6 + 0.8 * u.leadership) * dt;
  u.strain = clamp(u.strain, 0, 100);
  target -= u.strain * 0.2;
  // the men within sound of an officer's voice stand better than those with none by
  target += (reach - 0.6) * 5;
  const up = target > u.confidence;
  u.confidence += (target - u.confidence) * dt * (up ? 0.02 * (0.5 + u.leadership) : 0.05);
  u.confidence = clamp(u.confidence, 0, 100);

  const score = moraleScore(u);
  u.morale = score;
  const prev = u.state;
  // a freshly rallied unit gets a short grace period unless it takes new losses
  if (u.ai.rallyT !== undefined && w.time - u.ai.rallyT < 20 && w.time - u.lastHitT > 3) { u.state = score >= 45 ? 'shaken' : 'wavering'; return; }
  // a unit breaks only when its morale stays below the mark (6 s) or falls far below it; till then it wavers
  // and gives ground (owner, 2026-12-22: units melted too quickly)
  u.ai.lowT = score < 30 ? (u.ai.lowT ?? 0) + dt : Math.max(0, (u.ai.lowT ?? 0) - dt * 2);
  if (score >= 60) u.state = 'steady';
  else if (score >= 45) u.state = prev === 'steady' && score > 57 ? 'steady' : 'shaken';
  else if (score >= 30 || (u.ai.lowT < 6 && score >= 18 && !u.inMelee)) { u.state = 'wavering'; giveGround(w, u); }
  else {
    u.state = 'broken'; u.brokenT = 0; u.routCount++; u.routT = 0;
    u.charging = false; u.pendingFormation = null;
    u.order.type = 'idle';
    checkStandardTaken(w, u);
    const visible = u.side === w.playerSide || u.spotted[w.playerSide];
    u.strain += 12;
    if (visible) w.message(`${u.short} has broken and is running!`, u.side);
    w.note(u.side, 'broke', `${u.short} broke`, u.short, [...u.moraleReasons]);
    for (const f of w.units) if (f !== u && !f.removed && f.side === u.side) { const d = Math.hypot(f.cx - u.cx, f.cz - u.cz); if (d < 220 && (d < 60 || w.losFraction(f, u) > 0.1)) f.shock += u.routCount > 1 ? 2 : 5; } // (men seen to run before shake the others less)
    for (const e of w.units) if (e.side !== u.side && Math.hypot(e.cx - u.cx, e.cz - u.cz) < 300) e.confidence = Math.min(100, e.confidence + 4);
  }
  if (prev !== u.state && u.side === w.playerSide && u.state === 'wavering') w.message(`${u.short} is wavering`, u.side);
}
