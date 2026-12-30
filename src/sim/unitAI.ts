// Unit-level autonomous behaviour (both sides): target selection, returning fire, facing threats,
// taking cover, routing, rallying. Runs every 0.5 s. The player keeps direct control of orders.
import type { World } from './world';
import type { Unit } from './unit';
import { angleDiff, yawTo, clamp } from '../core/math';
import { validFireTarget, reachOf, highFire } from './combat';

function maxRange(u: Unit) { return u.art ? u.art.maxRangeM * 1.1 : reachOf(u); }

function pickTarget(w: World, u: Unit): Unit | null {
  const range = maxRange(u);
  if (!range) return null;
  // explicit order target takes priority if it can be engaged
  const ot = u.order.type === 'attack' ? u.order.target : null;
  if (ot && validFireTarget(w, u, ot, range) >= 0) return ot;
  let best: Unit | null = null, bs = 0;
  const eff = u.art ? u.art.effectiveRangeM : u.firearm!.effectiveRangeM;
  // on their own initiative, infantry engage only within ~effective range (long-range volleys need an order)
  // (a lashkar on the heights may reach further with its long jezails: highFire)
  const autoRange = u.art ? range : u.def.firearm === 'tribal_mixed' ? range : Math.min(range, eff * 1.3);
  for (const t of w.enemiesOf(u)) {
    if (!t.spotted[u.side]) continue;
    const d = Math.hypot(t.cx - u.cx, t.cz - u.cz);
    if (d > autoRange) continue;
    const high = highFire(u, t, d);
    if (!u.art && d > eff * 1.3 && u.def.firearm === 'tribal_mixed' && !high) continue;
    const inArc = Math.abs(angleDiff(u.facing, yawTo(t.cx - u.cx, t.cz - u.cz))) <= u.props.arc + 0.15;
    const los = w.losFraction(u, t);
    if (los < 0.12) continue;
    let s = (1 / (d + 60)) * (inArc ? 1 : 0.15) * (0.5 + los);
    if (d > eff * 1.6 && !(u.fireMode === 'volley' || u.art || high)) s *= 0.05;
    if (t.charging && t.order.target === u) s *= 4;
    if (t.def.category === 'cavalry' && d < 400) s *= 1.6;
    if (t.isRouting) s *= 0.4;
    if (u.def.id === 'jezailchi' && (t.art || t.def.category === 'hq')) s *= 2.5;
    if (u.art) s *= t.formation === 'column' || t.formation === 'square' || t.formation === 'line' ? 1.5 : t.formation === 'skirmish' ? 0.5 : 1;
    // counter-battery: guns that are firing give themselves away and are the main threat to our own
    if (!(globalThis as any).__noCB && u.art && t.art && t.firedT <= w.time && w.time - t.firedT < 20 && d < u.art.effectiveRangeM * 1.15) s *= 2;
    // ghazis coming on are the first priority of every rifle
    if (t.def.fervour && t.charging && d < 400) s *= 1.5;
    if (t === u.fireTarget) s *= 1.3; // stickiness
    if (s > bs) { bs = s; best = t; }
  }
  return best;
}

export function updateUnitAI(w: World, u: Unit) {
  if (u.alive === 0) return;
  if (u.ai.stranded || u.ai.asleep) { u.fireTarget = null; return; }
  if (u.isRouting) { routing(w, u); return; }

  u.fireTarget = pickTarget(w, u);

  // stance: regular infantry kneel when halted and engaged; irregulars crouch in cover
  const halted = u.speedNow < 0.2 && !u.inMelee && !u.charging && !u.pendingFormation;
  // a target seen within the last 12 s still counts: two kneeling lines can lose sight of each other for a
  // moment (a kneeling man is a lower mark), and without this memory they stood up and knelt again every
  // second or two (owner's video, 2026-11-18)
  if (u.fireTarget) u.ai.tgtT = w.time;
  const underFire = w.time - u.lastHitT < 25 || (w.time - (u.ai.tgtT ?? -99) < 12 && u.fireMode !== 'hold');
  const kneelForm = u.formation === 'line' || u.formation === 'extended' || u.formation === 'skirmish';
  const want = u.def.category === 'infantry' && halted && kneelForm && underFire;
  // and once down or up, they stay so for at least 8 s unless they move off
  const was = !!u.ai.kneeling;
  const kneel = !halted ? false : want !== was && w.time - (u.ai.kneelT ?? -99) < 8 ? was : want;
  if (kneel !== was) { u.ai.kneeling = kneel; u.ai.kneelT = w.time; }
  for (const s of u.soldiers) if (s.officer < 0) s.kneel = kneel && s.alive;

  // react to immediate threats when idle: wheel to face the nearest dangerous enemy
  if (u.order.type === 'idle' && !u.holdGround && !u.inMelee && !u.art) {
    let threat: Unit | null = null, td = Infinity;
    for (const t of w.enemiesOf(u)) {
      if (!t.spotted[u.side] || t.isRouting) continue;
      const d = Math.hypot(t.cx - u.cx, t.cz - u.cz);
      const danger = t.charging && t.order.target === u ? d * 0.3 : d;
      if (danger < td && d < (u.firearm ? u.firearm.effectiveRangeM * 1.4 : 250)) { td = danger; threat = t; }
    }
    // a column is a march formation and does not wheel by itself (its tail would swing about and never
    // settle); others wheel at most every few seconds so a moving threat cannot keep a unit unformed
    if (threat && u.formation !== 'square' && u.formation !== 'column' && w.time - (u.ai.wheelT ?? -99) > 6) {
      const yaw = yawTo(threat.cx - u.cx, threat.cz - u.cz);
      if (Math.abs(angleDiff(u.facing, yaw)) > u.props.arc * 0.8) { u.order.facing = yaw; u.ai.wheelT = w.time; }
    }
  }
  if (u.order.type === 'idle' && !u.fireTarget && u.status.startsWith('Firing') === false && !u.art) {
    u.status = u.holdGround ? 'Holding ground' : u.inMelee ? 'In close combat' : 'Awaiting orders';
  }
  if (u.order.type === 'move') u.status = u.order.run ? 'Moving at the double' : 'Advancing';
  if (u.order.type === 'withdraw') u.status = 'Withdrawing in good order';
  if (u.order.type === 'attack' && u.order.target) u.status = (u.charging ? 'Charging ' : 'Attacking ') + u.order.target.short;
  if (u.inMelee) u.status = 'In close combat';
}

