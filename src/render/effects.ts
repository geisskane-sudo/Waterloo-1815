// Particle effects driven by simulation events: muzzle flashes, black-powder smoke, dust, shell bursts.
import type { GameEvent } from '../sim/world';
import type { Terrain } from '../terrain/terrain';

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; s0: number; s1: number; life: number; age: number; r: number; g: number; b: number; a: number; emissive: boolean; id: number; drag: number; }

const MAX = 9000;

/** blood stains and sprays (owner's request, 2026-11-18), switched in Options and saved in browser storage */
const BLOOD_KEY = 'waterloo.blood';
export function bloodEnabled(): boolean { try { return localStorage.getItem(BLOOD_KEY) !== '0'; } catch { return true; } }
export function setBloodEnabled(on: boolean) { try { localStorage.setItem(BLOOD_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ } }

export interface Stain { x: number; y: number; z: number; yaw: number; s: number; age: number; shade: number; }
const STAIN_LIFE = 150, MAX_STAINS = 700;

export class Effects {
  ps: P[] = [];
  /** dark stains on the ground where men fell; they fade (shrink) after a couple of minutes */
  stains: Stain[] = [];
  blood = bloodEnabled();
  data = new Float32Array(MAX * 8);
  count = 0;
  constructor(private terrain: Terrain, private wind: { x: number; z: number }) {}

  private add(p: Partial<P> & { x: number; y: number; z: number }) {
    if (this.ps.length >= MAX) this.ps.shift();
    this.ps.push({ vx: 0, vy: 0, vz: 0, s0: 1, s1: 1, life: 1, age: 0, r: 1, g: 1, b: 1, a: 1, emissive: false, drag: 0.5, id: this.nextId = (this.nextId + 1) % 64, ...p });
  }
  private nextId = 0; // each puff keeps its own shape (0–63), sent with its colour: see POINT_VS
  private rnd(a: number, b: number) { return a + Math.random() * (b - a); }

  smoke(x: number, y: number, z: number, size: number, life: number, grey: number, alpha: number) {
    this.add({ x, y, z, vx: this.rnd(-0.3, 0.3), vy: this.rnd(0.15, 0.5), vz: this.rnd(-0.3, 0.3), s0: size * 0.5, s1: size * 2.2, life: life * this.rnd(0.8, 1.2), r: grey, g: grey * 0.98, b: grey * 0.95, a: alpha, drag: 0.2 });
  }

  /** shells burst since the last frame, and (n 0) shot that only struck the ground, for the men near them (see Renderer.knockDown) */
  blasts: { x: number; z: number; n: number }[] = [];
  handle(e: GameEvent) {
    switch (e.type) {
      case 'shot': {
        const fx = e.x + (e.dx ?? 0) * 1.0, fz = e.z + (e.dz ?? 0) * 1.0;
        this.add({ x: fx, y: e.y, z: fz, s0: 0.9, s1: 0.4, life: 0.09, r: 1, g: 0.9, b: 0.55, a: 1, emissive: true });
        // black powder: a thick puff blown forward from the muzzle, then a low bank that lingers and drifts
        // with the wind along the firing line (bigger and longer-lived since 2026-11-18, owner's request)
        this.add({ x: fx, y: e.y, z: fz, vx: (e.dx ?? 0) * this.rnd(4, 6.5), vy: 0.35, vz: (e.dz ?? 0) * this.rnd(4, 6.5), s0: 2, s1: this.rnd(12, 16), life: this.rnd(14, 24), r: 0.95, g: 0.93, b: 0.9, a: 0.58, drag: 0.8 });
        if (Math.random() < 0.6) this.add({ x: fx + (e.dx ?? 0) * 2, y: e.y - 0.4, z: fz + (e.dz ?? 0) * 2, vx: (e.dx ?? 0) * 1.5, vy: 0.08, vz: (e.dz ?? 0) * 1.5, s0: 4, s1: this.rnd(18, 26), life: this.rnd(28, 45), r: 0.9, g: 0.89, b: 0.87, a: 0.3, drag: 0.5 });
        break;
      }
      case 'cannon': {
        const fx = e.x + (e.dx ?? 0) * 0.5, fz = e.z + (e.dz ?? 0) * 0.5;
        this.add({ x: fx, y: e.y, z: fz, s0: 4, s1: 1.5, life: 0.14, r: 1, g: 0.85, b: 0.5, a: 1, emissive: true });
        for (let i = 0; i < 14; i++) this.add({ x: fx, y: e.y, z: fz, vx: (e.dx ?? 0) * this.rnd(3, 10) + this.rnd(-1.5, 1.5), vy: this.rnd(0.2, 1.4), vz: (e.dz ?? 0) * this.rnd(3, 10) + this.rnd(-1.5, 1.5), s0: 3.5, s1: this.rnd(20, 32), life: this.rnd(22, 38), r: 0.94, g: 0.92, b: 0.89, a: 0.6, drag: 0.7 });
        break;
      }
      case 'burst': {
        if (e.shell === 'shrapnel') {
          this.add({ x: e.x, y: e.y, z: e.z, s0: 2.5, s1: 1, life: 0.12, r: 1, g: 0.8, b: 0.45, a: 1, emissive: true });
          for (let i = 0; i < 6; i++) this.smoke(e.x + this.rnd(-1.5, 1.5), e.y + this.rnd(-1, 1), e.z + this.rnd(-1.5, 1.5), 4.5, 12, 0.93, 0.65);
        } else {
          this.blasts.push({ x: e.x, z: e.z, n: e.n ?? 1 });
          this.add({ x: e.x, y: e.y + 1, z: e.z, s0: 5, s1: 2, life: 0.15, r: 1, g: 0.65, b: 0.3, a: 1, emissive: true });
          for (let i = 0; i < 12; i++) this.add({ x: e.x, y: e.y + 0.5, z: e.z, vx: this.rnd(-2.2, 2.2), vy: this.rnd(3, 11), vz: this.rnd(-2.2, 2.2), s0: 1.3, s1: this.rnd(7, 12), life: this.rnd(4, 9), r: 0.42, g: 0.36, b: 0.3, a: 0.6, drag: 1.2 }); // a tall, narrow spout, so the men thrown aside are seen
          for (let i = 0; i < 4; i++) this.smoke(e.x + this.rnd(-1.5, 1.5), e.y + 2.5, e.z + this.rnd(-1.5, 1.5), 3, 14, 0.6, 0.35);
          for (let i = 0; i < 10; i++) this.add({ x: e.x, y: e.y + 0.5, z: e.z, vx: this.rnd(-8, 8), vy: this.rnd(4, 12), vz: this.rnd(-8, 8), s0: 0.35, s1: 0.3, life: this.rnd(0.8, 1.6), r: 0.3, g: 0.25, b: 0.2, a: 1, drag: 0.1 });
        }
        break;
      }
      case 'collapse': {
        // a wall breached or a house brought down: a column of mud-brick dust, rubble thrown out, a pall that drifts
        const R = Math.max(3, (e.n ?? 5) / 2), k = e.big ? 1.4 : 1;
        for (let i = 0; i < 26 * k; i++) this.add({ x: e.x + this.rnd(-R, R), y: e.y + this.rnd(0.3, 2), z: e.z + this.rnd(-R, R), vx: this.rnd(-2.5, 2.5), vy: this.rnd(1.5, 6), vz: this.rnd(-2.5, 2.5), s0: this.rnd(2, 4), s1: this.rnd(10, 18) * k, life: this.rnd(8, 20), r: 0.6, g: 0.52, b: 0.4, a: 0.65, drag: 1 });
        for (let i = 0; i < 18 * k; i++) this.add({ x: e.x + this.rnd(-R, R) * 0.5, y: e.y + 1, z: e.z + this.rnd(-R, R) * 0.5, vx: this.rnd(-7, 7), vy: this.rnd(3, 10), vz: this.rnd(-7, 7), s0: 0.45, s1: 0.4, life: this.rnd(0.8, 1.8), r: 0.42, g: 0.34, b: 0.26, a: 1, drag: 0.1 });
        for (let i = 0; i < 6 * k; i++) this.smoke(e.x + this.rnd(-R, R), e.y + 1.5, e.z + this.rnd(-R, R), 8, 26, 0.7, 0.4);
        break;
      }
      case 'impact':
        this.blasts.push({ x: e.x, z: e.z, n: 0 });
        for (let i = 0; i < 5; i++) this.add({ x: e.x, y: e.y + 0.3, z: e.z, vx: this.rnd(-2, 2), vy: this.rnd(1, 4), vz: this.rnd(-2, 2), s0: 1, s1: 4, life: this.rnd(1.5, 3), r: 0.62, g: 0.53, b: 0.42, a: 0.6, drag: 1.5 });
        break;
      case 'dust':
        // the dust of a body on the march: a tan pall that hangs and drifts (sim/sight.ts)
        if (e.shell === 'march') {
          const k = Math.min(1, e.n ?? 0.5);
          for (let i = 0; i < 4; i++) {
            const x = e.x + this.rnd(-12, 12), z = e.z + this.rnd(-8, 8);
            this.add({ x, y: this.terrain.heightAt(x, z) + 0.6, z, vx: this.rnd(-0.4, 0.4), vy: this.rnd(0.1, 0.35), vz: this.rnd(-0.4, 0.4), s0: 2.5, s1: this.rnd(8, 15) * (0.6 + 0.5 * k), life: this.rnd(8, 16), r: 0.74, g: 0.64, b: 0.49, a: 0.1 + 0.17 * k, drag: 0.5 });
          }
          break;
        }
        this.add({ x: e.x, y: e.y + 0.3, z: e.z, vy: this.rnd(0.5, 1.5), s0: 0.4, s1: 1.8, life: this.rnd(0.8, 1.4), r: 0.66, g: 0.57, b: 0.45, a: 0.55, drag: 2 });
        break;
      case 'death': {
        if (!this.blood) break;
        const gy = this.terrain.heightAt(e.x, e.z);
        // a brief spray, then a stain or two where he lies; muted brown-red, in keeping with the engravings
        for (let i = 0; i < 6; i++) this.add({ x: e.x + this.rnd(-0.2, 0.2), y: gy + this.rnd(0.8, 1.3), z: e.z + this.rnd(-0.2, 0.2), vx: this.rnd(-1.6, 1.6), vy: this.rnd(0.5, 2.2), vz: this.rnd(-1.6, 1.6), s0: this.rnd(0.25, 0.45), s1: 0.15, life: this.rnd(0.5, 0.9), r: 0.42, g: 0.05, b: 0.04, a: 0.95, drag: 0.6 });
        for (let i = 0; i < 2; i++) {
          if (this.stains.length >= MAX_STAINS) this.stains.shift();
          this.stains.push({ x: e.x + this.rnd(-0.6, 0.6), y: gy, z: e.z + this.rnd(-0.6, 0.6), yaw: this.rnd(0, 6.28), s: this.rnd(0.45, 0.9), age: 0, shade: this.rnd(0.75, 1.1) });
        }
        break;
      }
      case 'charge': case 'melee':
        for (let i = 0; i < (e.big ? 14 : 6); i++) this.add({ x: e.x + this.rnd(-12, 12), y: e.y + 0.5, z: e.z + this.rnd(-8, 8), vy: this.rnd(0.3, 1), s0: 2, s1: 7, life: this.rnd(2, 4), r: 0.66, g: 0.58, b: 0.47, a: 0.35, drag: 1 });
        break;
    }
  }

  /** where a man thrown by a shell came to rest: a puff of dust, and a stain if they are shown */
  stain(x: number, z: number) {
    const y = this.terrain.heightAt(x, z); this.footDust(x, y, z);
    if (!this.blood) return;
    if (this.stains.length >= MAX_STAINS) this.stains.shift();
    this.stains.push({ x, y, z, yaw: this.rnd(0, 6.28), s: this.rnd(0.45, 0.8), age: 0, shade: this.rnd(0.75, 1.1) });
  }
  /** dust kicked up by galloping horses / running men */
  footDust(x: number, y: number, z: number) {
    this.add({ x: x + this.rnd(-0.5, 0.5), y: y + 0.2, z: z + this.rnd(-0.5, 0.5), vy: this.rnd(0.2, 0.6), s0: 0.8, s1: 3, life: this.rnd(1, 2), r: 0.68, g: 0.6, b: 0.48, a: 0.25, drag: 1 });
  }
  projectile(x: number, y: number, z: number) {
    this.add({ x, y, z, s0: 0.6, s1: 1.4, life: 0.5, r: 0.82, g: 0.82, b: 0.8, a: 0.3, drag: 1 });
  }

  update(dt: number) {
    for (const s of this.stains) s.age += dt;
    while (this.stains.length && this.stains[0].age > STAIN_LIFE) this.stains.shift();
    if (!this.blood && this.stains.length) this.stains.length = 0;
    const wx = this.wind.x, wz = this.wind.z;
    let n = 0;
    const d = this.data;
    const keep: P[] = [];
    for (const p of this.ps) {
      p.age += dt;
      if (p.age >= p.life) continue;
      keep.push(p);
      const k = Math.exp(-p.drag * dt);
      p.vx = p.vx * k + wx * (1 - k); p.vz = p.vz * k + wz * (1 - k);
      p.vy = p.vy * k + (p.s1 > 2 ? 0.25 : -3) * (1 - k);
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const gy = this.terrain.heightAt(p.x, p.z);
      if (p.y < gy + 0.1) { p.y = gy + 0.1; p.vy = Math.abs(p.vy) * 0.2; }
      const t = p.age / p.life;
      const size = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
      const a = p.a * (p.emissive ? 1 - t : t < 0.1 ? t / 0.1 : 1 - (t - 0.1) / 0.9);
      if (n >= MAX) continue;
      const o = n * 8;
      d[o] = p.x; d[o + 1] = p.y; d[o + 2] = p.z; d[o + 3] = size;
      d[o + 4] = p.r + p.id * 4; d[o + 5] = p.g; d[o + 6] = p.b; d[o + 7] = p.emissive ? a + 2 : a;
      n++;
    }
    this.ps = keep;
    this.count = n;
  }
}
