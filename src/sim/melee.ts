// Close combat resolved between soldiers in physical contact (via the spatial hash),
// with unit-level modifiers: formation, flank/rear, cover, charge impetus, cohesion, morale, fatigue.
import type { World } from './world';
import type { Unit, Soldier } from './unit';
import { SQUARE_CLOSE, DRILL, drillEdge } from './formation';
import { angleDiff, clamp, yawTo } from '../core/math';
import { moraleMod, avgCover } from './combat';
import { moraleScore, giveGround } from './morale';

function quality(u: Unit, attack: boolean) {
  const base = attack ? u.melee.attack : u.melee.defence;
  return base * (0.7 + 0.6 * u.experience) * (u.cohesion / 100 * 0.5 + 0.5) * moraleMod(u) * (1 - u.fatigue / 250);
}

/** 0 front, 1 flank, 2 rear: where attacker A strikes defender B */
function relation(a: Unit, b: Unit): number {
  if (b.formation === 'square') return 0;
  const rel = Math.abs(angleDiff(b.occupying ? b.ai.occYaw ?? b.facing : b.facing, yawTo(a.cx - b.cx, a.cz - b.cz)));
  return rel > 2.1 ? 2 : rel > 1.05 ? 1 : 0;
}

/** drilled men with a wall between them and the men coming at them (owner, 2026-12-23: a wall should be worth holding) */
function heldWall(w: World, a: Unit, b: Unit): boolean {
  if (!b.mansWall && !(b.def.category === 'infantry' && drillEdge(b) > 0 && b.formation === 'line' && b.speedNow < 0.3)) return false;
  const yaw = yawTo(a.cx - b.cx, a.cz - b.cz), dx = Math.sin(yaw), dz = Math.cos(yaw);
  let n = 0, k = 0;
  for (let i = 0; i < b.soldiers.length; i += 5) { const s = b.soldiers[i]; if (s.alive) { n++; if (w.terrain.shieldFrom(s.x, s.z, dx, dz) > 0.3) k++; } }
  return k > n * 0.35; // (in a line of two ranks, most of the front one)
}

/**
 * The charge decided before contact (2026-12-08 review): most rushes were settled in the last 60 m. Either the rush
 * was shot to a standstill and turned back, or the men it was coming at gave way before the blades reached them
 * (Jacob's Rifles at Maiwand). Both sides take a test once as the gap closes to 60 m.
 */
