import { World } from '../src/sim/world';
import { haieSainte } from '../src/scenario/haieSainte';
import { EnemyAI } from '../src/ai/enemyAI';
const w = new World(haieSainte('british')); w.beginBattle(); const p = new EnemyAI(w, 'british');
while (w.time < 370) { w.step(); if (w.tick % 45 === 20) p.update();
  if ([60, 200, 260, 310, 360].some(t => Math.abs(w.time - t) < 0.017)) { console.log('---', w.time.toFixed(0));
    for (const u of w.units.filter(u => !u.removed && u.firearm && u.side === 'british').slice(0, 10)) {
      const near = w.units.filter(e => e.side === 'french' && !e.removed).map(e => ({ e, d: Math.hypot(e.cx - u.cx, e.cz - u.cz) })).sort((a, b) => a.d - b.d).slice(0, 3);
      console.log(u.short, u.alive, 'ammo/man', (u.ammo / u.alive).toFixed(0), 'occ', u.occupying, u.ai.occ?.length, 'wall', u.mansWall, u.fireMode, '|', u.status, '| supp', u.suppression | 0, '|', near.map(n => `${n.e.short} ${n.d | 0}m los${w.losFraction(u, n.e).toFixed(2)} sp${n.e.spotted.british}`).join('; '));
    } } }
