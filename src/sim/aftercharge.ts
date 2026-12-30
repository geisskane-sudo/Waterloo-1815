// What the player's cavalry do when a charge is over (owner, 2026-12-27: a squadron took the enemy's guns, then sat still
// among the enemy till it was charged). The officer re-forms his men, then goes on after an enemy who is breaking (or
// guns with nobody by them), falls back on the nearest friends if he is outnumbered, or stands and faces what is there.
// His temper decides close calls. Works with or without messengers; any new order, a purpose or "Hold ground" comes
// first. Runs twice a second, from the first charge or fight until all is quiet about him.
import type { World } from './world';
import type { Unit } from './unit';
import { angleDiff, yawTo } from '../core/math';
import { BOLD, temperOf, type Temper } from './temper';

/** seconds to re-form; how far he goes after an enemy; how tired his horses may be; how many times he goes on by himself */
const RALLY: Record<Temper, number> = { dashing: 4, steady: 7, cautious: 9 };
const REACH: Record<Temper, number> = { dashing: 420, steady: 320, cautious: 220 };
const BLOWN: Record<Temper, number> = { dashing: 72, steady: 62, cautious: 52 };
const FOLLOW: Record<Temper, number> = { dashing: 3, steady: 2, cautious: 1 };
/** `foughtT` last charge or blow, `freeT` when the men were clear of the enemy, `on` times gone on, `own` his own move under way */
interface After { foughtT: number; freeT?: number; on: number; own?: 'on' | 'back'; toldT?: number }

const gap = (a: Unit, b: Unit) => Math.hypot(a.cx - b.cx, a.cz - b.cz);
const fights = (o: Unit) => !o.removed && o.alive > 0 && !o.isRouting && o.def.category !== 'hq' && !o.def.baggage;
/** what a body is worth in a fight at close quarters just now */
const worth = (o: Unit) => o.alive * (o.def.category === 'cavalry' ? 2 : 1) * (o.state === 'wavering' ? 0.5 : 1) * (o.art ? 0.5 : 1);

/** the enemy's weight about (x, z) against his own and that of the friends near enough to help; above 1 he is outmatched */
export function odds(w: World, u: Unit, x: number, z: number, but?: Unit): number {
  let foes = 0, mine = worth(u) * (0.6 + 0.4 * u.cohesion / 100) * (1.15 - u.fatigue / 200);
  for (const o of w.units) {
    if (o === u || o === but || !fights(o)) continue;
    const d = Math.hypot(o.cx - x, o.cz - z);
    if (o.side !== u.side) { if (o.spotted[u.side] && d < 320) foes += worth(o) * (d < 120 ? 1 : 1 - (d - 120) / 260); }
    else if (d < 220) mine += worth(o) * 0.6 * (1 - d / 330);
  }
  return foes / Math.max(1, mine);
}

