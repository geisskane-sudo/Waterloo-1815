// Men thrown by shell bursts and round shot. Each is a stiff rod with a floppy middle, tumbling in the plane he was blown
// along: gravity, and at head and feet a dull bounce and the drag of the ground, until he lies still along the slope. It is
// only what is seen; the battle has already counted him, and where he fell is unchanged for the bearers (sim/rear.ts).
import type { Soldier } from '../sim/unit';

/** half his length, and half his thickness (metres) */
const L = 0.86, R = 0.15, G = 9.81, STEP = 1 / 90, SPIN = 0.27;
export interface Ground { heightAt(x: number, z: number): number; wallAt(x: number, z: number): number }

export class Thrown {
  /** the middle of him; the way he was blown; how far he is tipped that way (0 upright), rolled, and doubled up (0–1) */
  x: number; y: number; z: number; yaw: number; tip = 0; roll = 0; flop = 0;
  still = false;
  private vx: number; private vy: number; private vz: number; private spin: number; private rolling: number; private fv = 0; private age = 0; private rest = 0; private left = 0;
  /** up: how high he stands above the ground (in the saddle) */
  constructor(s: Pick<Soldier, 'x' | 'z' | 'v' | 'blast'>, private g: Ground, public at: number, up = 0) {
    const b = s.blast!, own = (k: number) => (s.v * k + 0.13) % 1;
    let dx = s.x - b.x, dz = s.z - b.z; const d = Math.hypot(dx, dz);
    if (d < 0.05) { dx = Math.sin(s.v * 40); dz = Math.cos(s.v * 40); } else { dx /= d; dz /= d; }
    const a = (own(37.7) - 0.5) * 0.7, c = Math.cos(a), q = Math.sin(a);
    [dx, dz] = [dx * c - dz * q, dx * q + dz * c];
    const out = (1.4 + 3.4 * b.k) * (0.75 + 0.5 * own(71.3));
    this.x = s.x; this.z = s.z; this.y = g.heightAt(s.x, s.z) + L + R + up; this.yaw = Math.atan2(dx, dz);
    this.vx = dx * out; this.vz = dz * out; this.vy = (0.8 + 5.6 * b.k) * (0.7 + 0.6 * own(19.9));
    // a burst takes the legs from under him, or bowls him over
    this.spin = (own(53.1) < 0.6 ? -1 : 1) * (1.2 + 5 * b.k * own(91.7)); this.rolling = (own(29.3) - 0.5) * 7 * b.k; this.fv = 5 * b.k;
  }

  /** the battle's clock may run fast or stand still */
  to(now: number) {
    this.left += Math.min(9, Math.max(0, now - this.at)); this.at = now;
    while (this.left >= STEP && !this.still) { this.left -= STEP; this.step(STEP); }
  }

  private step(dt: number) {
    this.age += dt;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    this.vy -= G * dt;
    const nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
    // against a wall he stops and drops
    if (this.g.wallAt(nx, nz) + this.g.heightAt(nx, nz) > this.y && this.g.wallAt(this.x, this.z) < 0.3) { this.vx *= -0.2; this.vz *= -0.2; this.spin *= 0.5; } else { this.x = nx; this.z = nz; }
    this.y += this.vy * dt; this.tip += this.spin * dt; this.roll += this.rolling * dt;
    let touch = 0;
    for (const e of [1, -1]) {
      const s = Math.sin(this.tip) * L * e, c = Math.cos(this.tip) * L * e;
      const px = this.x + fx * s, pz = this.z + fz * s, deep = this.g.heightAt(px, pz) + R - (this.y + c);
      if (deep > -0.05) touch++; // (a finger's breadth of rocking is not flight)
      if (deep < 0) continue;
      this.y += deep * 0.4;
      const vn = this.vy - s * this.spin; // (the end's own speed up; along, c × spin)
      if (vn < 0) {
        const j = -(vn < -1.5 ? 1.22 : 1) * vn / (1 + s * s / SPIN);
        this.vy += j; this.spin -= s * j / SPIN; this.fv += Math.min(6, j * 1.6);
        const v = this.vx * fx + this.vz * fz + c * this.spin, k = Math.max(-0.75 * j, Math.min(0.75 * j, -v / (1 + c * c / SPIN)));
        this.vx += fx * k; this.vz += fz * k; this.spin += c * k / SPIN;
      }
    }
    if (touch) { const k = Math.exp(-dt * (touch > 1 ? 7 : 2.2)); this.vx *= k; this.vz *= k; this.spin *= k; this.rolling *= Math.exp(-dt * 6); }
    // knees and arms fold at every knock and fall loose again
    this.fv += (-46 * this.flop - 5 * this.fv) * dt + Math.abs(this.spin) * 0.6 * dt; this.flop = Math.max(-0.1, Math.min(1, this.flop + this.fv * dt));
    if (touch === 2 && Math.abs(this.spin) < 0.6 && Math.hypot(this.vx, this.vy, this.vz) < 0.6) this.rest += dt; else this.rest = 0;
    if (this.rest > 0.25 || this.age > 9) this.settle();
  }

  /** lies along the ground, on his back or his face */
  private settle() {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), h = (k: number) => this.g.heightAt(this.x + fx * k, this.z + fz * k);
    const head = Math.sin(this.tip) >= 0 ? 1 : -1, rise = Math.atan((h(L * head) - h(-L * head)) / (2 * L));
    const lie = head * (Math.PI / 2 - rise), turn = Math.PI * 2;
    this.tip = lie + Math.round((this.tip - lie) / turn) * turn;
    this.y = Math.max(h(0), (h(L) + h(-L)) / 2) + R; this.still = true;
  }
}
