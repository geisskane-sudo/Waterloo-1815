// "You see only what your men see" (owner, 2026-12-25; a realism setting, World.realism.sight).
//  – smoke and dust hide what lies behind them (without the setting spotting looks through smoke);
//  – bodies on the move raise dust, which hides them but gives away where they are;
//  – an enemy is a body of foot, horse or guns until one of your units is near enough to make him out;
//  – ground none of your men can see is shaded (viewshed, drawn by the renderer and the minimap).
import type { World } from './world';
import type { Unit } from './unit';
import { sightAt } from './conditions';
import { clamp } from '../core/math';

/** near enough to tell one band or regiment from another, m (interpretation) */
export const MAKE_OUT = 550;
const GENERIC: Record<string, string> = { cavalry: 'Horse', artillery: 'Guns', hq: 'A party of horsemen', infantry: 'A body of foot' };

/** does the player know who this enemy is? Once made out, always known */
export function madeOut(w: World, u: Unit): boolean {
  if (!w.realism.sight || u.side === w.playerSide || u.ai.madeOut) return true;
  for (const o of w.units) {
    if (o.side !== w.playerSide || o.removed || o.alive === 0 || o.isRouting) continue;
    const d = Math.hypot(o.cx - u.cx, o.cz - u.cz);
    if (d < MAKE_OUT * (o.def.category === 'hq' || o.def.category === 'cavalry' ? 1.35 : 1) && u.spotted[w.playerSide] && w.losFraction(o, u) > 0.15) { u.ai.madeOut = true; return true; }
  }
  return false;
}
export const enemyName = (w: World, u: Unit) => madeOut(w, u) ? u.short : u.def.baggage ? 'Animals and men' : GENERIC[u.def.category] ?? 'A body of men';

/** dust of the march, twice a second: thickest under galloping horse; none in rain or snow or on wet and green ground */
export function raiseDust(w: World) {
  if (w.cond.weather !== 'clear') return;
  for (const u of w.units) {
    if (u.removed || u.alive < 20 || u.speedNow < 1.1) continue;
    const g = w.terrain.crop[w.terrain.idxAt(u.cx, u.cz)] ? 0.3 : 1;
    const horse = u.def.category === 'cavalry' || u.art || u.def.baggage;
    const k = g * u.alive / 80 * Math.min(1, u.speedNow / 7) * (horse ? 1.6 : 0.45);
    if (k < 0.08) continue;
    const bx = u.cx - Math.sin(u.facing) * u.radius * 0.5, bz = u.cz - Math.cos(u.facing) * u.radius * 0.5;
    w.smoke.add(bx, bz, k * 6);
    if (w.rng2.next() < Math.min(0.9, k * 0.9)) w.emit({ type: 'dust', x: bx + (w.rng2.next() - 0.5) * u.radius * 1.4, y: u.cy, z: bz + (w.rng2.next() - 0.5) * u.radius, shell: 'march', n: k });
  }
}

export const SEEN_CELL = 12;
const CELL = SEEN_CELL, RAYS = 300;
/** the ground the player's units can see, on a 12 m grid (0..1, eased) */
export class Viewshed {
  readonly gx: number; readonly gz: number;
  readonly now: Uint8Array;
  private want: Uint8Array; private soft: Uint8Array;
  private by = new Map<number, Uint8Array>();
  private next = 0;
  version = 0;
  /** `whose` picks the units whose view this is: the player's, or (ai/ground.ts) those of the enemy a tribal army knows of */
  constructor(private w: World, private whose: (u: Unit) => boolean = u => u.side === w.playerSide, private far = 1600) {
    const t = w.terrain;
    this.gx = Math.ceil(t.width / CELL); this.gz = Math.ceil(t.depth / CELL);
    this.now = new Uint8Array(this.gx * this.gz); this.want = new Uint8Array(this.gx * this.gz); this.soft = new Uint8Array(this.gx * this.gz);
  }
  /** called every few steps: one unit looks round afresh, and the whole eases towards what they see together */
  update(all = false) {
    const own = this.w.units.filter(u => this.whose(u) && !u.removed && u.alive > 0 && !u.isRouting);
    for (const id of [...this.by.keys()]) if (!own.some(u => u.id === id)) this.by.delete(id);
    if (all) for (const u of own) this.look(u); else if (own.length) this.look(own[this.next++ % own.length]);
    if (!all && this.next % 4) return;
    this.want.fill(0);
    for (const m of this.by.values()) for (let i = 0; i < m.length; i++) if (m[i]) this.want[i] = 255;
    // soften the edges: each cell takes something of its neighbours
    const { gx, gz, want, soft } = this;
    for (let j = 0; j < gz; j++) for (let i = 0; i < gx; i++) {
      let s = 0, n = 0;
      for (let b = Math.max(0, j - 1); b <= Math.min(gz - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(gx - 1, i + 1); a++) { s += want[b * gx + a]; n++; }
      soft[j * gx + i] = s / n;
    }
    for (let i = 0; i < this.now.length; i++) { const d = soft[i] - this.now[i]; if (d) this.now[i] += all || Math.abs(d) < 12 ? d : Math.round(d * 0.35); }
    this.version++;
  }
  private look(u: Unit) {
    const t = this.w.terrain, { gx, gz } = this;
    let m = this.by.get(u.id); if (!m) this.by.set(u.id, m = new Uint8Array(gx * gz)); else m.fill(0);
    const ey = t.heightAt(u.cx, u.cz) + this.w.eyeHeight(u) + 0.6, range = Math.max(120, this.far * sightAt(this.w, u.cx, u.cz));
    const mark = (x: number, z: number) => { const i = clamp(Math.floor((x - t.minX) / CELL), 0, gx - 1), j = clamp(Math.floor((z - t.minZ) / CELL), 0, gz - 1); m![j * gx + i] = 1; };
    mark(u.cx, u.cz);
    for (let r = 0; r < RAYS; r++) {
      const a = r / RAYS * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
      let top = -9, vis = 1;
      for (let s = 6; s < range; s += s < 120 ? 6 : 10) {
        const x = u.cx + dx * s, z = u.cz + dz * s;
        if (!t.inBounds(x, z, 0)) break;
        const i = t.idxAt(x, z), h = t.heightAt(x, z), step = s < 120 ? 6 : 10;
        if ((h + 1.4 - ey) / s >= top && vis > 0.12) { mark(x, z); if (s > 400) mark(x + dz * 9, z - dx * 9); }
        top = Math.max(top, (h + t.block[i] - ey) / s);
        const ry = ey + top * s;
        if (t.veg[i] > 0 && ry - h < 6) vis *= 1 - Math.min(0.9, t.veg[i] * step);
        if (ry - h < 8) vis *= 1 - Math.min(0.5, this.w.smoke.density(x, z) * step);
        if (vis < 0.05) break;
      }
    }
  }
}