function chargeTest(w: World, u: Unit) {
  const tg: Unit | null = u.order.target;
  if (!tg || tg.removed || tg.alive === 0 || tg.isRouting || u.inMelee || tg.inMelee) return;
  if (u.ai.ctTarget === tg && w.time - u.ai.ctT < 30) return;
  // the gap between the leading men and the part of the enemy they are making for
  const aim = u.ai.npTg === tg && u.ai.np ? u.ai.np : { x: tg.cx, z: tg.cz };
  if (Math.hypot(aim.x - u.cx, aim.z - u.cz) > 60 + u.radius * 2) return;
  let gap = Infinity;
  for (let i = 0; i < u.soldiers.length; i += 2) { const s = u.soldiers[i]; if (s.alive) gap = Math.min(gap, Math.hypot(s.x - aim.x, s.z - aim.z)); }
  if (gap > 60) return;
  u.ai.ctTarget = tg; u.ai.ctT = w.time;
  const fv = u.def.fervour ?? 0;
  const seen = u.side === w.playerSide || tg.side === w.playerSide;
  // the rush: shaken by what it has lost on the way in (losses of the last 20 s or so)
  const hurt = Math.min(0.45, u.recentLoss / Math.max(10, u.alive) * 4);
  const pa = clamp(0.5 + (moraleScore(u) - 50) / 40 + 0.25 * fv + (u.def.discipline === 'regular' ? 0.1 : 0) - hurt
    - (tg.formedFrac > 0.6 && tg.speedNow < 0.3 ? DRILL.rush * drillEdge(tg) : 0) - (heldWall(w, u, tg) ? 0.15 : 0), 0.05, 0.98);
  if (!w.rng.chance(pa)) {
    u.charging = false; u.shock += 12; u.ai.cool = w.time; u.ai.falterT = w.time;
    const q = u.queue; u.orderHalt(); u.queue = q;
    if (seen) w.message(u.side === w.playerSide ? `${u.short}'s charge falters short of ${tg.short}` : `The rush on ${tg.short} falters`, tg.side);
    w.note(u.side, 'falter', `${u.short}'s charge on ${tg.short} faltered`, u.short);
    return;
  }
  // the men charged: a formed, steady line of drilled men stands; men caught in flank, outnumbered or already
  // shaken may go before the enemy reaches them
  const rel = relation(u, tg);
  const formed = tg.def.discipline === 'regular' && (tg.formation === 'line' || tg.formation === 'square' || tg.mansWall) && tg.formedFrac > 0.6 && tg.speedNow < 0.3;
  let pd = 0.55 + (moraleScore(tg) - 50) / 35 + (formed ? 0.15 : 0) + (avgCover(w, tg) > 0.4 ? 0.1 : 0)
    - (rel === 1 ? 0.25 : rel === 2 ? 0.45 : 0) - (u.alive > tg.alive * 2 ? 0.15 : 0);
  if (u.def.category === 'cavalry' && tg.def.category !== 'cavalry') pd += tg.formation === 'square' ? 0.4 : -0.15;
  if (w.strongpoint(tg)) pd += 0.4;
  if (!w.rng.chance(clamp(pd - 0.08, 0.03, 0.98))) {
    // (2026-12-22, owner: melee should be a shock that decides, not a slog) the men charged go back before contact
    tg.shock += 26;
    if (!giveGround(w, tg, 120, 'gives ground before the charge')) tg.shock += 6;
    if (seen) w.message(tg.side === w.playerSide ? `${tg.short} gives way before the charge!` : `${tg.short} gives way before the charge`, u.side);
    w.note(tg.side, 'gaveway', `${tg.short} gave way before ${u.short}'s charge`, tg.short);
  }
}

