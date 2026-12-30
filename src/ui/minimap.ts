// Battlefield minimap: hill-shaded terrain, objectives, units (enemies only when spotted) and camera view.
import type { World } from '../sim/world';
import type { RTSCamera } from '../render/camera';
import type { Input } from './input';
import { Ground } from '../terrain/terrain';

export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private W: number; private H: number;
  private drag = false;

  constructor(private canvas: HTMLCanvasElement, private w: World, private cam: RTSCamera, private input: Input) {
    const t = w.terrain;
    this.W = canvas.width = 240; this.H = canvas.height = Math.round(240 * t.depth / t.width);
    this.ctx = canvas.getContext('2d')!;
    this.bg = document.createElement('canvas');
    this.bg.width = this.W; this.bg.height = this.H;
    const g = this.bg.getContext('2d')!;
    const img = g.createImageData(this.W, this.H);
    for (let py = 0; py < this.H; py++)
      for (let px = 0; px < this.W; px++) {
        const x = t.minX + (px + 0.5) / this.W * t.width, z = t.minZ + (py + 0.5) / this.H * t.depth;
        const h = t.heightAt(x, z);
        const sh = (t.heightAt(x - 6, z - 6) - t.heightAt(x + 6, z + 6)) / 12;
        const gr = t.groundAt(x, z);
        let r = 150, gg = 132, b = 104;
        if (gr === Ground.Field) { r = 110; gg = 130; b = 70; }
        else if (gr === Ground.Track) { r = 190; gg = 170; b = 130; }
        else if (gr === Ground.Village) { r = 120; gg = 95; b = 70; }
        else if (gr === Ground.Cliff || gr === Ground.Scree) { r = 125; gg = 118; b = 108; }
        else if (gr === Ground.Water) { r = 70; gg = 95; b = 120; }
        else if (gr === Ground.Ford) { r = 150; gg = 150; b = 140; }
        else if (gr === Ground.Orchard) { r = 90; gg = 115; b = 60; }
        else if (gr === Ground.Crop) { r = 196; gg = 160; b = 70; }
        else if (gr === Ground.Ploughed) { r = 120; gg = 92; b = 66; }
        else if (gr === Ground.Flooded) { r = 96; gg = 118; b = 120; }
        else if (gr === Ground.Bank || gr === Ground.Ditch) { r = 118; gg = 120; b = 74; }
        else if (gr === Ground.Forest) { r = 62; gg = 84; b = 50; }
        else if (gr === Ground.Nullah) { r = 110; gg = 96; b = 80; }
        else if (gr === Ground.Vineyard) { r = 92; gg = 104; b = 58; }
        else if (gr === Ground.Green) { r = 104; gg = 138; b = 62; }
        else if (gr === Ground.Karez) { r = 196; gg = 178; b = 140; }
        // snow lies on everything but water, rock faces and the pine woods
        if (this.w.cond.weather === 'snow' && gr !== Ground.Water && gr !== Ground.Cliff && gr !== Ground.Forest) { r += (215 - r) * 0.7; gg += (218 - gg) * 0.7; b += (224 - b) * 0.7; }
        const k = Math.max(0.35, Math.min(1.25, 0.62 + Math.min(0.35, h / 900) + sh * 0.7));
        const i = (py * this.W + px) * 4;
        img.data[i] = r * k; img.data[i + 1] = gg * k; img.data[i + 2] = b * k; img.data[i + 3] = 255;
      }
    g.putImageData(img, 0, 0);
    canvas.addEventListener('mousedown', e => { e.stopPropagation(); if (input.scoutMode) { input.scoutTo(this.toWorld(e), this.w.terrain.width / this.canvas.getBoundingClientRect().width * 7); return; } this.drag = true; this.jump(e); });
    window.addEventListener('mousemove', e => { if (this.drag) this.jump(e); });
    window.addEventListener('mouseup', () => { this.drag = false; });
    canvas.addEventListener('contextmenu', e => {
      e.preventDefault();
      const p = this.toWorld(e);
      if (input.scoutMode) return;
      input.moveTo(p.x, p.z, e.shiftKey || input.touchQueue);
    });
  }
  private toWorld(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect(), t = this.w.terrain;
    return { x: t.minX + (e.clientX - r.left) / r.width * t.width, z: t.minZ + (e.clientY - r.top) / r.height * t.depth };
  }
  private jump(e: MouseEvent) {
    const p = this.toWorld(e);
    // riding: the rider is set down there (he goes where he likes; nobody sees him)
    if (this.cam.ride) { return; }
    this.cam.setTarget(p.x, p.z);
  }
  private px(x: number) { return (x - this.w.terrain.minX) / this.w.terrain.width * this.W; }
  private py(z: number) { return (z - this.w.terrain.minZ) / this.w.terrain.depth * this.H; }

  /** ground none of the player's men can see lies in shade */
  private dark?: { cv: HTMLCanvasElement; v: number };
  private shade() {
    const s = this.w.viewshed; if (!s) return;
    this.dark ??= { cv: Object.assign(document.createElement('canvas'), { width: s.gx, height: s.gz }), v: -1 };
    if (this.dark.v !== s.version) {
      this.dark.v = s.version;
      const g = this.dark.cv.getContext('2d')!, im = g.createImageData(s.gx, s.gz);
      for (let i = 0; i < s.now.length; i++) { im.data[i * 4] = 18; im.data[i * 4 + 1] = 16; im.data[i * 4 + 2] = 24; im.data[i * 4 + 3] = (255 - s.now[i]) * 0.5; }
      g.putImageData(im, 0, 0);
    }
    this.ctx.drawImage(this.dark.cv, 0, 0, this.W, this.H);
  }
  draw() {
    const c = this.ctx, w = this.w;
    c.drawImage(this.bg, 0, 0);
    this.shade();
    for (const o of w.objectives.list) {
      const own = w.objectives.owner(o);
      c.strokeStyle = own === 'british' ? '#6aa0ff' : own === 'french' ? '#ff5a4a' : '#fff';
      c.lineWidth = 1.5;
      c.beginPath(); c.arc(this.px(o.x), this.py(o.z), o.radius / w.terrain.width * this.W, 0, 7); c.stroke();
    }
    const ex = w.scenario.op?.exit;
    if (ex) { c.strokeStyle = '#7fe07f'; c.lineWidth = 1.5; c.setLineDash([3, 2]); c.beginPath(); c.arc(this.px(ex.x), this.py(ex.z), Math.max(4, ex.r / w.terrain.width * this.W), 0, 7); c.stroke(); c.setLineDash([]); }
    const stg = w.scenario.op?.staging;
    if (stg) { c.strokeStyle = '#ffcc55'; c.lineWidth = 1.5; c.setLineDash([3, 2]); c.beginPath(); c.arc(this.px(stg.x), this.py(stg.z), Math.max(4, stg.r / w.terrain.width * this.W), 0, 7); c.stroke(); c.setLineDash([]); }
    for (const u of w.units) {
      if (u.removed || u.alive === 0) continue;
      const own = u.side === w.playerSide;
      if (!own && !u.spotted[w.playerSide]) continue;
      c.fillStyle = own ? (this.input.selected.has(u) ? '#bfffbf' : '#4f86d9') : '#d8483a';
      if (u.isRouting) c.fillStyle = '#999';
      const r = u.def.category === 'cavalry' ? 2.2 : 2.8;
      c.save(); c.translate(this.px(u.cx), this.py(u.cz)); c.rotate(-u.facing);
      c.fillRect(-r * 1.4, -r * 0.7, r * 2.8, r * 1.4);
      c.restore();
    }
    for (const u of this.input.selected) if (u.task) { const q = u.task, x = q.unit ? q.unit.cx : q.x, z = q.unit ? q.unit.cz : q.z; c.strokeStyle = '#ffd860'; c.lineWidth = 1.2; c.beginPath(); c.arc(this.px(x), this.py(z), 5, 0, 7); c.stroke(); }
    // orders chained, and the goal of an order on its way
    const spot = (x: number, z: number, col: string, r = 3.5) => { c.strokeStyle = col; c.lineWidth = 1.2; c.beginPath(); c.arc(this.px(x), this.py(z), r, 0, 7); c.stroke(); };
    for (const u of w.phase === 'deploy' ? w.units : this.input.selected) {
      const then = u.task ? u.task.then : u.queue; if (u.side !== w.playerSide || !then.length) continue;
      const t = u.task; let x = t?.unit?.cx ?? t?.x ?? (u.order.type === 'idle' ? u.cx : u.order.x), z = t?.unit?.cz ?? t?.z ?? (u.order.type === 'idle' ? u.cz : u.order.z);
      for (const q of then) {
        const p = q.act?.task, tg = p ? p.unit : q.target; if (q.act && !p) continue;
        const nx = tg?.cx ?? p?.x ?? q.x, nz = tg?.cz ?? p?.z ?? q.z;
        c.strokeStyle = 'rgba(255,230,130,0.7)'; c.lineWidth = 1; c.beginPath(); c.moveTo(this.px(x), this.py(z)); c.lineTo(this.px(nx), this.py(nz)); c.stroke();
        spot(nx, nz, '#ffe682', p ? 4 : 2); x = nx; z = nz;
      }
    }
    if (performance.now() % 900 < 600) for (const d of w.cmd.out) if (d.state !== 'back') for (const { c: o } of d.orders) if (this.input.selected.has(o.u)) { const tg = o.friend ?? o.target; if (tg || o.x !== undefined) spot(tg ? tg.cx : o.x!, tg ? tg.cz : o.z!, '#fff2c0', 4.5); }
    // scouts: where they went, and what they reported (hollow: not certain)
    for (const r of w.scouts.reports) { const x = this.px(r.x), y = this.py(r.z); c.strokeStyle = r.kind === 'rumour' ? '#ffbe50' : '#d8dce6'; c.lineWidth = 1.2; c.setLineDash([2, 2]); c.beginPath(); c.arc(x, y, Math.max(5, r.r / w.terrain.width * this.W), 0, 7); c.stroke(); c.setLineDash([]); c.fillStyle = r.kind === 'rumour' ? '#ffbe50' : '#e6eaf2'; c.font = 'bold 9px Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('?', x, y + 0.5); }
    for (const s of w.scouts.sent) if (s.at ? !s.home : w.phase === 'deploy' || s.lost!.found) { c.fillStyle = s.lost ? '#ff6a50' : '#ffe682'; c.fillRect(this.px(s.at?.x ?? s.x) - 1.5, this.py(s.at?.z ?? s.z) - 1.5, 3, 3); }
    // mules, bearers and messengers on their way
    for (const p of w.rearward.parties) if (p.side === w.playerSide) { c.fillStyle = p.load === 'bearers' ? '#e8b0a0' : p.load === 'water' ? '#8fd0e0' : '#e6c46a'; c.fillRect(this.px(p.x) - 1, this.py(p.z) - 1, 2.4, 2.4); }
    c.fillStyle = '#ffe27a';
    for (const d of w.cmd.out) if (d.state === 'riding' || d.state === 'back') c.fillRect(this.px(d.x) - 1.5, this.py(d.z) - 1.5, 3, 3);
    // camera view footprint
    const pts: [number, number][] = [];
    for (const [sx, sy] of [[0, 0], [this.cam.width, 0], [this.cam.width, this.cam.height], [0, this.cam.height]]) {
      const g = this.cam.pickGround(sx, sy);
      if (g) pts.push([this.px(g.x), this.py(g.z)]);
    }
    if (pts.length >= 3) {
      c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = 1;
      c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.stroke();
    } else {
      c.fillStyle = '#fff'; c.fillRect(this.px(this.cam.tx) - 2, this.py(this.cam.tz) - 2, 4, 4);
    }
  }
}
