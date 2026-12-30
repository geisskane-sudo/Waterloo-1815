// Isometric-style RTS camera: orbit around a ground target with smoothed pan, zoom, rotation and tilt.
import { mat4, perspective, lookAt, multiply, invert, transformPoint, clamp, lerp } from '../core/math';
import type { Terrain } from '../terrain/terrain';
import { Ground } from '../terrain/terrain';

/** the player on foot at the headquarters: where he stands, how fast he goes, and the staff he walks with */
export interface Walker { x: number; z: number; y: number; yaw: number; look: number; v: number; phase: number; }
/** paces, m/s: a brisk walk, and running (Shift) */
const WALK = 2.2, RUN = 5.5;
/** the most an officer's telescope of the day would magnify and still be held by hand */
export const GLASS_MAX = 20;

export class RTSCamera {
  // current
  tx = 0; tz = 0; ty = 0; yaw = 0; pitch = 0.9; dist = 450;
  // goals
  gx = 0; gz = 0; gyaw = 0; gpitch = 0.9; gdist = 450;
  manualPitch = false;
  fov = 0.8;
  aspect = 1;
  width = 1; height = 1;
  view = mat4(); proj = mat4(); vp = mat4(); inv = mat4();
  ex = 0; ey = 0; ez = 0;
  private v4 = new Float32Array(4);

  constructor(private terrain: Terrain) {}

