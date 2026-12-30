// Orders shared by the player interface, the AI and tests.
import type { Unit } from './unit';

/**
 * Several units attacking one target: give each its own stretch of a common firing line, ordered by
 * where it stands now, so the companies form up side by side instead of piling into one another
 * (which would mask each other's fire).
 */
export function lateralSlots(units: Unit[], target: Unit): Map<Unit, number> {
  const out = new Map<Unit, number>();
  const shooters = units.filter(u => !u.isRouting && (u.firearm || u.art));
  if (shooters.length < 2) return out;
  let gx = 0, gz = 0;
  for (const u of shooters) { gx += u.cx; gz += u.cz; }
  gx /= shooters.length; gz /= shooters.length;
  const d = Math.hypot(target.cx - gx, target.cz - gz) || 1;
  const ex = (target.cx - gx) / d, ez = (target.cz - gz) / d;
  // lateral coordinate (positive = the side the movement code offsets towards)
  const lat = (u: Unit) => (u.cx - gx) * ez - (u.cz - gz) * ex;
  const sorted = [...shooters].sort((a, b) => lat(a) - lat(b));
  const widths = sorted.map(u => Math.max(10, u.radius * 2) + 6);
  const total = widths.reduce((a, b) => a + b, 0);
  let x = -total / 2;
  sorted.forEach((u, i) => { out.set(u, x + widths[i] / 2); x += widths[i]; });
  return out;
}

export function groupAttack(units: Unit[], target: Unit, run: boolean, charge: boolean) {
  const slots = lateralSlots(units, target);
  for (const u of units) {
    const ch = charge || (!u.firearm && !u.art);
    u.orderAttack(target, ch || run, ch);
    u.order.lateral = ch ? 0 : slots.get(u) ?? 0;
    u.order.longRange = !ch;
  }
}
