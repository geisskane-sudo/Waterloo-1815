// Black-powder smoke as a coarse density grid that drifts with the wind and dissipates.
// Smoke reduces line of sight and therefore accuracy — one reason period doctrine paced volleys.
import type { Terrain, Obscurant } from '../terrain/terrain';

const CELL = 16;

export class SmokeField implements Obscurant {
  readonly gx: number; readonly gz: number;
  d: Float32Array;
  private tmp: Float32Array;
  private acc = 0;
  private offX = 0; private offZ = 0;
  constructor(private t: Terrain, public wind: { x: number; z: number }) {
    this.gx = Math.ceil(t.width / CELL); this.gz = Math.ceil(t.depth / CELL);
    this.d = new Float32Array(this.gx * this.gz);
    this.tmp = new Float32Array(this.gx * this.gz);
  }
  private idx(x: number, z: number) {
    const i = Math.floor((x - this.t.minX) / CELL), j = Math.floor((z - this.t.minZ) / CELL);
    if (i < 0 || j < 0 || i >= this.gx || j >= this.gz) return -1;
    return j * this.gx + i;
  }
  add(x: number, z: number, amount: number) { const i = this.idx(x, z); if (i >= 0) this.d[i] += amount; }
  /** attenuation per metre */
  density(x: number, z: number) { const i = this.idx(x, z); return i < 0 ? 0 : Math.min(0.08, this.d[i] * 0.0007); }
  step(dt: number) {
    this.acc += dt;
    if (this.acc < 0.5) return;
    const h = this.acc; this.acc = 0;
    const decay = Math.exp(-h / 30);
    this.offX += this.wind.x * h; this.offZ += this.wind.z * h;
    const sx = Math.trunc(this.offX / CELL), sz = Math.trunc(this.offZ / CELL);
    this.offX -= sx * CELL; this.offZ -= sz * CELL;
    const { gx, gz, d, tmp } = this;
    tmp.fill(0);
    for (let j = 0; j < gz; j++)
      for (let i = 0; i < gx; i++) {
        const v = d[j * gx + i] * decay;
        if (v < 0.01) continue;
        // diffuse slightly into neighbours while advecting
        const ni = i + sx, nj = j + sz;
        const spread = v * 0.06;
        const put = (a: number, b: number, w: number) => { if (a >= 0 && b >= 0 && a < gx && b < gz) tmp[b * gx + a] += w; };
        put(ni, nj, v - spread * 4);
        put(ni + 1, nj, spread); put(ni - 1, nj, spread); put(ni, nj + 1, spread); put(ni, nj - 1, spread);
      }
    this.d.set(tmp);
  }
}