  // ---- at the headquarters (owner, 2026-12-26; it replaced a war correspondent who could be set down anywhere): the
  // player is one of the commander's staff and sees the battle through his own eyes. He walks where he likes, and
  // goes along with the headquarters when it moves. Nobody can see or harm him.
  ride: Walker | null = null;
  /** where the headquarters is now (hud.ts keeps it up to date) */
  hqAt: { x: number; z: number } | null = null;
  private hqWas: { x: number; z: number } | null = null; private hqS = { x: 0, z: 0 };
  /** controls, set by the input each frame: forward and sideways (−1 to 1), running, turning; or a thumb-stick */
  walk = { f: 0, r: 0, run: false, turn: 0 };
  rideStick: { x: number; y: number } | null = null;
  /** the telescope: how much it magnifies (wheel, pinch), 1 = the naked eye */
  glass = 1; private gGlass = 1; private gYaw = 0; private gLook = 0; private sway = 0;
  get riding() { return !!this.ride; }
  zoomGlass(f: number) { this.gGlass = clamp(this.gGlass * f, 1, GLASS_MAX); if (this.gGlass < 1.08) this.gGlass = 1; }
  startRide(x: number, z: number, yaw: number) {
    let px = x, pz = z;
    for (let r = 0; r < 200 && this.blocked(px, pz); r += 6) { const a = r * 0.7; px = x + Math.sin(a) * r; pz = z + Math.cos(a) * r; }
    this.ride = { x: px, z: pz, yaw, look: 0, v: 0, phase: 0, y: this.terrain.heightAt(px, pz) };
    this.gYaw = yaw; this.gLook = 0; this.glass = this.gGlass = 1; this.hqWas = null;
  }
  stopRide() {
    const r = this.ride; if (!r) return;
    this.ride = null; this.glass = this.gGlass = 1; this.rideStick = null;
    // back to the ordinary view, over where he stood
    this.gx = this.tx = r.x; this.gz = this.tz = r.z; this.gyaw = this.yaw = r.yaw + Math.PI;
    this.gdist = this.dist = 140; this.manualPitch = false; this.gpitch = this.pitch = this.autoPitch(140); this.glookUp = this.lookUp = 0;
  }
  private blocked(x: number, z: number) {
    const t = this.terrain;
    // he goes where a hillman can, never up a sheer face, through a wall or a house, or into deep water
    return !t.inBounds(x, z, 6) || t.isSolid(x, z) || t.groundAt(x, z) === Ground.Water || t.isSheer(x, z) || t.slopeAt(x, z) > 1.2;
  }
  /** a step, sliding along whatever is in the way */
  private step(dx: number, dz: number) {
    const r = this.ride!;
    if (!this.blocked(r.x + dx, r.z + dz)) { r.x += dx; r.z += dz; }
    else if (!this.blocked(r.x + dx, r.z)) r.x += dx;
    else if (!this.blocked(r.x, r.z + dz)) r.z += dz;
  }
  private updateRide(dt: number) {
    const r = this.ride!, t = this.terrain, k = 1 - Math.exp(-dt * 14);
    this.gYaw += this.walk.turn * dt * 1.4 / this.glass;
    r.yaw += (this.gYaw - r.yaw) * k; r.look += (this.gLook - r.look) * k;
    this.glass *= Math.pow(this.gGlass / this.glass, 1 - Math.exp(-dt * 6));
    // forward and sideways as he faces
    let f = this.walk.f, s = this.walk.r, pace = this.walk.run ? RUN : WALK;
    if (this.rideStick) { f = -this.rideStick.y; s = this.rideStick.x; const m = Math.min(1, Math.hypot(f, s)); pace = m < 0.15 ? 0 : m < 0.8 ? WALK * m / 0.8 : RUN; }
    const m = Math.hypot(f, s), sy = Math.sin(r.yaw), cy = Math.cos(r.yaw);
    let want = 0, dx = 0, dz = 0;
    if (m > 0.05 && pace) { dx = (sy * f - cy * s) / m; dz = (cy * f + sy * s) / m; want = pace * Math.max(0.35, t.speedFactor(r.x, r.z, dx, dz, 'foot', 1)); }
    r.v += clamp(want - r.v, -dt * 20, dt * 12);
    if (want > 0) this.step(dx * r.v * dt, dz * r.v * dt);
    // the staff ride on: he goes with them, unless he has walked off by himself
    const at = this.hqAt, h = this.hqS;
    if (at) {
      if (!this.hqWas || Math.hypot(at.x - h.x, at.z - h.z) > 60) { h.x = at.x; h.z = at.z; this.hqWas = null; } // (another headquarters)
      const q = 1 - Math.exp(-dt * 6), was = this.hqWas; h.x += (at.x - h.x) * q; h.z += (at.z - h.z) * q;
      if (was && want === 0 && Math.hypot(r.x - h.x, r.z - h.z) < 45) { const mx = h.x - was.x, mz = h.z - was.z; if (Math.hypot(mx, mz) < 12) this.step(mx, mz); }
      this.hqWas = { x: h.x, z: h.z };
    }
    r.phase += dt * (r.v < 0.3 ? 0 : 3 + r.v * 0.9);
    r.y += (t.heightAt(r.x, r.z) - r.y) * k;
    // a telescope held in the hand is never quite still
    this.sway += dt; const w = this.glass > 1.25 ? 0.0011 * Math.min(1, this.glass / 8) : 0;
    const yaw = r.yaw + w * (Math.sin(this.sway * 0.9) + 0.5 * Math.sin(this.sway * 2.3)), pitch = clamp(r.look, -1.1, 0.9) + w * 0.8 * Math.sin(this.sway * 1.3 + 1);
    const ex = r.x, ez = r.z, ey = r.y + 1.65 + (r.v > 0.5 ? Math.abs(Math.sin(r.phase)) * (r.v > 4 ? 0.06 : 0.03) / this.glass : 0);
    this.ex = ex; this.ey = ey; this.ez = ez;
    // the ordinary target stays on him, so the sound, the minimap and the snow go with him
    this.tx = this.gx = r.x; this.tz = this.gz = r.z; this.ty = r.y; this.dist = this.gdist = 4; this.yaw = this.gyaw = r.yaw + Math.PI;
    const cp = Math.cos(pitch);
    lookAt(this.view, ex, ey, ez, ex + Math.sin(yaw) * cp * 100, ey + Math.sin(pitch) * 100, ez + Math.cos(yaw) * cp * 100);
    perspective(this.proj, 1.0 / this.glass, this.aspect, 0.3, 6000);
    multiply(this.vp, this.proj, this.view);
    invert(this.inv, this.vp);
  }

  setTarget(x: number, z: number, snap = false) { this.gx = x; this.gz = z; if (snap) { this.tx = x; this.tz = z; } }
  /** pitch follows zoom (closer → lower, more cinematic) unless the player tilted manually */
  autoPitch(d: number) { return lerp(0.42, 1.1, clamp((d - 40) / 900, 0, 1)); }

