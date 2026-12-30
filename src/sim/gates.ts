// Closed gates. Men of the attacking side who work at one (within a few metres, on their feet, not in close combat) break
// it in; sappers with axes three times as fast. A gate knocked in by guns goes the same way (sim/demolition.ts).
import type { World } from './world';
import type { Box } from '../terrain/terrain';

/** man-seconds to break a gate in; no more than this many men can get at it */
const WORK = 800, HANDS = 10, REACH = 6;

export function updateGates(w: World) {
  const attacker = w.scenario.victory.attacker;
  for (const b of w.terrain.boxes) {
    if (!b.gate) continue;
    let n = 0, by = '';
    w.hash.query(b.x, b.z, REACH, e => {
      if (e.u.side !== attacker || !e.s.alive || e.s.engaged || e.u.isRouting || e.u.def.category !== 'infantry') return;
      if (w.terrain.highWallBetween(e.s.x, e.s.z, b.x + (e.s.x - b.x) * 0.2, b.z + (e.s.z - b.z) * 0.2)) return;
      n += e.u.def.sappers ? 3 : 1; by = e.u.short;
    });
    if (!n) continue;
    const was = b.work ?? 0; b.work = was + Math.min(HANDS * (n > HANDS ? 2.5 : 1), n);
    const name = b.gate === 'main' ? 'main gate' : `${b.gate} gate`;
    if (!was) w.message(`${by} ${by.endsWith('s') ? 'are' : 'is'} breaking in the ${name}!`, attacker);
    if (b.work >= WORK) { openGate(w, b); w.message(`The ${name} is broken in!`, attacker); w.note(attacker, 'objective', `The ${name} of the farm was broken in`); return; }
  }
}
export function openGate(w: World, b: Box) {
  w.pf.patch(w.terrain.replaceBoxes([b], []));
  w.emit({ type: 'collapse', x: b.x, y: w.terrain.heightAt(b.x, b.z), z: b.z, n: 3 });
}
