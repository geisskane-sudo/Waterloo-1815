// Shellfire against walls and buildings (2026-11-18, owner's request: destruction by artillery only).
// Each wall, house and tower has a strength; common shell and round shot landing on or against it wear it
// down. A long wall is breached (a gap about 6 m wide filled with a heap of rubble); a short wall, a house
// or a tower is brought down. Men posted at it are thrown down. Sangars and gun emplacements are earth and
// loose stone and soak up shell: they are not destroyed.
// Historically mud-brick qala walls were very hard for field guns to breach (shells buried themselves in
// the clay), and light mountain guns barely marked them: hence the strengths below and the weight of shell
// (ArtilleryDef.shellPower) cubed. (interpretation / abstraction: the numbers are for play)
import type { World } from './world';
import type { Unit } from './unit';
import type { Box } from '../terrain/terrain';
import type { ShellType } from '../data/weapons';
import { clamp } from '../core/math';

/** breach width (m) cut in a long wall */
const BREACH_W = 6;

/** a structure's full strength (direct hits of a 9-pounder common shell to destroy it) */
export function strengthOf(b: Box): number {
  switch (b.kind) {
    case 'wall': return 9 * clamp(b.d / 0.8, 0.7, 1.4) * clamp(b.h / 2.5, 0.55, 1.2);
    case 'house': return clamp(10 + b.w * b.d * 0.12, 12, 32);
    case 'tower': return 26;
    default: return Infinity; // sangars, emplacements, rubble
  }
}

/** distance (m) from a point to the outside of a box's footprint (0 inside) */
function distToBox(b: Box, x: number, z: number): number {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
  const lx = (x - b.x) * c - (z - b.z) * s, lz = (x - b.x) * s + (z - b.z) * c;
  return Math.hypot(Math.max(0, Math.abs(lx) - b.w / 2), Math.max(0, Math.abs(lz) - b.d / 2));
}

/** a shell has struck or burst at (x,y,z): wear down structures there */
export function shellStrike(w: World, x: number, y: number, z: number, shell: ShellType, owner: Unit) {
  const t = w.terrain, sp = owner.art?.shellPower ?? 1;
  // a heavier shell does disproportionately more against mud brick (weight of shell cubed: a 9-pounder 1,
  // a 7-pounder mountain gun about a third)
  const base = (shell === 'common' ? 1 : shell === 'roundshot' ? 0.9 : shell === 'shrapnel' ? 0.12 : 0) * sp * sp * sp;
  if (base <= 0) return;
  const hits: [Box, number][] = [];
  t.boxesNear(x, z, 3.5, b => {
    if (!isFinite(strengthOf(b))) return;
    const d = distToBox(b, x, z);
    if (d > 3) return;
    // an air burst high above the wall does nothing to it
    const top = t.heightAt(b.x, b.z) + b.h;
    if (y > top + 2) return;
    hits.push([b, base * (d < 1.2 ? 1 : 0.4)]);
  });
  for (const [b, dmg] of hits) {
    b.hp ??= strengthOf(b);
    b.hp -= dmg;
    if (b.hp <= 0 && w.terrain.boxes.includes(b)) collapse(w, b, x, z, owner);
  }
}

/** bring a structure down (or breach a long wall at the point struck) */
export function collapse(w: World, b: Box, hx: number, hz: number, owner: Unit | null) {
  const t = w.terrain;
  const add: Box[] = [];
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
  let gap = { x: b.x, z: b.z, w: b.w };
  if (b.kind === 'wall' && b.w > BREACH_W + 3) {
    // the gap is centred where the shells struck; what is left stands on either side at full strength
    const lx = clamp((hx - b.x) * c - (hz - b.z) * s, -b.w / 2 + BREACH_W / 2, b.w / 2 - BREACH_W / 2);
    const a0 = -b.w / 2, a1 = lx - BREACH_W / 2, b0 = lx + BREACH_W / 2, b1 = b.w / 2;
    // local x runs along (c, -s) in world terms (see Terrain.stampBox)
    const piece = (l0: number, l1: number) => {
      if (l1 - l0 < 1.5) return;
      const m = (l0 + l1) / 2;
      add.push({ ...b, x: b.x + m * c, z: b.z - m * s, w: l1 - l0, hp: undefined, _q: undefined });
    };
    piece(a0, a1); piece(b0, b1);
    gap = { x: b.x + lx * c, z: b.z - lx * s, w: BREACH_W };
  }
  const house = b.kind === 'house' || b.kind === 'tower';
  add.push({ x: gap.x, z: gap.z, w: house ? b.w + 1 : gap.w, d: house ? b.d + 1 : b.d + 1.6, h: house ? clamp(b.h * 0.35, 0.9, 1.5) : clamp(b.h * 0.35, 0.6, 0.9), yaw: b.yaw, kind: 'rubble', hp: undefined });
  // guns laid on this structure have done their work: they go back to choosing their own targets
  for (const u of w.units) if (u.groundTarget && distToBox(b, u.groundTarget.x, u.groundTarget.z) < 4) u.groundTarget = null;
  const rect = t.replaceBoxes([b], add);
  w.pf.patch(rect);
  // men at the wall or in the house's lee are thrown down, buried or wounded
  const R = Math.hypot(gap.w, b.d) / 2 + 3;
  const hurt = new Set<Unit>();
  w.hash.query(gap.x, gap.z, R + 2, e => {
    if (!e.s.alive) return;
    const d = distToBox({ ...b, x: gap.x, z: gap.z, w: house ? b.w : gap.w }, e.s.x, e.s.z);
    if (d > 2.5) return;
    hurt.add(e.u);
    if (w.rng.chance(house ? 0.3 : 0.2)) { e.s.blast = { x: gap.x, z: gap.z, k: 0.4 }; w.killSoldier(e.u, e.s, 'shell'); if (owner && e.u.side !== owner.side) owner.kills++; }
  });
  for (const u of hurt) { u.shock += 5; u.suppression = Math.min(100, u.suppression + 35); u.ai.occAt = undefined; }
  // a great cloud of dust and smoke
  const gy = t.heightAt(gap.x, gap.z);
  w.emit({ type: 'collapse', x: gap.x, y: gy, z: gap.z, n: house ? Math.max(b.w, b.d) : gap.w, big: house });
  w.smoke.add(gap.x, gap.z, house ? 14 : 8);
  // tell the player when it matters to them
  const seen = [...hurt].some(u => u.side === w.playerSide) || (owner && owner.side === w.playerSide);
  if (seen) {
    const what = b.kind === 'wall' ? (add.length > 1 ? 'A wall is breached' : 'A wall is knocked down') : b.kind === 'tower' ? 'A tower is brought down' : 'A house is brought down';
    const by = owner ? ` by ${owner.side === w.playerSide ? owner.short : 'enemy guns'}` : '';
    const who = [...hurt].filter(u => u.side === w.playerSide).map(u => u.short)[0];
    w.message(`${what}${by}${who ? ` – ${who} thrown down` : ''}`, owner?.side ?? 'neutral');
  }
}
