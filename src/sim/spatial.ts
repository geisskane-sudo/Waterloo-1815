// Uniform-grid spatial hash over all living soldiers, rebuilt every tick (linked lists in typed arrays).
import type { Unit, Soldier } from './unit';

export interface Entry { u: Unit; s: Soldier; }

export class SpatialHash {
  readonly cell = 4;
  readonly gx: number; readonly gz: number;
  private head: Int32Array;
  private next: Int32Array;
  entries: Entry[] = [];
  constructor(private minX: number, private minZ: number, width: number, depth: number) {
    this.gx = Math.ceil(width / this.cell) + 1; this.gz = Math.ceil(depth / this.cell) + 1;
    this.head = new Int32Array(this.gx * this.gz);
    this.next = new Int32Array(4096);
  }
  register(units: Unit[]) {
    this.entries = [];
    for (const u of units) for (const s of u.soldiers) if (s.kind !== 'gun') this.entries.push({ u, s });
    if (this.next.length < this.entries.length) this.next = new Int32Array(this.entries.length * 2);
  }
  private ci(x: number, z: number) {
    const i = Math.max(0, Math.min(this.gx - 1, Math.floor((x - this.minX) / this.cell)));
    const j = Math.max(0, Math.min(this.gz - 1, Math.floor((z - this.minZ) / this.cell)));
    return j * this.gx + i;
  }
  rebuild() {
    this.head.fill(-1);
    const e = this.entries;
    for (let k = 0; k < e.length; k++) {
      const { u, s } = e[k];
      if (!s.alive || u.removed) continue;
      const c = this.ci(s.x, s.z);
      this.next[k] = this.head[c]; this.head[c] = k;
    }
  }
  /** visit entries within radius r of (x,z) */
  query(x: number, z: number, r: number, cb: (e: Entry, d2: number) => void) {
    const r2 = r * r;
    const i0 = Math.max(0, Math.floor((x - r - this.minX) / this.cell)), i1 = Math.min(this.gx - 1, Math.floor((x + r - this.minX) / this.cell));
    const j0 = Math.max(0, Math.floor((z - r - this.minZ) / this.cell)), j1 = Math.min(this.gz - 1, Math.floor((z + r - this.minZ) / this.cell));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++)
        for (let k = this.head[j * this.gx + i]; k !== -1; k = this.next[k]) {
          const en = this.entries[k];
          const dx = en.s.x - x, dz = en.s.z - z, d2 = dx * dx + dz * dz;
          if (d2 <= r2) cb(en, d2);
        }
  }
  nearestEnemy(x: number, z: number, r: number, side: string, onlyUnit?: Unit): Entry | null {
    let best: Entry | null = null, bd = Infinity;
    this.query(x, z, r, (e, d2) => {
      if (e.u.side === side || d2 >= bd) return;
      if (onlyUnit && e.u !== onlyUnit) return;
      bd = d2; best = e;
    });
    return best;
  }
}
