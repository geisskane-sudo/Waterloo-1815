// Spotting: which units each side can currently see. Concealed irregulars in cover are hard to spot
// until they move or fire (black-powder smoke betrays a firing position).
import { darkness, sightAt, weatherSight } from './conditions';
import { enemyName } from './sight';
import type { World } from './world';
import type { Unit } from './unit';
import type { Side } from '../data/units';

const BASE_RANGE = 1600;

function conspicuity(w: World, u: Unit): number {
  if (w.time >= u.firedT && w.time - u.firedT < 8) return 1; // (a unit that has not fired yet has firedT 99: until 2026-12-27 every hidden band showed for the first two minutes)
  if (u.isRouting) return 1;
  const moving = u.speedNow > 0.3;
  let c = 1;
  if (u.formation === 'skirmish' || u.formation === 'extended') c *= 0.75;
  // average cover under the unit
  let cov = 0, n = 0;
  for (let i = 0; i < u.soldiers.length; i += 7) { const s = u.soldiers[i]; if (s.alive) { cov += w.terrain.coverAt(s.x, s.z); n++; } }
  cov = n ? cov / n : 0;
  if (!moving) c *= 1 - Math.min(0.6, cov * 0.9);
  c *= moving ? Math.max(0.7, u.def.concealment * 1.8) : u.def.concealment;
  // tribesmen lying still are harder still to see in the half light and the dark
  if (!moving && u.def.discipline === 'irregular') c *= 1 - 0.25 * darkness(w);
  if (u.art && u.deployState === 'deployed') c = Math.max(c, 0.5);
  return Math.min(1, Math.max(0.08, c));
}

export function updateVisibility(w: World) {
  const sides: Side[] = ['british', 'french'], raid = w.op?.def.kind === 'raid' && w.op.alarmT < 0;
  for (const side of sides) {
    const observers = w.units.filter(u => u.side === side && !u.removed && u.alive > 0 && !u.isRouting);
    for (const tgt of w.units) {
      if (tgt.side === side || tgt.removed) continue;
      if (tgt.alive === 0) { tgt.spotted[side] = false; continue; }
      const c = conspicuity(w, tgt);
      // the light and the weather over the target; in the dark a body that has just fired shows by its flashes
      const sight = sightAt(w, tgt.cx, tgt.cz);
      const flash = darkness(w) > 0.3 && w.time >= tgt.firedT && w.time - tgt.firedT < 6 ? 1200 * weatherSight(w) : 0;
      let seen = false;
      for (const o of observers) {
        const d = Math.hypot(o.cx - tgt.cx, o.cz - tgt.cz);
        const obs = o.def.category === 'cavalry' ? 1.3 : o.def.category === 'hq' ? 1.25 : 1;
        // height advantage helps observation
        const hgain = Math.max(0, Math.min(0.3, (o.cy - tgt.cy) / 200));
        const range = Math.max(flash, Math.max(110 * Math.min(1, sight * 1.6), BASE_RANGE * c * obs * (1 + hgain) * sight));
        // raiders creeping up on a picquet that does not expect them
        if (d > (raid && side === 'british' && tgt.speedNow < 2 ? range * 0.4 : range)) continue;
        if (w.terrain.los(o.cx, o.cy + w.eyeHeight(o) + 0.4, o.cz, tgt.cx, tgt.cy + 1.4, tgt.cz, w.realism.sight ? w.smoke : undefined) > 0.1 || w.losFraction(o, tgt) > 0.1) { seen = true; break; }
      }
      const key = 'seen_' + side;
      if (seen && !tgt.spotted[side]) tgt.ai['since_' + side] = w.time;
      if (seen) {
        // only a body turning up close is announced (owner, 2026-12-08: fewer messages)
        if (!tgt.ai[key] && side === w.playerSide && w.time > 2 && w.units.some(o => o.side === side && !o.removed && o.alive > 0 && Math.hypot(o.cx - tgt.cx, o.cz - tgt.cz) < 400)) w.message(`Enemy close by: ${enemyName(w, tgt)}`, 'neutral');
        tgt.ai[key] = w.time;
      }
      // brief persistence avoids flicker when LOS is marginal
      // (before the battle only what is in view from where the troops now stand)
      tgt.spotted[side] = seen || (w.phase === 'battle' && tgt.ai[key] !== undefined && w.time - tgt.ai[key] < 3);
    }
  }
}