export function updateMelee(w: World, dt: number) {
  if (w.tick % 6 === 3) for (const u of w.units) if (u.charging && !u.removed && u.alive > 0) chargeTest(w, u);
  for (const u of w.units) { u.contacts = 0; for (const s of u.soldiers) s.engaged = false; }
  const ents = w.hash.entries;
  for (const e of ents) {
    const { u, s } = e;
    if (!s.alive || u.removed || s.climb) continue;
    const reach = s.kind === 'rider' ? 2.6 : 2.0;
    let opp: Soldier | null = null, oppU: Unit | null = null, bd = Infinity;
    w.hash.query(s.x, s.z, reach, (o, d2) => {
      if (o.u.side === u.side || !o.s.alive || o.u.removed || d2 >= bd) return;
      bd = d2; opp = o.s; oppU = o.u;
    });
    if (!opp || !oppU || w.terrain.highWallBetween(s.x, s.z, (opp as Soldier).x, (opp as Soldier).z)) continue; // (nobody strikes through a high wall)
    const o: Soldier = opp, ou: Unit = oppU;
    s.engaged = true; u.contacts++;
    u.ai.meleeOpp = ou; u.ai.meleeA = (u.ai.meleeA ?? 0) + 1;
    // cavalry impact
    if (s.kind === 'rider' && u.charging && !s.impactDone && s.speed > 4.5) { cavalryImpact(w, u, s, ou, o); continue; }
    if (u.isRouting) continue; // routing men only try to escape
    let a = quality(u, true), d = quality(ou, false);
    const rel = relation(u, ou);
    if (rel === 1) a *= 1.35; else if (rel === 2) a *= 1.7;
    if (!ou.isRouting && ou.def.discipline === 'regular' && (ou.formation === 'line' || ou.formation === 'square' || ou.mansWall) && ou.speedNow < 0.3 && (ou.formedFrac > 0.6 || ou.mansWall)) d *= ou.formation === 'square' ? SQUARE_CLOSE.defence : 1.25;
    if (!u.isRouting) a *= 1 + DRILL.melee * 0.5 * drillEdge(u);
    if (!ou.isRouting) d *= 1 + DRILL.melee * drillEdge(ou);
    if (w.terrain.coverAt(o.x, o.z) > 0.5) a *= 0.75;
    // charge impetus (2026-11-18 review): on foot the wild rush of irregulars hits hardest; mounted, the
    // drilled knee-to-knee charge of regular cavalry outweighs the looser charge of irregular horse
    // (a rush loses its impetus getting over a wall that is held)
    const yo = yawTo(s.x - o.x, s.z - o.z), atWall = (ou.mansWall || (drillEdge(ou) > 0 && ou.formation === 'line' && ou.speedNow < 0.3 && ou.def.category === 'infantry' && !ou.isRouting)) && w.terrain.shieldFrom(o.x, o.z, Math.sin(yo), Math.cos(yo)) > 0.3;
    if (u.charging && u.chargeT < 5 && !atWall) a *= u.def.category === 'cavalry' ? (u.def.discipline === 'regular' ? 1.35 : 1.2) : (u.def.discipline === 'irregular' ? 1.45 : 1.2);
    if (atWall) d *= 1.3;
    if (w.strongpoint(ou)) d *= 2;
    const dh = w.terrain.heightAt(s.x, s.z) - w.terrain.heightAt(o.x, o.z);
    if (dh < -1.5) a *= 0.85; else if (dh > 1.5) a *= 1.1;
    if (ou.isRouting) d *= 0.25;
    if (s.kind === 'rider' && o.kind === 'man') a *= 1.1;
    // a horseman brought to a stand among men on foot is pulled from the saddle or his horse cut down
    // (owner, 2026-12-09: a squadron surrounded by seven bands came off too lightly)
    if (o.kind === 'rider' && s.kind === 'man' && o.speed < 3) a *= 1.4;
    // a swordsman cuts harder than a man swinging a firearm; his shield helps a little in defence
    // (men on foot only: every horseman fought with the sword, so it gives riders no edge over each other)
    if (s.sword && s.kind !== 'rider') a *= 1.3;
    if (o.sword && o.kind !== 'rider') d *= 1.1;
    const pk = 0.34 * (a / (a + d)) * dt; // 0.47 before 2026-12-22: clashes are shorter and end in a recoil (pushTest)
    if (w.rng.chance(pk)) {
      w.killSoldier(ou, o, 'melee'); u.kills++;
      if (rel > 0) ou.shock += 0.6;
    }
  }
  for (const u of w.units) {
    const was = u.inMelee;
    u.inMelee = u.contacts > 0;
    if (u.inMelee) { u.meleeT += dt; /* (no message: fewer messages, owner 2026-12-08) */ }
    else u.meleeT = 0;
    if (u.charging) {
      if ((u.inMelee && u.meleeT > 2.5) || (!u.inMelee && u.chargeT > 14)) u.charging = false;
    }
    if (!u.charging) for (const s of u.soldiers) s.impactDone = false;
    if (u.inMelee && u.meleeT > 10 && w.tick % 30 === u.id % 30) pushTest(w, u);
    if (!u.inMelee) u.ai.meleeA = 0;
    if (u.inMelee && u.meleeT > 0.2 && u.meleeT < 0.25) w.emit({ type: 'melee', x: u.cx, y: u.cy, z: u.cz, side: u.side });
  }
}

/**
 * Close combat seldom lasted (2026-12-22, owner): after some seconds of it the side getting the worse of the press
 * gives ground ~50 m with a jolt, and the fight breaks off till one side comes on again. Weighed once a second:
 * men in contact × their quality × morale; a clearly weaker side (under 0.8 of the other) recoils, and a body that
 * has been at it for 25 s recoils at under 0.95.
 */