function routing(w: World, u: Unit) {
  u.routT += 0.5;
  u.fireTarget = null;
  // run for this side's own end of the field (w.rear: from the enemy's start zones towards its own), veering away from the enemy
  const r = w.rear(u.side), t = w.terrain;
  if (u.routT === 0.5 || u.routT % 5 === 0) {
    let ex = 0, ez = 0, n = 0;
    for (const e of w.enemiesOf(u)) { const d = Math.hypot(e.cx - u.cx, e.cz - u.cz); if (d < 400 && !e.isRouting) { ex += (u.cx - e.cx) / d; ez += (u.cz - e.cz) / d; n++; } }
    const px = r.z, pz = -r.x; // across the field
    const lat = n ? (ex * px + ez * pz) / n : 0;
    const run = Math.max(0, w.toRearEdge(u.side, u.cx, u.cz));
    const tx = u.cx + r.x * run + px * lat * 150, tz = u.cz + r.z * run + pz * lat * 150;
    u.ai.routX = clamp(tx, t.minX + (Math.abs(r.x) > 0.7 ? 4 : 30), -t.minX - (Math.abs(r.x) > 0.7 ? 4 : 30));
    u.ai.routZ = clamp(tz, t.minZ + (Math.abs(r.z) > 0.7 ? 4 : 30), -t.minZ - (Math.abs(r.z) > 0.7 ? 4 : 30));
    u.ai.needPath = true;
  }
  if (w.toRearEdge(u.side, u.ax, u.az) < 25 || !t.inBounds(u.ax, u.az, 10)) {
    u.removed = true;
    if (u.side === w.playerSide || u.spotted[w.playerSide]) w.message(`${u.short} has fled the field`, u.side);
    return;
  }
  u.status = 'ROUTING';
  // rally
  let nearest = Infinity;
  for (const e of w.enemiesOf(u)) if (!e.isRouting) nearest = Math.min(nearest, Math.hypot(e.cx - u.cx, e.cz - u.cz));
  const strength = u.alive / Math.max(1, u.startMen);
  // (each time they break they are longer coming back, and after the fourth they do not: they leave the field)
  if (u.routT > 12 + 35 * (u.routCount - 1) && u.routCount < 4 && nearest > 170 && strength > 0.25) {
    // a standard close by rallies running men sooner
    const std = w.units.some(o => o.side === u.side && o.hasStandard && !o.removed && !o.isRouting && Math.hypot(o.cx - u.cx, o.cz - u.cz) < 200);
    const chance = 0.07 * (u.leadership * 2) * u.def.rallyRate * Math.max(0.2, 1 - 0.3 * (u.routCount - 1)) * (std ? 1.6 : 1)
      * (w.units.some(o => o.side === u.side && o.def.category === 'hq' && !o.removed && !o.isRouting && Math.hypot(o.cx - u.cx, o.cz - u.cz) < 150) ? 1.7 : 1); // the commander himself among them
    if (w.rng.chance(chance)) {
      u.state = 'wavering';
      u.confidence = Math.max(u.confidence, 52 + 14 * u.leadership); u.cohesion = 45; u.suppression = 0;
      u.ai.rallyT = w.time;
      u.formation = u.def.defaultFormation === 'limbered' ? 'limbered' : u.def.formations.includes('column') && u.def.discipline === 'regular' ? 'column' : u.def.defaultFormation;
      u.ax = u.cx; u.az = u.cz;
      u.orderHalt();
      u.order.facing = w.frontYaw(u.side);
      u.facing = u.order.facing;
      u.files = 0;
      u.recomputeSlots();
      if (u.side === w.playerSide || u.spotted[w.playerSide]) w.message(`${u.short} has rallied`, u.side);
    }
  }
}
