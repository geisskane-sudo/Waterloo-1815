// Mouse/keyboard control in the Total War style.
//  LMB click: select. LMB drag: select by box (Shift adds). Ctrl (or Cmd) + LMB drag: move the view. At the headquarters (K), LMB drag looks round. RMB click: move / attack. RMB drag: place formation (width + facing).
//  Shift + RMB / drag / formation, fire, hold, occupy, withdraw, deploy keys: chain orders (Unit.queue). Double RMB: run. Double RMB on enemy: charge.
//  Firefox opens its own menu on Shift + RMB, so Shift + LMB on the ground or an enemy chains too, and U (or the bar's button) keeps chaining on.
//  RMB on a farmstead, house or sangar with infantry selected: go there and occupy it.
//  L or Ctrl + RMB on the ground: guns fire on that spot (walls and houses can be breached).
//  Ctrl+1–9 assign control groups, 1–9 recall them (formations moved to F-keys / the order bar).
//  WASD/arrows pan, Q/E rotate, wheel zoom, middle-drag or Alt+left-drag orbit, Ctrl+Up/Down tilt,
//  edge-of-screen scrolling. In the deployment phase, right-click/drag places units inside the zone; beyond it, or with
//  Shift, the orders are kept for the start of the battle (Unit.planning).
import { cursorCss, type CursorKind } from './cursors';
import { canOccupy, coverSpots, threatYaw } from '../sim/occupy';
import { lateralSlots } from '../sim/orders';
import { VIA_NAMES, type Command, type OrderKind } from '../sim/command';
import { enemyName } from '../sim/sight';
import { canTask, giveTask, placeName, TASK_NAMES, type TaskKind } from '../sim/purpose';
import type { World } from '../sim/world';
import type { Unit } from '../sim/unit';
import type { RTSCamera } from '../render/camera';
import { layout, filesForWidth, isLineLike, frontage, defaultFiles } from '../sim/formation';
import { yawTo, angleDiff } from '../core/math';
import { FORMATION_NAMES, FIRE_MODE_NAMES, type FormationType } from '../data/units';
import type { FireMode } from '../data/weapons';

export class Input {
  selected = new Set<Unit>();
  inspect: Unit | null = null;
  hovered: Unit | null = null;
  preview: { x: number; z: number }[] = [];
  previewValid = true;
  boxStart: { x: number; y: number } | null = null;
  boxEnd: { x: number; y: number } | null = null;
  groups: Unit[][] = Array.from({ length: 10 }, () => []);
  /** next right-click on an enemy charges (C key / order bar) */
  chargeMode = false;
  /** next right-click on the ground lays the selected guns on that spot (L key / order bar; Ctrl + right-click does it at once) */
  bombardMode = false;
  /** marking where the guns are to fire a star shell */
  flareMode = false;
  /** a purpose picked: the next click says where, or for whom (sim/purpose.ts) */
  taskMode: TaskKind | null = null; private taskKept = false;
  /** the next click sends a scout there (deployment only; sim/scouts.ts) */
  scoutMode = false;
  edgeScroll = true;
  mouseInside = false;
  /** pointer is over the battlefield canvas (not over the interface) */
  overCanvas = false;
  private keys = new Set<string>();
  mx = 0; my = 0;
  private lDown: { x: number; y: number; box: boolean; moved: boolean } | null = null;
  private rDown: { x: number; y: number; gx: number; gz: number; t: number } | null = null;
  private mDown: { x: number; y: number } | null = null;
  private lastRClick = 0; private lastRTarget: Unit | null = null;
  private dragPlan: { u: Unit; x: number; z: number; facing: number; files: number }[] = [];
  private lastGroupKey = { k: '', t: 0 };
  onChange: () => void = () => {};
  onHelp: () => void = () => {};
  onToggleDetail: () => void = () => {};
  onFlash: (text: string) => void = () => {};

