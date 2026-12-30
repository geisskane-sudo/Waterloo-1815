// Felled trees across a road (2026-12-22): they stop horses until infantry drag a way through. A British company
// standing or passing at the line does it without orders, in about three-quarters of a minute, unless it is in
// hand-to-hand fighting or breaking. (abstraction: the time is for play)
import type { World } from './world';
import { Ground, type Box } from '../terrain/terrain';

/** how near (m) the middle of a company must be, how long the work takes (s) and the width cleared (m) */
const NEAR = 25, WORK_S = 45, GAP = 14;

/** called once a second */
export function updateAbatis(w: World) {
  const lines = w.terrain.boxes.filter(b => b.kind === 'abatis' && b.w > GAP + 6);
  for (const b of lines) {
    const u = w.units.find(q => q.side === 'british' && !q.removed && q.def.category === 'infantry' && q.alive > 10
      && !q.inMelee && !q.isRouting && Math.hypot(q.cx - b.x, q.cz - b.z) < NEAR);
    if (!u) continue;
    b.work = (b.work ?? 0) + 1;
    if (b.work < WORK_S) continue;
    const c = Math.cos(b.yaw), s = Math.sin(b.yaw), len = (b.w - GAP) / 2, off = (GAP + len) / 2;
    const ends: Box[] = [-1, 1].map(k => ({ ...b, x: b.x + k * off * c, z: b.z - k * off * s, w: len, work: undefined, _q: undefined }))
      // (nothing is left lying on another leg of the road)
      .filter(e => { for (let l = -len / 2 - 2; l <= len / 2 + 2; l += 2) for (const o of [-3, 0, 3]) if (w.terrain.groundAt(e.x + l * c + o * s, e.z - l * s + o * c) === Ground.Track) return false; return true; });
    w.pf.patch(w.terrain.replaceBoxes([b], ends));
    w.message(`${u.short} have cleared a way through the felled trees: horses can pass`, 'british');
  }
}
