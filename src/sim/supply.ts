// Ammunition resupply. Each side has a finite reserve (British: regimental reserve on mules with the HQ;
// Afghans: smaller, less organised stocks held at the commander's position and in villages they hold).
// A company that is not firing or fighting, and is near a supply point, refills its pouches from the reserve.
import type { World } from './world';
import type { Unit } from './unit';
import type { Side } from '../data/units';

/** reserve as a fraction of the side's starting small-arms ammunition */
const RESERVE_FRACTION: Record<Side, number> = { british: 0.6, french: 0.4 };
/** distance from the HQ within which companies can draw ammunition */
export const SUPPLY_RADIUS = 140;
/** fraction of a full issue refilled per second while drawing */
const REFILL_RATE = 0.035;

export function initSupply(w: World) {
  for (const side of ['british', 'french'] as Side[]) {
    let total = 0;
    for (const u of w.units) if (u.side === side && u.firearm && !u.art) total += u.ammoMax;
    w.reserve[side] = w.scenario.reserve?.[side] ?? Math.round(total * RESERVE_FRACTION[side]);
  }
}

/** the supply point a unit could draw from right now, or null */
export function supplyPoint(w: World, u: Unit): { x: number; z: number; name: string } | null {
  let best: { x: number; z: number; name: string } | null = null, bd = Infinity;
  for (const h of w.units) {
    if (h.side !== u.side || h.removed || h.isRouting || h.def.category !== 'hq') continue;
    const d = Math.hypot(h.cx - u.cx, h.cz - u.cz);
    if (d < SUPPLY_RADIUS && d < bd) { bd = d; best = { x: h.cx, z: h.cz, name: h.short }; }
  }
  // the baggage has cartridges too
  if (!best && u.side === 'british') for (const h of w.units) if (h.def.baggage && !h.def.wounded && !h.removed && !h.isRouting && h.alive > 5 && Math.hypot(h.cx - u.cx, h.cz - u.cz) < 60) return { x: h.cx, z: h.cz, name: h.short };
  if (!best && u.side === 'french') {
    // Afghan stocks were held in villages and sangars they occupied
    for (const o of w.objectives.list) {
      if (w.objectives.owner(o) !== 'french') continue;
      if (Math.hypot(o.x - u.cx, o.z - u.cz) < o.radius + 50) return { x: o.x, z: o.z, name: o.name };
    }
  }
  return best;
}

/** called once per second */
export function updateSupply(w: World) {
  if ((globalThis as any).__noSupply) return;
  for (const u of w.units) {
    u.ai.drawing = false;
    if (u.removed || u.alive === 0 || !u.firearm || u.def.noResupply || u.art || u.isRouting || u.inMelee) continue;
    const cap = Math.round(u.ammoMax * u.alive / Math.max(1, u.startMen));
    if (u.ammo >= cap) continue;
    if (w.time - u.firedT < 8 && u.firedT <= w.time) continue; // too busy firing to draw ammunition
    if (w.reserve[u.side] <= 0) continue;
    const sp = supplyPoint(w, u);
    if (!sp) continue;
    const n = Math.min(cap - u.ammo, Math.ceil(u.ammoMax * REFILL_RATE), w.reserve[u.side]);
    u.ammo += n; w.reserve[u.side] -= n;
    u.ai.drawing = true;
    u.ai.lowAmmoWarned = u.ammo / Math.max(1, u.ammoMax) < 0.2;
    if (u.ammo >= cap && u.side === w.playerSide) w.message(`${u.short} has refilled its pouches at ${sp.name}`, u.side);
  }
}