function pushTest(w: World, u: Unit) {
  const o: Unit | undefined = u.ai.meleeOpp;
  if (!o || o.removed || o.alive === 0 || o.isRouting || !o.inMelee || u.isRouting) return;
  const mine = (u.ai.meleeA ?? 0) * quality(u, false) * clamp(moraleScore(u) / 60, 0.3, 1.3);
  const theirs = (o.ai.meleeA ?? 0) * quality(o, false) * clamp(moraleScore(o) / 60, 0.3, 1.3);
  u.ai.meleeA = 0;
  if (theirs <= 0) return;
  const r = mine / theirs;
  if (r >= (u.meleeT > 25 ? 0.95 : 0.8)) return;
  if (u.occupying || (u.opTag === 'garrison' && u.occupying)) return; // a garrison fights it out at its walls
  u.shock += 6; u.ai.giveT = -999;
  if (giveGround(w, u, 55, 'is pressed back', true)) w.note(u.side, 'pressed', `${u.short} was pressed back by ${o.short}`, u.short);
}

function cavalryImpact(w: World, a: Unit, s: Soldier, b: Unit, o: Soldier) {
  s.impactDone = true;
  const rel = relation(a, b);
  let vuln = b.props.cavVuln;
  if (b.formation !== 'square') { if (rel === 1) vuln = Math.max(vuln, 0.6); if (rel === 2) vuln = Math.max(vuln, 0.75); }
  if (b.isRouting) vuln = 0.85;
  if (b.state === 'wavering') vuln *= 1.4;
  if (b.cohesion < 50) vuln *= 1.25;
  if (b.speedNow > 0.5) vuln *= 1.2;
  if (b.formation === 'square' && b.formedFrac < 0.7) vuln = Math.max(vuln, 0.35); // caught forming
  // cavalry against cavalry (2026-11-18 review): horsemen caught standing are badly placed; a charge met by a
  // counter-charge is an even clash with the same risk to both sides
  const cavVsCav = b.def.category === 'cavalry' && b.formation !== 'square';
  const counter = cavVsCav && b.charging && !b.isRouting;
  if (cavVsCav && !b.isRouting) vuln = counter ? 0.4 : Math.max(vuln, 0.6);
  const inCover = w.terrain.coverAt(o.x, o.z) > 0.5;
  if (inCover) vuln *= 0.4;
  vuln = clamp(vuln, 0.03, 0.9);
  const speedF = clamp(s.speed / 9, 0.45, 1.2);
  // drilled cavalry strike together; a lance tells on the first shock only
  const impetus = a.def.discipline === 'regular' ? 1.1 : 1.0;
  const pk = 0.45 * vuln * speedF * (0.7 + 0.6 * a.experience) * impetus * (a.def.lance ? 1.15 : 1);
  // each man cut down shakes the rest (0.6 a man: at 1.2 a band lost half its confidence to one charge, owner 2026-12-09)
  if (w.rng.chance(pk)) { w.killSoldier(b, o, 'charge'); a.kills++; b.shock += 0.6; }
  // risk to the horseman
  let pr = 0.04;
  if (counter) pr = 0.45 * 0.4 * clamp(o.speed / 9, 0.45, 1.2) * (0.7 + 0.6 * b.experience) * (b.def.discipline === 'regular' ? 1.1 : 1) * (b.def.lance ? 1.15 : 1);
  else if (!b.isRouting && b.state !== 'wavering' && !cavVsCav) {
    if (b.formation === 'square' && b.formedFrac >= 0.7) pr = 0.3;
    else if (rel === 0 && b.formedFrac > 0.7 && b.def.discipline === 'regular' && b.speedNow < 0.3) pr = 0.12;
  }
  if (inCover) pr += 0.08;
  if (w.rng.chance(pr)) { w.killSoldier(a, s, counter ? 'charge' : 'bayonet'); b.kills++; }
  if (b.formation === 'square' && b.formedFrac >= 0.7) { a.cohesion = Math.max(0, a.cohesion - 0.8); a.shock += 0.15; }
  // one-time shock on the unit charged
  if (!b.ai.chargedAt || w.time - b.ai.chargedAt > 6) {
    b.ai.chargedAt = w.time;
    b.shock += b.formation === 'square' ? 1 : rel === 0 ? 5 : 9;
    if (b.side === w.playerSide || a.side === w.playerSide) w.emit({ type: 'charge', x: b.cx, y: b.cy, z: b.cz, side: a.side, big: true });
  }
}