  pan(right: number, fwd: number) {
    const s = this.gdist * 0.9;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = -fz, rz = fx;
    this.gx += (rx * right + fx * fwd) * s; this.gz += (rz * right + fz * fwd) * s;
  }
  rotate(d: number) { if (this.ride) { this.gYaw += d / this.glass; return; } this.gyaw += d; }
  /** look-at height above the ground target (m); raising it tilts the view up toward the sky */
  lookUp = 0; glookUp = 0;
  tilt(d: number) {
    if (this.ride) { this.gLook = clamp(this.gLook - d / this.glass, -1.1, 0.9); return; }
    this.manualPitch = true;
    // below the lowest orbit pitch, further tilting raises the look-at point so the horizon and sky come into view
    if (this.gpitch <= 0.06 && d < 0) { this.glookUp = clamp(this.glookUp - d * this.gdist * 0.8, 0, this.gdist * 0.42); return; }
    if (this.glookUp > 0 && d > 0) { this.glookUp = clamp(this.glookUp - d * this.gdist * 0.8, 0, this.gdist * 0.42); return; }
    this.gpitch = clamp(this.gpitch + d, 0.06, 1.45);
  }
  zoom(f: number) {
    if (this.ride) { this.zoomGlass(1 / f); return; }
    this.gdist = clamp(this.gdist * f, 14, 1300);
    if (!this.manualPitch) this.gpitch = this.autoPitch(this.gdist);
  }
  preset(kind: 'tactical' | 'close') {
    this.manualPitch = false; this.glookUp = 0;
    this.gdist = kind === 'tactical' ? 950 : 110;
    this.gpitch = this.autoPitch(this.gdist);
  }

  update(dt: number, w: number, h: number) {
    this.width = w; this.height = h; this.aspect = w / Math.max(1, h);
    if (this.ride) { this.updateRide(dt); return; }
    const k = 1 - Math.exp(-dt * 7);
    const t = this.terrain;
    const m = 40;
    this.gx = clamp(this.gx, t.minX + m, -t.minX - m); this.gz = clamp(this.gz, t.minZ + m, -t.minZ - m);
    this.tx += (this.gx - this.tx) * k; this.tz += (this.gz - this.tz) * k;
    this.yaw += (this.gyaw - this.yaw) * k;
    this.pitch += (this.gpitch - this.pitch) * k;
    this.lookUp += (this.glookUp - this.lookUp) * k;
    this.dist += (this.gdist - this.dist) * k;
    const groundY = t.heightAt(this.tx, this.tz);
    this.ty += (groundY - this.ty) * (1 - Math.exp(-dt * 4));
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    this.ex = this.tx + Math.sin(this.yaw) * cp * this.dist;
    this.ez = this.tz + Math.cos(this.yaw) * cp * this.dist;
    this.ey = this.ty + sp * this.dist;
    const floor = t.heightAt(this.ex, this.ez) + 2.2;
    if (this.ey < floor) this.ey = floor;
    lookAt(this.view, this.ex, this.ey, this.ez, this.tx, this.ty + this.lookUp, this.tz);
    perspective(this.proj, this.fov, this.aspect, 1.5, 6000);
    multiply(this.vp, this.proj, this.view);
    invert(this.inv, this.vp);
  }

  /** world → screen pixels; returns null if behind camera */
  project(x: number, y: number, z: number): { x: number; y: number; d: number } | null {
    const v = transformPoint(this.vp, x, y, z, this.v4);
    if (v[3] <= 0.1) return null;
    return { x: (v[0] / v[3] * 0.5 + 0.5) * this.width, y: (1 - (v[1] / v[3] * 0.5 + 0.5)) * this.height, d: v[3] };
  }

  ray(sx: number, sy: number) {
    const nx = (sx / this.width) * 2 - 1, ny = 1 - (sy / this.height) * 2;
    const a = transformPoint(this.inv, nx, ny, -1, new Float32Array(4));
    const b = transformPoint(this.inv, nx, ny, 1, new Float32Array(4));
    const ox = a[0] / a[3], oy = a[1] / a[3], oz = a[2] / a[3];
    let dx = b[0] / b[3] - ox, dy = b[1] / b[3] - oy, dz = b[2] / b[3] - oz;
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    return { ox, oy, oz, dx, dy, dz };
  }

  /** intersect screen ray with terrain */
  pickGround(sx: number, sy: number): { x: number; z: number; y: number } | null {
    const r = this.ray(sx, sy);
    const t = this.terrain;
    let prev = 0;
    for (let s = 2; s < 5000; s *= 1.02) {
      const x = r.ox + r.dx * s, y = r.oy + r.dy * s, z = r.oz + r.dz * s;
      if (y < t.heightAt(x, z)) {
        let lo = prev, hi = s;
        for (let i = 0; i < 18; i++) {
          const m = (lo + hi) / 2, mx = r.ox + r.dx * m, my = r.oy + r.dy * m, mz = r.oz + r.dz * m;
          if (my < t.heightAt(mx, mz)) hi = m; else lo = m;
        }
        const x2 = r.ox + r.dx * hi, z2 = r.oz + r.dz * hi;
        if (!t.inBounds(x2, z2)) return null;
        return { x: x2, z: z2, y: t.heightAt(x2, z2) };
      }
      prev = s;
      if (s > 2 && y < -50) break;
      s += 1;
    }
    return null;
  }
}