export function updateAfterCharge(w: World, u: Unit) {
  if (u.def.category !== 'cavalry' || u.side !== w.playerSide || w.autoCommand || w.phase !== 'battle') return;
  if (u.isRouting || u.task) { u.ai.after = undefined; return; }
  let a = u.ai.after as After | undefined;
  if (u.charging || u.inMelee) { a ??= u.ai.after = { foughtT: w.time, on: 0 } as After; a.foughtT = w.time; }
  if (!a || u.charging) return;
  const temper = temperOf(u), k = BOLD[temper], o = u.order, tg = o.type === 'attack' ? o.target as Unit | null : null;
  const say = (text: string) => { w.message(`${u.short} ${text}`, u.side); };

  if (u.inMelee) {
    a.freeT = undefined;
    // set upon as they stand among the enemy: they cut their way out
    if (o.type === 'idle' && !u.holdGround && u.meleeT > 5 && odds(w, u, u.cx, u.cz) * k > 1.35) { if (fallBack(w, u)) { a.own = 'back'; say('cuts its way out'); } }
    return;
  }
  a.freeT ??= w.time;
  if (a.own === 'back') { if (o.type !== 'idle') return; u.ai.after = undefined; return; }
  if (o.type !== 'idle') {
    // running down a beaten enemy, whoever sent them: no farther than is wise
    if (tg?.isRouting && !u.queue.length && odds(w, u, u.cx, u.cz, tg) * k > 1.5 && fallBack(w, u)) { a.own = 'back'; say('breaks off the pursuit and falls back'); }
    else if (a.own !== 'on' && !tg) u.ai.after = undefined; // (marching to an order)
    return;
  }
  if (u.queue.length || u.pendingFormation) return;
  if (a.own === 'on') { a.own = undefined; a.freeT = w.time; }
  let near: Unit | null = null, nd = 420, coming = false;
  for (const e of w.units) if (e.side !== u.side && fights(e) && e.spotted[u.side]) { const d = gap(u, e); if (d < nd) { nd = d; near = e; } if (d < 170 && (e.charging || (e.order.type === 'attack' && e.order.target === u && e.speedNow > 1))) coming = true; }
  if (!a.toldT) { a.toldT = w.time; say('re-forms after the charge'); }
  if (w.time - a.freeT < RALLY[temper] && !coming) return;
  if (!near && w.time - a.foughtT > 25) { u.ai.after = undefined; return; }
  if (near && Math.abs(angleDiff(u.facing, yawTo(near.cx - u.cx, near.cz - u.cz))) > 0.5) u.order.facing = yawTo(near.cx - u.cx, near.cz - u.cz);
  if (u.holdGround) return;
  if (near && odds(w, u, u.cx, u.cz) * k > 1) { if (fallBack(w, u)) { a.own = 'back'; say('is outnumbered and falls back on its friends'); } return; }
  // go on: the nearest enemy giving way, or guns left alone, with nothing about them too strong for him
  if (a.on >= FOLLOW[temper] || u.fatigue > BLOWN[temper] || u.state !== 'steady') return;
  let best: Unit | null = null, bd = REACH[temper];
  for (const e of w.units) {
    if (e.side === u.side || e.removed || e.alive < 5 || e.def.baggage || !e.spotted[u.side] || e.occupying) continue;
    if (!e.isRouting && e.state !== 'wavering' && !e.art) continue;
    const d = gap(u, e);
    if (d < bd && odds(w, u, e.cx, e.cz, e) * k < 0.7 && w.losFraction(u, e) > 0.15 && w.pf.isPassable(e.cx, e.cz, u.def.mobility)) { bd = d; best = e; }
  }
  if (best) { a.on++; a.own = 'on'; u.orderAttack(best, true, true); say(best.isRouting || best.state === 'wavering' ? 'follows up the broken enemy' : 'goes on at the guns'); }
}

/** to the far side of the nearest formed friends (the staff at a pinch), or else back out of reach towards his own end */
function fallBack(w: World, u: Unit): boolean {
  let fx = 0, fz = 0, n = 0;
  for (const e of w.units) if (e.side !== u.side && fights(e) && e.spotted[u.side]) { const d = gap(u, e); if (d < 350) { const k = worth(e) / (d + 40); fx += e.cx * k; fz += e.cz * k; n += k; } }
  if (!n) return false;
  fx /= n; fz /= n;
  const r = w.rear(u.side);
  let x = u.cx + r.x * 320, z = u.cz + r.z * 320, bs = 900;
  for (const o of w.units) {
    if (o === u || o.side !== u.side || o.removed || o.alive < 10 || o.isRouting || o.inMelee || o.def.baggage || o.art) continue;
    const d = gap(u, o), away = Math.hypot(o.cx - fx, o.cz - fz), hq = o.def.category === 'hq';
    // (not towards the enemy, nor to friends who are themselves in the thick of it)
    if (away < 130 || ((o.cx - u.cx) * (fx - u.cx) + (o.cz - u.cz) * (fz - u.cz)) / (d * Math.hypot(fx - u.cx, fz - u.cz) + 1) > 0.6) continue;
    const s = d + (hq ? 250 : 0) + (o.def.category === 'cavalry' ? 120 : 0);
    if (s < bs) { bs = s; const bx = (o.cx - fx) / away, bz = (o.cz - fz) / away, b = o.radius + u.radius + 25; x = o.cx + bx * b; z = o.cz + bz * b; }
  }
  const p = w.pf.nearestMain(x, z, u.def.mobility);
  if (Math.hypot(p.x - u.cx, p.z - u.cz) < 40) return false;
  // threes about: each horse turns on its own ground (a squadron wheeling round in line took half a minute)
  const way = yawTo(p.x - u.cx, p.z - u.cz);
  if (Math.abs(angleDiff(u.facing, way)) > 2) u.aboutTurn(way);
  u.orderMove(p.x, p.z, yawTo(fx - p.x, fz - p.z), true);
  return true;
}
