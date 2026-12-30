// Colours and eagles: a standard steadies the men round it, and shakes every unit in sight when it is taken.
import type { World } from './world';
import type { Unit } from './unit';

/** a standard is taken when its unit breaks or is cut down with the enemy on top of it */
export function checkStandardTaken(w: World, u: Unit) {
  if (!u.hasStandard) return;
  let taker: Unit | null = null;
  for (const e of w.units) {
    if (e.side === u.side || e.removed || e.alive === 0 || e.isRouting) continue;
    if (Math.hypot(e.cx - u.cx, e.cz - u.cz) < (u.inMelee ? 60 : 40) + u.radius) { taker = e; break; }
  }
  if (!taker) return;
  u.hasStandard = false;
  taker.confidence = Math.min(100, taker.confidence + 8);
  for (const f of w.units) if (f.side === u.side && !f.removed && Math.hypot(f.cx - u.cx, f.cz - u.cz) < 400) f.shock += 6;
  const what = u.side === 'british' ? 'colours' : 'eagle', has = u.side === 'british' ? 'have' : 'has';
  w.message(u.side === w.playerSide ? `The ${what} of ${u.short} ${has} been taken!` : `${taker.short} has taken the enemy's ${what} (${u.short})!`, taker.side);
  w.note(u.side, 'standard', `${u.short} lost its ${what} to ${taker.short}`, u.short);
}