  constructor(private canvas: HTMLCanvasElement, private w: World, private cam: RTSCamera) {
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('mouseenter', () => { this.overCanvas = true; });
    canvas.addEventListener('mouseleave', () => { this.overCanvas = false; this.hovered = null; });
    canvas.addEventListener('mousemove', () => { this.overCanvas = true; });
    canvas.addEventListener('mousedown', e => this.down(e));
    window.addEventListener('mouseup', e => this.up(e));
    window.addEventListener('mousemove', e => this.move(e));
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.cam.zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12); }, { passive: false });
    window.addEventListener('keydown', e => this.key(e));
    // the thumb-stick for walking at the headquarters on a touch screen
    const stick = document.getElementById('stick');
    if (stick) {
      let id = -1;
      const at = (t: Touch) => {
        const r = stick.getBoundingClientRect(), R = r.width / 2;
        let x = (t.clientX - r.left - R) / R, y = (t.clientY - r.top - R) / R;
        const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
        this.cam.rideStick = { x, y };
        const knob = stick.firstElementChild as HTMLElement | null;
        if (knob) knob.style.transform = `translate(${x * R * 0.6}px, ${y * R * 0.6}px)`;
      };
      stick.addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); const t = e.changedTouches[0]; id = t.identifier; at(t); }, { passive: false });
      stick.addEventListener('touchmove', e => { e.preventDefault(); e.stopPropagation(); const t = [...e.changedTouches].find(c => c.identifier === id); if (t) at(t); }, { passive: false });
      const end = (e: TouchEvent) => { if (![...e.changedTouches].some(c => c.identifier === id)) return; id = -1; this.cam.rideStick = null; const knob = stick.firstElementChild as HTMLElement | null; if (knob) knob.style.transform = ''; };
      stick.addEventListener('touchend', end); stick.addEventListener('touchcancel', end);
    }
    window.addEventListener('keyup', e => { this.keys.delete(e.key.toLowerCase()); if (e.key === 'Shift' && this.taskKept) { this.taskKept = false; this.taskMode = null; this.onChange(); } });
    window.addEventListener('blur', () => { this.keys.clear(); this.mouseInside = false; });
    document.addEventListener('mouseleave', () => { this.mouseInside = false; });
    document.addEventListener('mouseenter', () => { this.mouseInside = true; });
    // touch screens (phones, tablets): gestures on the battlefield, see the touch section below
    canvas.addEventListener('touchstart', e => this.tStart(e), { passive: false });
    canvas.addEventListener('touchmove', e => this.tMove(e), { passive: false });
    canvas.addEventListener('touchend', e => this.tEnd(e), { passive: false });
    canvas.addEventListener('touchcancel', e => this.tEnd(e), { passive: false });
  }

  // ---------------- touch ----------------
  // One finger: tap your unit to add it to the selection (tap again to drop it); with units selected, tap the
  // ground to move (twice quickly to run) or an enemy to attack (twice to charge); tap empty ground with nothing
  // selected to clear an inspected enemy. Drag pans (looks round at the headquarters). Long-press, then
  // drag: lay out the selected units along the drag (width and facing), or with nothing selected draw a box.
  // Two fingers: pinch to zoom, twist to turn, move both up or down to tilt.
  /** a touch screen is in use (set by the first touch; the interface shows its touch buttons) */
  touchMode = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  /** the touch stand-in for Shift: orders are queued after the current ones */
  touchQueue = false;
  toggleQueue() {
    this.touchQueue = !this.touchQueue;
    this.onFlash(this.touchQueue ? 'Chain orders: each order now waits for the ones before it' : 'Chain off: orders act at once');
    this.onChange();
  }
  private t1: { id: number; x: number; y: number; sx: number; sy: number; t: number; mode: 'tap' | 'pan' | 'plan' | 'box' | 'none'; timer: number; gx?: number; gz?: number } | null = null;
  private t2: { d: number; a: number; my: number } | null = null;
  private lastTap = { t: 0, x: 0, y: 0 };
  private pos(t: Touch) { const r = this.canvas.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top }; }
  private two(e: TouchEvent) {
    const a = this.pos(e.touches[0]), b = this.pos(e.touches[1]);
    return { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x), my: (a.y + b.y) / 2 };
  }
  private tStart(e: TouchEvent) {
    if (e.cancelable) e.preventDefault();
    if (!this.touchMode) { this.touchMode = true; this.onChange(); }
    this.mouseInside = false; this.overCanvas = false;
    if (e.touches.length >= 2) {
      // a second finger ends whatever the first was doing
      if (this.t1) clearTimeout(this.t1.timer);
      this.t1 = null; this.dragPlan = []; this.preview = []; this.boxStart = this.boxEnd = null; this.rDown = null;
      this.t2 = this.two(e);
      return;
    }
    const t = e.changedTouches[0], p = this.pos(t);
    this.mx = p.x; this.my = p.y;
    const st = { id: t.identifier, x: p.x, y: p.y, sx: p.x, sy: p.y, t: performance.now(), mode: 'tap' as const, timer: 0 };
    this.t1 = st;
    st.timer = window.setTimeout(() => this.longPress(), 450);
  }
  private longPress() {
    const st = this.t1;
    if (!st || st.mode !== 'tap') return;
    navigator.vibrate?.(15);
    if (this.mine.length) {
      const g = this.cam.pickGround(st.x, st.y);
      if (!g) return;
      st.mode = 'plan'; st.gx = g.x; st.gz = g.z;
      this.rDown = { x: st.x, y: st.y, gx: g.x, gz: g.z, t: performance.now() };
      this.onFlash('Drag to lay out the line: its width and facing');
    } else { st.mode = 'box'; this.boxStart = { x: st.x, y: st.y }; this.boxEnd = { x: st.x, y: st.y }; }
  }
  private tMove(e: TouchEvent) {
    if (e.cancelable) e.preventDefault();
    if (e.touches.length >= 2 && this.t2) {
      const n = this.two(e), o = this.t2;
      if (n.d > 10 && o.d > 10) this.cam.zoom(o.d / n.d);
      let da = n.a - o.a; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
      this.cam.rotate(da);
      this.cam.tilt((n.my - o.my) * 0.004);
      this.t2 = n;
      return;
    }
    const st = this.t1; if (!st) return;
    const t = [...e.changedTouches].find(c => c.identifier === st.id); if (!t) return;
    const p = this.pos(t), dx = p.x - st.x, dy = p.y - st.y;
    st.x = p.x; st.y = p.y; this.mx = p.x; this.my = p.y;
    if (st.mode === 'tap' && Math.hypot(p.x - st.sx, p.y - st.sy) > 12) { st.mode = 'pan'; clearTimeout(st.timer); }
    if (st.mode === 'pan') {
      this.dragView(dx, dy);
    } else if (st.mode === 'plan') {
      const g = this.cam.pickGround(p.x, p.y);
      if (g && st.gx !== undefined && Math.hypot(g.x - st.gx, g.z - st.gz!) > 5) this.planDrag(st.gx, st.gz!, g.x, g.z);
    } else if (st.mode === 'box') this.boxEnd = { x: p.x, y: p.y };
  }
  private tEnd(e: TouchEvent) {
    if (e.cancelable) e.preventDefault();
    if (this.t2) { if (e.touches.length < 2) this.t2 = null; return; }
    const st = this.t1; if (!st) return;
    if (![...e.changedTouches].some(c => c.identifier === st.id)) return;
    clearTimeout(st.timer);
    this.t1 = null;
    const q = this.touchQueue;
    if (st.mode === 'tap') this.tap(st.x, st.y, q);
    else if (st.mode === 'plan') {
      if (this.dragPlan.length) this.issueDrag(false, q);
      else this.rightClick(st.x, st.y, false, q);
      this.rDown = null; this.onChange();
    } else if (st.mode === 'box') {
      if (this.boxStart && this.boxEnd && Math.hypot(this.boxEnd.x - this.boxStart.x, this.boxEnd.y - this.boxStart.y) > 12) this.boxSelect(false);
      this.boxStart = this.boxEnd = null;
    }
  }
  private tap(x: number, y: number, queue: boolean) {
    const now = performance.now();
    const dbl = now - this.lastTap.t < 380 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 40;
    this.lastTap = { t: now, x, y };
    const u = this.pickUnit(x, y);
    const units = this.mine;
    if (this.scoutMode) { this.scoutTo(this.cam.pickGround(x, y)); return; }
    if (this.taskMode && units.length) { this.taskAt(x, y, u); return; }
    // own unit: add to the selection, or drop it (unless an order mode is waiting for a target)
    if (u && u.side === this.w.playerSide && !this.flareMode && !this.bombardMode) { this.select(u, true); return; }
    if (units.length) {
      // the guns' marks and star shells, attacks and moves: what a right-click does with the mouse
      this.lastRClick = dbl ? now : 0;
      this.rightClick(x, y, dbl, queue);
      this.onChange();
      return;
    }
    this.select(u && u.side !== this.w.playerSide ? u : null);
  }

  /** the point a sight line is drawn to: an enemy under the cursor, or the ground there (null while dragging) */
  sightPoint(): { x: number; z: number; h: number; unit: Unit | null } | null {
    if (!this.overCanvas || this.lDown || this.rDown || !this.mine.length) return null;
    const hv = this.hovered;
    if (hv && hv.side !== this.w.playerSide) return { x: hv.cx, z: hv.cz, h: hv.def.category === 'cavalry' ? 2.2 : 1.4, unit: hv };
    if (hv) return null;
    const g = this.cam.pickGround(this.mx, this.my);
    return g ? { x: g.x, z: g.z, h: 1.4, unit: null } : null;
  }

  get mine() { return [...this.selected].filter(u => !u.removed && u.side === this.w.playerSide); }
  get deploying() { return this.w.phase === 'deploy'; }

  // ---------------- picking ----------------
  pickUnit(sx: number, sy: number): Unit | null {
    let best: Unit | null = null, bd = 16 * 16;
    const t = this.w.terrain;
    for (const u of this.w.units) {
      if (u.removed || u.alive === 0) continue;
      if (u.side !== this.w.playerSide && !u.spotted[this.w.playerSide]) continue;
      const c = this.cam.project(u.cx, u.cy, u.cz);
      if (!c) continue;
      if (Math.hypot(c.x - sx, c.y - sy) > 400) continue;
      for (let i = 0; i < u.soldiers.length; i += 2) {
        const s = u.soldiers[i];
        if (!s.alive) continue;
        const p = this.cam.project(s.x, t.heightAt(s.x, s.z) + 1, s.z);
        if (!p) continue;
        const d = (p.x - sx) ** 2 + (p.y - sy) ** 2;
        if (d < bd) { bd = d; best = u; }
      }
    }
    return best;
  }

  select(u: Unit | null, add = false) {
    if (!u) { if (!add) { this.selected.clear(); this.inspect = null; } this.onChange(); return; }
    if (u.side !== this.w.playerSide) { this.inspect = u; if (!add) this.selected.clear(); this.onChange(); return; }
    this.inspect = null;
    if (!add) this.selected.clear();
    if (add && this.selected.has(u)) this.selected.delete(u); else this.selected.add(u);
    this.onChange();
  }
  selectAll() { for (const u of this.w.unitsOf(this.w.playerSide)) if (u.alive) this.selected.add(u); this.inspect = null; this.onChange(); }

  // ---------------- mouse ----------------
  private down(e: MouseEvent) {
    this.mx = e.offsetX; this.my = e.offsetY; this.mouseInside = true;
    if (e.button === 0) {
      if (e.altKey) { e.preventDefault(); this.mDown = { x: e.offsetX, y: e.offsetY }; return; }
      this.lDown = { x: e.offsetX, y: e.offsetY, box: !e.ctrlKey && !e.metaKey && !this.cam.ride, moved: false };
    } else if (e.button === 2) {
      const g = this.cam.pickGround(e.offsetX, e.offsetY);
      if (g) this.rDown = { x: e.offsetX, y: e.offsetY, gx: g.x, gz: g.z, t: performance.now() };
    } else if (e.button === 1) { e.preventDefault(); this.mDown = { x: e.offsetX, y: e.offsetY }; }
  }

  private move(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const dx = x - this.mx, dy = y - this.my;
    this.mx = x; this.my = y;
    if (this.mDown) { this.cam.rotate(-dx * 0.006); this.cam.tilt(dy * 0.004); return; }
    if (this.lDown) {
      if (!this.lDown.moved && Math.hypot(x - this.lDown.x, y - this.lDown.y) > 6) this.lDown.moved = true;
      if (this.lDown.moved && this.lDown.box) { this.boxStart = this.lDown; this.boxEnd = { x, y }; }
      else if (this.lDown.moved) this.dragView(dx, dy);
      return;
    }
    // the button came up where the page could not see it (a browser menu opened): drop the drag
    if (this.rDown && !(e.buttons & 2)) { this.rDown = null; this.dragPlan = []; this.preview = []; }
    if (this.rDown && this.mine.length) {
      const g = this.cam.pickGround(x, y);
      if (g && Math.hypot(g.x - this.rDown.gx, g.z - this.rDown.gz) > 5) this.planDrag(this.rDown.gx, this.rDown.gz, g.x, g.z);
    }
  }

  /** the ground pulled along under the pointer or finger; at the headquarters, the head turned instead */
  private dragView(dx: number, dy: number) {
    if (this.cam.ride) { this.cam.rotate(-dx * 0.006); this.cam.tilt(dy * 0.003); return; }
    const H = Math.max(200, this.canvas.clientHeight);
    this.cam.pan(-dx / H * 1.1, dy / H * 1.1 / Math.max(0.35, Math.sin(this.cam.gpitch)));
  }

  private up(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (e.button === 1 || (e.button === 0 && this.mDown)) { this.mDown = null; return; }
    if (e.button === 0 && this.lDown) {
      if (this.boxStart && this.boxEnd) this.boxSelect(e.shiftKey);
      else if (!this.lDown.moved && e.target === this.canvas) {
        const u = this.pickUnit(x, y);
        if (this.scoutMode) { this.scoutTo(this.cam.pickGround(x, y)); this.lDown = null; this.boxStart = this.boxEnd = null; return; }
        if (this.taskMode && this.mine.length) { this.taskAt(x, y, u); this.lDown = null; this.boxStart = this.boxEnd = null; return; }
        // Shift + left-click away from your own units chains an order there (Firefox keeps Shift + right-click for its menu)
        if (e.shiftKey && this.mine.length && u?.side !== this.w.playerSide) this.rightClick(x, y, false, true);
        else this.select(u, e.shiftKey || e.ctrlKey);
      }
      this.lDown = null; this.boxStart = this.boxEnd = null;
      return;
    }
    if (e.button === 2 && this.rDown) {
      const now = performance.now();
      const dbl = now - this.lastRClick < 320;
      this.lastRClick = now;
      const queue = e.shiftKey || this.touchQueue;
      if (this.scoutMode && !this.dragPlan.length) { if (e.target === this.canvas) this.scoutTo(this.cam.pickGround(x, y)); }
      else if (this.dragPlan.length) this.issueDrag(dbl, queue);
      else if (e.target === this.canvas) this.rightClick(x, y, dbl, queue, e.ctrlKey || e.metaKey);
      this.rDown = null;
      this.onChange();
    }
  }

  /** every order to a unit goes through here: carried out at once, or by messenger (sim/command.ts) */
  private send(u: Unit, kind: OrderKind, label: string, carry: (c: Command) => void, more: Partial<Command> = {}) {
    const c: Command = { u, kind, label, carry, ...more }, at = c.friend ?? c.target;
    if (at || c.x !== undefined) { this.pings.push({ x: at ? at.cx : c.x!, z: at ? at.cz : c.z!, t: performance.now() }); if (this.pings.length > 24) this.pings.shift(); }
    if (!this.told.length) queueMicrotask(() => this.acknowledge());
    this.told.push(c);
    this.w.cmd.send(c);
  }
  /** places just pointed at by an order: a ring runs out from each, so that a click is seen to have taken (renderer) */
  pings: { x: number; z: number; t: number }[] = [];
  private told: Command[] = [];
  /** say at once how a new order is going out and when it will arrive: until then the unit goes on with the old one (owner, 2026-12-27) */
  private acknowledge() {
    const told = this.told.splice(0), cmd = this.w.cmd, on = told.map(c => ({ c, d: cmd.pending(c.u) })).filter(q => q.d && q.d.orders.some(o => o.c === q.c) && q.d.via !== 'voice');
    if (!on.length) return;
    const units = new Set(on.map(q => q.c.u)), first = on[0], s = Math.max(...on.map(q => cmd.left(q.d!, q.c.u))), via = new Set(on.map(q => q.d!.via)), label = first.c.label;
    const who = units.size === 1 ? first.c.u.short : `${units.size} units`, old = units.size === 1 && !first.c.queue && first.c.kind === 'go' ? first.c.u.task : null;
    this.onFlash(`${label[0].toUpperCase()}${label.slice(1)}: ${first.c.queue ? 'chained, ' : ''}order sent to ${who} ${via.size === 1 ? VIA_NAMES[first.d!.via] : ''}, ${lasts(s)}${old ? `. Until it comes they ${old.kind} ${old.unit ? 'as before' : old.place}` : ''}`);
  }

  /** in deployment: orders to begin with, not a placing: given with Shift, or beyond the shaded zone */
  private toStart = false;
  private outside(units: Unit[], x: number, z: number) { return this.deploying && !units.some(u => this.w.deployOk(u, x, z)); }
  private issueDrag(dbl: boolean, queue: boolean) {
    const plan = this.dragPlan; this.dragPlan = []; this.preview = [];
    this.toStart = this.deploying && (queue || plan.every(p => !this.w.deployOk(p.u, p.x, p.z)));
    for (const p of plan) this.issueMove(p.u, p.x, p.z, p.facing, dbl, p.files, queue);
    if (this.toStart) this.sayStart('march', queue);
  }
  private sayStart(what: string, queue: boolean) { this.onFlash(`${queue ? 'Then ' + what : what[0].toUpperCase() + what.slice(1)} when the battle begins`); }

  private issueMove(u: Unit, x: number, z: number, facing: number | null, run: boolean, files: number | undefined, queue: boolean, cap = 0, occ = false) {
    if (this.deploying && !this.toStart) {
      if (u.ai.occClick) { u.ai.occClick = undefined; u.occupy = false; }
      this.place(u, x, z, facing ?? u.facing, files); return;
    }
    if (this.deploying) { if (!queue) { u.clearQueue(); u.task = null; } queue = true; }
    this.send(u, 'go', occ ? 'occupy a position' : run ? 'move at the double' : 'move', c => {
      // taking cover at a farmstead belongs to the click that sent them there: a later move elsewhere ends it
      if (u.ai.occClick) { u.ai.occClick = undefined; if (queue) u.queueOrder({ ...u.order, type: 'idle', target: null, act: { cmd: 'occupy', arg: 'off' } }); else u.occupy = false; }
      if (queue) u.queueOrder({ type: 'move', x: c.x!, z: c.z!, facing: facing ?? yawTo(c.x! - u.ax, c.z! - u.az), target: null, run, charge: false, keepFacing: false, cap, files });
      else { u.clearQueue(); u.orderMove(c.x!, c.z!, facing, run || (u.order.type === 'move' && u.order.run), files); u.speedCap = cap; }
      if (occ) { if (queue) u.queueOrder({ ...u.order, type: 'idle', target: null, act: { cmd: 'occupy', arg: 'on' } }); else u.occupy = true; u.ai.occClick = true; }
    }, { queue, x, z });
  }
  /** a move ordered on the minimap */
  moveTo(x: number, z: number, queue = false) { this.toStart = this.deploying && (queue || this.outside(this.mine, x, z)); if (this.deploying && !this.toStart) return; if (this.toStart) this.sayStart('march', queue); for (const u of this.mine) this.issueMove(u, x, z, null, false, undefined, queue); this.onChange(); }

  /** deployment-phase placement: instant, must be inside the player's zone */
  private place(u: Unit, x: number, z: number, facing: number, files?: number) {
    if (!this.w.deployOk(u, x, z)) { this.onFlash(u.opTag === 'outpost' ? 'An outpost can only shift a little about its post' : 'Deploy inside your zone (the shaded area)'); return; }
    const p = this.w.pf.nearestPassable(x, z, u.def.mobility);
    if (files) u.files = files;
    if (u.art && u.deployState === 'limbered' && u.def.formations.includes('deployed')) { /* guns deploy where placed */ }
    u.recomputeSlots();
    u.teleport(p.x, p.z, facing);
    u.ai.home = { x: p.x, z: p.z, facing };
  }

  /** right-click forwarded from an own-unit banner: treat it as a click on the ground beneath */
  rightClickAt(x: number, y: number, shift: boolean) {
    const now = performance.now(); const dbl = now - this.lastRClick < 320; this.lastRClick = now;
    this.rightClick(x, y, dbl, shift || this.touchQueue); this.onChange();
  }

  /** right-click on an enemy (or its banner): attack, or charge; with Shift, queued after the current orders */
  attack(target: Unit, dbl: boolean, queue: boolean) {
    const units = this.mine;
    if (!units.length) return;
    if (this.deploying && !queue) for (const u of units) { u.clearQueue(); u.task = null; }
    const later = this.deploying && !queue; queue ||= this.deploying;
    const charge = this.chargeMode || (dbl && this.lastRTarget === target);
    this.lastRTarget = target;
    this.chargeMode = false;
    const name = enemyName(this.w, target);
    if (queue) {
      const slots = lateralSlots(units, target);
      for (const u of units) {
        const ch = charge || (!u.firearm && !u.art);
        this.send(u, 'go', `${ch ? 'charge' : 'attack'} ${name}`, c => u.queueOrder({ type: 'attack', x: c.target!.cx, z: c.target!.cz, facing: u.facing, target: c.target!, run: ch, charge: ch, keepFacing: false, lateral: ch ? 0 : slots.get(u) ?? 0, longRange: !ch }), { queue, target });
      }
      if (this.deploying) this.sayStart(`${charge ? 'charge' : 'attack'} ${name}`, !later); else this.onFlash(`Queued: ${charge ? 'charge' : 'attack'} ${name}`);
    } else {
      const slots = lateralSlots(units, target);
      for (const u of units) {
        const ch = charge || (!u.firearm && !u.art);
        this.send(u, 'go', `${ch ? 'charge' : 'attack'} ${name}`, c => {
          const tg = c.target!; if (tg.removed || tg.alive === 0) return;
          u.clearQueue(); if (u.ai.occClick) { u.ai.occClick = undefined; u.occupy = false; }
          u.orderAttack(tg, ch, ch); u.order.lateral = ch ? 0 : slots.get(u) ?? 0; u.order.longRange = !ch;
        }, { target, simple: ch });
      }
    }
    if (charge && !queue) this.onFlash(`Charge ${name}!`);
    this.onChange();
  }
  /** right-click on an enemy banner */
  attackFromBanner(target: Unit, shift: boolean) {
    const now = performance.now(); const dbl = now - this.lastRClick < 320; this.lastRClick = now;
    this.attack(target, dbl, shift || this.touchQueue);
  }

  /** the ground spot under the pointer while marking a target for the guns */
  aimSpot(): { x: number; z: number } | null {
    if ((!this.bombardMode && !this.scoutMode) || !this.overCanvas) return null;
    return this.cam.pickGround(this.mx, this.my);
  }

  /** place a scout on the field or the minimap, or take back one already there (within r metres) */
  scoutTo(g: { x: number; z: number } | null, r = Math.max(20, this.cam.dist * 0.045)) {
    const sc = this.w.scouts;
    if (!g || !this.scoutMode) return;
    if (sc.lift(g.x, g.z, r)) { this.onFlash('Scout taken back'); this.onChange(); return; }
    if (!sc.can(g.x, g.z)) { this.onFlash('Send him beyond your own lines'); return; }
    sc.place(g.x, g.z);
    if (!sc.left) this.scoutMode = false;
    this.onFlash(sc.left ? `Scout placed – ${sc.left} left` : 'All placed: now send them out');
    this.onChange();
  }

  /** lay the selected guns on a spot of ground (a wall, a house, a gateway) */
  private bombard(gx: number, gz: number) {
    const guns = this.mine.filter(u => u.art);
    this.bombardMode = false;
    if (!guns.length) return;
    for (const u of guns) this.send(u, 'guns', 'fire on a marked spot', c => { u.clearQueue(); u.groundTarget = { x: c.x!, z: c.z! }; u.ai.spotSeen = undefined; }, { x: gx, z: gz });
    const limbered = guns.some(u => u.deployState === 'limbered');
    this.onFlash(limbered ? 'Spot marked: deploy the guns [T] to open fire' : 'Guns laid on the spot');
  }

  private occHover: { x: number; z: number; t: number; key: string; spots: { x: number; z: number }[] } | null = null;
  /** the building or sangar at a point on the ground, and whether there is cover there for a company */
  private strongpoint(gx: number, gz: number): { x: number; z: number } | null {
    const t = this.w.terrain;
    const q = t.qalas.find(p => Math.hypot(p.x - gx, p.z - gz) < p.r);
    let hit = !!q;
    if (!hit) t.boxesNear(gx, gz, 6, b => {
      if (hit || (b.kind !== 'house' && b.kind !== 'tower' && b.kind !== 'sangar')) return;
      const c = Math.cos(b.yaw), s = Math.sin(b.yaw), dx = gx - b.x, dz = gz - b.z;
      hit = Math.abs(dx * c - dz * s) <= b.w / 2 + 5 && Math.abs(dx * s + dz * c) <= b.d / 2 + 5;
    });
    return hit ? (q ? { x: q.x, z: q.z } : { x: gx, z: gz }) : null;
  }
  /** where the first selected company's men would stand if sent to occupy the place at (gx, gz); empty = nothing to occupy */
  private occupySpots(gx: number, gz: number): { x: number; z: number }[] {
    const u = this.mine.find(canOccupy);
    if (!u || this.chargeMode || this.bombardMode || this.flareMode) return [];
    const p = this.strongpoint(gx, gz);
    if (!p) return [];
    // the search is dear: kept while the pointer stays within 4 m, and renewed every 2 s as the enemy moves
    const now = performance.now(), c = this.occHover, key = `${u.id}.${u.alive}.${this.w.terrain.version}`;
    if (c && c.key === key && now - c.t < 2000 && Math.hypot(c.x - p.x, c.z - p.z) < 4) return c.spots;
    const at = this.w.pf.nearestPassable(p.x, p.z, u.def.mobility);
    let spots: { x: number; z: number }[] = coverSpots(this.w, at.x, at.z, u.alive, threatYaw(this.w, u, at.x, at.z));
    if (spots.length < Math.min(12, u.alive * 0.3)) spots = [];
    this.occHover = { x: p.x, z: p.z, t: now, key, spots };
    return spots;
  }
  /** the pointer rests on a place the selected infantry could occupy: the men's posts, for the preview */
  hoverSpots: { x: number; z: number }[] | null = null;

  /** give the picked purpose to the selected units: a point on the screen, and the unit under it if there is one */
  taskAt(x: number, y: number, hit: Unit | null, queue = this.touchQueue || this.keys.has('shift')) {
    const kind = this.taskMode, units = this.mine.filter(canTask); if (!kind || !units.length) return;
    const g = hit ? { x: hit.cx, z: hit.cz } : this.cam.pickGround(x, y); if (!g) return;
    const own = hit?.side === this.w.playerSide;
    let to: Unit | undefined, group = units;
    if (kind === 'support') {
      // a friend, or the nearest one to the spot
      to = own ? hit! : this.w.unitsOf(this.w.playerSide).filter(o => o.alive > 0 && !units.includes(o) && Math.hypot(o.cx - g.x, o.cz - g.z) < 90).sort((a, b) => Math.hypot(a.cx - g.x, a.cz - g.z) - Math.hypot(b.cx - g.x, b.cz - g.z))[0];
      group = units.filter(u => u !== to);
      if (!to || !group.length) { this.onFlash('Support: choose a friendly unit'); return; }
    } else if (kind === 'harass' && hit && !own) to = hit;
    // (with Shift held down the purpose stays in hand, for a string of places)
    if (this.keys.has('shift')) this.taskKept = true; else this.taskMode = null;
    const what = kind === 'support' ? `support ${to!.short}` : kind === 'harass' ? `harass ${to ? enemyName(this.w, to) : 'the enemy there'}` : `${kind} ${placeName(this.w, g.x, g.z)}`;
    for (const u of group) this.send(u, 'go', what, c => {
      const x = c.x ?? g.x, z = c.z ?? g.z, unit = kind === 'harass' ? c.target ?? undefined : to;
      if (queue) u.queueOrder({ type: 'idle', x, z, facing: u.facing, target: null, run: false, charge: false, keepFacing: false, act: { cmd: 'task', task: { kind, x, z, unit, group } } });
      else giveTask(this.w, u, kind, x, z, unit, group);
    }, { task: true, queue, friend: kind === 'support' ? to : undefined, ...(kind === 'support' ? {} : to ? { target: to } : { x: g.x, z: g.z }) });
    if (this.deploying) this.sayStart(what, queue); else this.onFlash(`${queue ? 'Then ' + what : what[0].toUpperCase() + what.slice(1)}`);
    this.onChange();
  }

  private rightClick(x: number, y: number, dbl: boolean, queue: boolean, ctrl = false) {
    const units = this.mine;
    if (!units.length) return;
    if (this.taskMode) { this.taskAt(x, y, this.pickUnit(x, y), queue); return; }
    if (this.flareMode && units.some(u => u.art)) {
      const g = this.cam.pickGround(x, y);
      this.flareMode = false;
      const gun = units.filter(u => u.art && (u.starShells ?? 0) > 0 && u.deployState === 'deployed').sort((a, b) => Math.hypot(a.cx - (g?.x ?? 0), a.cz - (g?.z ?? 0)) - Math.hypot(b.cx - (g?.x ?? 0), b.cz - (g?.z ?? 0)))[0];
      if (g && gun && this.w.realism.couriers) { this.send(gun, 'shell', 'fire a star shell', c => { this.w.fireFlare(gun, c.x!, c.z!); }, { x: g.x, z: g.z }); this.onFlash(`Star shell ordered from ${gun.short}`); }
      else if (g && gun && this.w.fireFlare(gun, g.x, g.z)) this.onFlash(`${gun.short} fires a star shell (${gun.starShells} left)`);
      else this.onFlash(gun ? 'Star shell cancelled' : 'No deployed gun has a star shell left');
      this.onChange();
      return;
    }
    if ((this.bombardMode || ctrl) && !this.deploying && units.some(u => u.art)) {
      const g = this.cam.pickGround(x, y);
      if (g) this.bombard(g.x, g.z);
      return;
    }
    const target = this.pickUnit(x, y);
    if (target && target.side !== this.w.playerSide) { this.attack(target, dbl, queue); return; }
    this.lastRTarget = null;
    const g = this.cam.pickGround(x, y);
    if (!g) return;
    this.toStart = this.deploying && (queue || this.outside(units, g.x, g.z));
    const placing = this.deploying && !this.toStart;
    // a farmstead, house or sangar: go there and occupy it
    const occ = this.occupySpots(g.x, g.z).length > 0;
    if (occ) Object.assign(g, this.strongpoint(g.x, g.z));
    // group move: keep relative arrangement and frontage, face the direction of travel, march at the slowest unit's pace
    let gx = 0, gz = 0, fy = 0, fx = 0;
    for (const u of units) { gx += u.ax; gz += u.az; fx += Math.sin(u.facing); fy += Math.cos(u.facing); }
    gx /= units.length; gz /= units.length;
    const dist = Math.hypot(g.x - gx, g.z - gz);
    const oldYaw = Math.atan2(fx, fy);
    const yaw = dist > 25 ? yawTo(g.x - gx, g.z - gz) : oldYaw;
    const rot = angleDiff(oldYaw, yaw);
    const c = Math.cos(-rot), s = Math.sin(-rot);
    const slowest = units.length > 1 ? Math.min(...units.map(u => (u.def.walk) * (u.props.speed || 1))) : 0;
    let sent = false;
    for (const u of units) {
      const ox = u.ax - gx, oz = u.az - gz;
      const rx = ox * c - oz * s, rz = ox * s + oz * c;
      const dest = this.w.pf.nearestPassable(g.x + rx, g.z + rz, u.def.mobility);
      const cap = !placing && units.length > 1 && !dbl ? slowest * 1.05 : 0;
      const man = occ && canOccupy(u);
      this.issueMove(u, dest.x, dest.z, yaw, dbl, undefined, queue, cap, man);
      // (in deployment only if the place was inside the zone)
      if (man && placing && Math.hypot(u.ax - dest.x, u.az - dest.z) < 5) { u.occupy = true; u.ai.occClick = true; sent = true; }
      else if (man && !placing) sent = true;
    }
    if (this.toStart) this.sayStart(sent ? 'occupy this position' : 'march', queue);
    else if (sent) this.onFlash(`${queue ? 'Queued: occupy' : 'Occupy'} this position`);
    // a place in front of the guns while they fire
    if (!placing && units.some(u => !u.art && u.def.category !== 'hq') && this.w.inGunLane(this.w.playerSide, g.x, g.z)) this.onFlash('That is in front of your guns: they cannot fire through your own men');
  }

  private planDrag(ax: number, az: number, bx: number, bz: number) {
    const units = this.mine.filter(u => !u.isRouting);
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
    const ux = dx / L, uz = dz / L;
    const facing = Math.atan2(uz, -ux);
    units.sort((a, b) => (a.cx * ux + a.cz * uz) - (b.cx * ux + b.cz * uz));
    const natural = units.map(u => Math.max(8, frontage(isLineLike(u.formation) || u.formation === 'column' ? u.formation : 'line', u.files || defaultFiles(u.formation, u.alive, u.def.category), u.def.category)));
    const gap = 6;
    const total = natural.reduce((a, b) => a + b, 0);
    const scale = Math.max(0.15, (L - gap * (units.length - 1)) / total);
    this.dragPlan = []; this.preview = [];
    let pos = 0;
    let valid = true, zoned = 0;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const wdt = natural[i] * scale;
      const cx = ax + ux * (pos + wdt / 2), cz = az + uz * (pos + wdt / 2);
      pos += wdt + gap;
      const lineLike = isLineLike(u.formation);
      const files = lineLike ? filesForWidth(u.formation, wdt, u.alive, u.def.category) : 0;
      this.dragPlan.push({ u, x: cx, z: cz, facing, files });
      if (!this.w.pf.isPassable(cx, cz, u.def.mobility)) valid = false;
      if (this.deploying && this.w.deployOk(u, cx, cz)) zoned++;
      const f: FormationType = u.art ? 'line' : u.formation;
      const slots = layout(f, u.art ? 6 : u.alive, lineLike ? files : 0, u.def.category);
      const c = Math.cos(facing), s = Math.sin(facing);
      for (let k = 0; k < slots.length; k += slots.length > 120 ? 2 : 1) {
        const sl = slots[k];
        this.preview.push({ x: cx + sl.lx * c + sl.lz * s, z: cz - sl.lx * s + sl.lz * c });
      }
    }
    // partly inside the zone: some could not be placed there (all outside, or with Shift, it is a march to begin with)
    this.previewValid = valid && (!this.deploying || zoned === units.length || !zoned || this.touchQueue || this.keys.has('shift'));
  }

  private boxSelect(add: boolean) {
    const a = this.boxStart!, b = this.boxEnd!;
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    if (!add) this.selected.clear();
    this.inspect = null;
    for (const u of this.w.unitsOf(this.w.playerSide)) {
      if (u.alive === 0) continue;
      let inside = false;
      for (let i = 0; i < u.soldiers.length && !inside; i += 3) {
        const s = u.soldiers[i]; if (!s.alive) continue;
        const p = this.cam.project(s.x, this.w.terrain.heightAt(s.x, s.z) + 1, s.z);
        if (p && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) inside = true;
      }
      if (inside) this.selected.add(u);
    }
    this.onChange();
  }

  // ---------------- commands (shared by keys and the order bar) ----------------
  /** the ammunition picker above the order bar is open */
  shellPop = false;
  command(cmd: string, arg?: string, queue = false) {
    if (cmd === 'queue') { this.toggleQueue(); return; }
    queue ||= this.touchQueue;
    const units = this.mine;
    const forAll = (f: (u: Unit) => void) => { for (const u of units) f(u); this.onChange(); };
    // Shift + a command: carried out in turn after the orders already queued (a unit standing idle does it now)
    if (queue && QUEUEABLE.has(cmd) && units.length) {
      let on = true;
      if (cmd === 'occupy') on = !units.filter(u => u.def.category === 'infantry').every(u => u.queue.some(q => q.act?.cmd === 'occupy'));
      for (const u of units) {
        const act = { cmd, arg: cmd === 'occupy' ? (on ? 'on' : 'off') : cmd === 'hold' ? (u.holdGround ? 'off' : 'on') : arg };
        this.send(u, 'go', ACT_NAMES[cmd] ?? cmd, () => u.queueOrder({ type: 'idle', x: u.ax, z: u.az, facing: u.facing, target: null, run: false, charge: false, keepFacing: false, act }), { queue });
      }
      this.onFlash(`Queued: ${ACT_NAMES[cmd] ?? cmd}${arg && cmd !== 'hold' ? ' ' + (ACT_ARG[arg] ?? arg) : ''}`);
      this.onChange();
      return;
    }
    switch (cmd) {
      case 'form': forAll(u => this.send(u, 'form', `form ${FORMATION_NAMES[arg as FormationType]?.toLowerCase() ?? arg}`, () => { u.ai.restoreForm = undefined; u.occupy = false; u.setFormation(arg as FormationType); }, { simple: true })); break;
      case 'fire': forAll(u => this.send(u, 'fire', FIRE_MODE_NAMES[arg as FireMode]?.toLowerCase() ?? 'fire', () => u.setFireMode(arg as FireMode), { simple: true })); break;
      case 'run': forAll(u => { const run = !u.order.run; this.send(u, 'run', run ? 'at the double' : 'walk', () => { if (u.order.type === 'move' || u.order.type === 'attack') u.order.run = run; u.speedCap = 0; }, { simple: true }); }); break;
      case 'hold': forAll(u => { const on = !u.holdGround; this.send(u, 'hold', on ? 'hold your ground' : 'free to move', () => { u.holdGround = on; }); }); break;
      case 'occupy': { const on = !units.filter(u => u.def.category === 'infantry').every(u => u.occupy); forAll(u => this.send(u, 'occupy', on ? 'take cover where you stand' : 'leave your cover', () => { u.ai.occClick = undefined; if (u.def.category === 'infantry') u.occupy = on; })); this.onFlash(on ? 'Occupy: men take the best cover where they halt' : 'Occupy cancelled'); break; }
      case 'withdraw': forAll(u => this.send(u, 'go', 'withdraw', () => { u.clearQueue(); u.orderWithdraw(); }, { simple: true })); break;
      case 'halt':
        if (this.deploying) { for (const u of units) { u.clearQueue(); u.task = null; } this.onFlash('Orders for the start taken back'); this.onChange(); break; }
        forAll(u => this.send(u, 'go', 'halt', () => u.orderHalt(), { simple: true })); break;
      case 'scout': {
        if (!this.w.scouts.left) { if (this.deploying && this.w.scouts.out) { this.onFlash('Your scouts have been out'); break; } if (!this.deploying) break; }
        this.scoutMode = !this.scoutMode; this.taskMode = null;
        this.onFlash(this.scoutMode ? !this.w.scouts.left ? `${this.touchMode ? 'Tap' : 'Click'} a scout to take him back` : `Scouts: ${this.touchMode ? 'tap' : 'click'} where one is to look, on the field or the map` : 'Scouts put by');
        this.onChange();
        break;
      }
      case 'scoutgo': {
        const sc = this.w.scouts; if (!this.deploying || !sc.go()) break;
        this.scoutMode = false;
        const lost = sc.sent.filter(s => s.lost).length, n = sc.sent.length;
        this.onFlash(!lost ? (n > 1 ? 'All your scouts are back' : 'Your scout is back') : lost === n ? (n > 1 ? 'None of your scouts has come back' : 'Your scout has not come back') : `${n - lost} of ${n} scouts have come back`);
        this.onChange();
        break;
      }
      // a purpose: the button picks one, the key goes through them; then click the ground, a friend or an enemy
      case 'task': {
        if (!units.some(canTask)) break;
        const kinds = Object.keys(TASK_NAMES) as TaskKind[];
        const next = arg ? (this.taskMode === arg ? null : arg as TaskKind) : kinds[this.taskMode ? kinds.indexOf(this.taskMode) + 1 : 0] ?? null;
        this.taskMode = next; this.scoutMode = false; this.chargeMode = this.bombardMode = this.flareMode = false;
        this.onFlash(next ? `${TASK_NAMES[next]}: ${this.touchMode ? 'tap' : 'click'} ${TASK_ASK[next]}` : 'No purpose chosen');
        this.onChange();
        break;
      }
      case 'charge': {
        // one behaviour only: arm the charge, then right-click the enemy (Esc or C again cancels)
        if (!units.length) break;
        this.chargeMode = !this.chargeMode; this.bombardMode = false;
        this.onFlash(this.chargeMode ? 'Charge: right-click the enemy to charge' : 'Charge cancelled');
        this.onChange();
        break;
      }
      case 'bombard': {
        if (!units.some(u => u.art) || this.deploying) break;
        this.bombardMode = !this.bombardMode; this.chargeMode = false;
        this.onFlash(this.bombardMode ? 'Bombard: right-click a spot (a wall, a house) for the guns to fire on' : 'Bombard cancelled');
        this.onChange();
        break;
      }
      case 'flare': {
        if (!units.some(u => u.art && (u.starShells ?? 0) > 0) || this.deploying) break;
        this.flareMode = !this.flareMode; this.bombardMode = false; this.chargeMode = false;
        this.onFlash(this.flareMode ? 'Star shell: right-click where the light is to burst' : 'Star shell cancelled');
        this.onChange();
        break;
      }
      case 'deploy': forAll(u => { if (!u.art) return; const up = u.deployState === 'limbered'; this.send(u, 'go', up ? 'bring the guns into action' : 'limber up', () => { if (up) u.startDeploy(); else u.startLimber(); }); }); break;
      // the ammunition button opens a small bar of the guns' shot above it; a pick sets every selected gun
      case 'shell': if (units.some(u => u.art)) { this.shellPop = !this.shellPop; this.onChange(); } break;
      case 'shellset': {
        forAll(u => { if (u.art) this.send(u, 'shell', 'change of ammunition', () => { if (arg === 'auto') u.autoShell = true; else if (arg && u.shells[arg as keyof typeof u.shells] !== undefined) { u.autoShell = false; u.shellType = arg as typeof u.shellType; } }); });
        this.shellPop = false; this.onChange();
        break;
      }
      case 'focus': this.focusSelection(); break;
      case 'ride': this.toggleRide(); break;
      case 'detail': this.onToggleDetail(); break;
    }
  }

  /** down to the headquarters, among the commander's staff, on foot: K, the eye button, Esc to leave */
  toggleRide() {
    const c = this.cam;
    if (c.ride) {
      c.stopRide();
      if (this.w.autoCommand) { this.w.autoCommand = false; this.onFlash('You have the command again'); }
      this.onChange(); return;
    }
    const p = this.w.cmd.post(), h = p.unit;
    if (!h) return;
    // beside the staff, looking the way they look
    const yaw = p.hq || this.w.phase === 'deploy' ? this.w.frontYaw(this.w.playerSide) : h.facing;
    c.hqAt = { x: p.x, z: p.z };
    c.startRide(p.x - Math.cos(yaw) * (h.radius + 3), p.z + Math.sin(yaw) * (h.radius + 3), yaw);
    this.onFlash((p.hq ? 'With the headquarters staff' : `The headquarters is gone: you are with ${h.short}`) + (this.touchMode ? ' – the stick walks, drag to look round, pinch for the telescope' : ' – W A S D walk, Shift runs, drag to look round, wheel for the telescope, K or Esc to leave'));
    this.onChange();
  }

  // ---------------- keyboard ----------------
  private key(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    this.keys.add(k);
    const digit = /^[0-9]$/.test(k) ? Number(k) : -1;
    if (digit >= 0) {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { this.groups[digit] = this.mine; this.onFlash(`Group ${digit} assigned (${this.groups[digit].length} units)`); return; }
      const g = this.groups[digit].filter(u => !u.removed);
      if (!g.length) return;
      if (e.shiftKey) for (const u of g) this.selected.add(u);
      else { this.selected.clear(); for (const u of g) this.selected.add(u); }
      this.inspect = null;
      const now = performance.now();
      if (this.lastGroupKey.k === k && now - this.lastGroupKey.t < 400) this.focusSelection();
      this.lastGroupKey = { k, t: now };
      this.onChange();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'a') { e.preventDefault(); this.selectAll(); return; }
    switch (k) {
      case 'f1': e.preventDefault(); this.command('form', 'line', e.shiftKey); break;
      case 'f2': e.preventDefault(); this.command('form', 'column', e.shiftKey); break;
      case 'f3': e.preventDefault(); this.command('form', 'square', e.shiftKey); break;
      case 'f4': e.preventDefault(); this.command('form', 'extended', e.shiftKey); break;
      case 'f5': e.preventDefault(); this.command('form', 'skirmish', e.shiftKey); break;
      case 'v': this.command('fire', 'volley', e.shiftKey); break;
      case 'i': this.command('fire', 'independent', e.shiftKey); break;
      case 'x': this.command('fire', 'atWill', e.shiftKey); break;
      case 'z': this.command('fire', 'hold', e.shiftKey); break;
      case 'r': this.command('run'); break;
      case 'g': this.command('hold', undefined, e.shiftKey); break;
      case 'o': this.command('occupy', undefined, e.shiftKey); break;
      case 'b': this.command('withdraw', undefined, e.shiftKey); break;
      case 'backspace': e.preventDefault(); this.command('halt'); break;
      case 'c': this.command('charge'); break;
      case 't': this.command('deploy', undefined, e.shiftKey); break;
      case 'n': this.command('shell'); break;
      case 'l': this.command('bombard'); break;
      case 'j': this.command('flare'); break;
      case 'u': if (!e.repeat) this.toggleQueue(); break;
      case 'tab': e.preventDefault(); this.command('detail'); break;
      case ' ': e.preventDefault(); this.cam.stopRide(); this.cam.preset(this.cam.gdist > 400 ? 'close' : 'tactical'); break;
      case 'f': this.focusSelection(); break;
      case 'p': if (!e.repeat) this.command('task'); break;
      case 'k': this.toggleRide(); break;
      case 'y': if (!e.repeat) this.command(e.shiftKey ? 'scoutgo' : 'scout'); break;
      case 'h': case '?': this.onHelp(); break;
      case 'escape':
        if (this.cam.ride) this.toggleRide();
        else if (this.scoutMode) { this.scoutMode = false; this.onFlash('Scouts put by'); this.onChange(); }
        else if (this.taskMode) { this.taskMode = null; this.onFlash('No purpose chosen'); this.onChange(); }
        else if (this.flareMode) { this.flareMode = false; this.onFlash('Star shell cancelled'); this.onChange(); }
        else if (this.shellPop) { this.shellPop = false; this.onChange(); }
        else if (this.chargeMode) { this.chargeMode = false; this.onFlash('Charge cancelled'); }
        else if (this.bombardMode) { this.bombardMode = false; this.onFlash('Bombard cancelled'); this.onChange(); }
        else if (this.touchQueue) this.toggleQueue();
        else this.select(null);
        break;
    }
  }

  focusSelection() {
    const units = this.mine.length ? this.mine : this.inspect ? [this.inspect] : [];
    if (!units.length || this.cam.ride) return;
    let x = 0, z = 0; for (const u of units) { x += u.cx; z += u.cz; }
    this.cam.setTarget(x / units.length, z / units.length);
  }

  update(dt: number) {
    const k = this.keys;
    const sp = dt * 0.9;
    let r = 0, f = 0;
    const ctrl = k.has('control') || k.has('meta');
    if (!ctrl) {
      if (k.has('w') || k.has('arrowup')) f += sp;
      if (k.has('s') || k.has('arrowdown')) f -= sp;
      if (k.has('a') || k.has('arrowleft')) r -= sp;
      if (k.has('d') || k.has('arrowright')) r += sp;
    } else {
      if (k.has('arrowup')) this.cam.tilt(-dt * 0.9);
      if (k.has('arrowdown')) this.cam.tilt(dt * 0.9);
    }
    if (this.cam.ride) { const p = this.w.cmd.post(); this.cam.hqAt = p.unit ? { x: p.x, z: p.z } : null; }
    // at the headquarters the same keys walk (the side arrows turn)
    if (this.cam.ride) {
      this.cam.walk = { f: Math.sign(f), r: (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0), run: k.has('shift'), turn: (k.has('arrowleft') ? 1 : 0) - (k.has('arrowright') ? 1 : 0) };
      r = f = 0;
    }
    // edge scrolling (only while the pointer is over the page and no drag is in progress)
    if (!this.cam.ride && this.edgeScroll && this.mouseInside && !this.lDown && !this.rDown && !this.mDown) {
      const m = 14, W = this.canvas.clientWidth, H = this.canvas.clientHeight;
      if (this.mx <= m && this.mx >= 0) r -= sp; else if (this.mx >= W - m && this.mx <= W) r += sp;
      if (this.my <= m && this.my >= 0) f += sp; else if (this.my >= H - m && this.my <= H) f -= sp;
    }
    if (r || f) this.cam.pan(r, f);
    if (k.has('q')) this.cam.rotate(dt * 1.4 * (this.cam.ride ? -1 : 1));
    if (k.has('e')) this.cam.rotate(-dt * 1.4 * (this.cam.ride ? -1 : 1));
    if (k.has('pageup') || k.has('+') || k.has('=')) this.cam.zoom(1 - dt * 1.5);
    if (k.has('pagedown') || k.has('-')) this.cam.zoom(1 + dt * 1.5);
    if (!this.rDown && !this.lDown) this.hovered = this.overCanvas ? this.pickUnit(this.mx, this.my) : null;
    this.updateCursor();
  }

  private curKind: CursorKind | '' = '';
  /** the pointer says what a click would do: select, move, attack, charge, bombard, star shell, or no way there */
  private updateCursor() {
    let k: CursorKind = 'arrow';
    const hv = this.hovered, mine = this.mine;
    this.hoverSpots = null;
    if (this.touchMode) k = 'arrow';
    else if (this.scoutMode) k = 'bombard';
    else if (this.taskMode) k = hv ? (hv.side === this.w.playerSide ? 'select' : 'attack') : 'move';
    else if (this.cam.ride) k = 'arrow';
    else if (this.bombardMode) k = 'bombard';
    else if (this.flareMode) k = 'flare';
    else if (hv && hv.side === this.w.playerSide) k = 'select';
    else if (hv && mine.length) k = this.chargeMode ? 'charge' : 'attack';
    else if (mine.length && this.overCanvas) {
      const g = this.cam.pickGround(this.mx, this.my);
      const spots = g && !this.lDown && !this.rDown && !this.mDown ? this.occupySpots(g.x, g.z) : [];
      if (spots.length) { k = 'occupy'; this.hoverSpots = spots; }
      else k = g && mine.some(u => this.w.terrain.passable(g.x, g.z, u.def.mobility)) ? 'move' : 'nogo';
    }
    if (k !== this.curKind) { this.curKind = k; this.canvas.style.cursor = cursorCss(k); }
  }
}

/** about how long, in words */
export const lasts = (s: number) => s < 60 ? `about ${Math.max(5, Math.round(s / 5) * 5)} s` : `about ${Math.round(s / 30) / 2} min`;
const TASK_ASK: Record<TaskKind, string> = { take: 'the place to be taken', hold: 'the ground to be held', support: 'the friendly unit to be supported', harass: 'the enemy, or the ground, to be kept under fire' };
const QUEUEABLE = new Set(['form', 'fire', 'hold', 'occupy', 'deploy', 'withdraw']);
const ACT_NAMES: Record<string, string> = { form: 'form', fire: 'fire', hold: 'hold ground', occupy: 'occupy cover', deploy: 'deploy / limber guns', withdraw: 'withdraw' };
const ACT_ARG: Record<string, string> = { line: 'line', column: 'column', square: 'square', extended: 'extended order', skirmish: 'skirmish order', volley: 'volleys', independent: 'independent fire', atWill: 'at will', hold: '– hold fire' };

