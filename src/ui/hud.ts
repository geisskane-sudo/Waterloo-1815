// HTML interface, kept out of the battlefield's way:
//  - a thin top strip (clock, objectives, force bars)
//  - compact unit cards (icon, strength, morale ring) along the bottom
//  - a slim icon order bar above the cards showing only what the selection can do
//  - a hover card with details; Tab (or the ⓘ button) pins an expanded panel
//  - in-world banners with state colour, morale-reason badges and casualty pop-ups
//  - the deployment phase strip with a "Begin the battle" button
import { LIGHT_NAMES, WEATHER_NAMES } from '../sim/conditions';
import { unitIcon } from './unitIcons';
import { canTask, placeName, TASK_NAMES, type TaskKind } from '../sim/purpose';
import { heatOf } from '../sim/rear';
import { afterAction } from './afterAction';
import { aimFor, aimHtml, type Aim } from '../scenario/aim';
import { openFieldGuide } from './fieldGuide';
import { UNIT_TYPES } from '../data/units';
import { hitChance } from '../sim/combat';
import { SUPPLY_RADIUS } from '../sim/supply';
import type { World } from '../sim/world';
import type { Order, Unit } from '../sim/unit';
import { type RTSCamera } from '../render/camera';
import { lasts, type Input } from './input';
import { FORMATION_NAMES, FIRE_MODE_NAMES, type FormationType } from '../data/units';
import type { FireMode } from '../data/weapons';
import { SHELL_NAMES, rangeState } from '../sim/artillery';
import { agoText } from '../sim/scouts';
import { GROUND_NAMES } from '../terrain/terrain';
import { avgCover } from '../sim/combat';
import { ICONS, GROUND, rankReasons, reasonBadge } from './icons';
import { SIDE_NAMES } from '../scenario/types';
import { VIA_NAMES } from '../sim/command';
import { officerTemper, TEMPER_NAMES } from '../sim/temper';
import { enemyName, madeOut } from '../sim/sight';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const pct = (v: number) => Math.round(Math.max(0, Math.min(100, v)));
const STATE_COL: Record<string, string> = { steady: '#6fbf5a', shaken: '#d8c24a', wavering: '#e08a3a', broken: '#d84a3a', routing: '#d84a3a' };
const expLabel = (e: number) => e > 0.8 ? 'Veteran' : e > 0.6 ? 'Seasoned' : e > 0.4 ? 'Trained' : 'Raw';
const bar = (v: number, col: string, label: string, text?: string) =>
  `<div class="bar" title="${label}"><span class="bl">${label}</span><div class="bt"><div class="bf" style="width:${pct(v)}%;background:${col}"></div></div><span class="bv">${text ?? pct(v)}</span></div>`;
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const RING_R = 15, RING_C = 2 * Math.PI * RING_R;

const TASK_HELP: Record<TaskKind, string> = { take: 'go there, clear it and hold it', hold: 'defend the ground about a place', support: 'keep by a friend and help it', harass: 'fire from afar, fall back if rushed' };

export class HUD {
  private banners = new Map<number, HTMLDivElement>();
  private cards = new Map<number, HTMLDivElement>();
  private barKey = '';
  private acc = 0;
  private endShown = false;
  detailPinned = false;
  /** which small bar is open above the touch order bar (formation, fire, more) */
  private tPop: string | null = null;
  private flashT = 0;
  private pops: { u: Unit; n: number; t: number; el: HTMLDivElement }[] = [];
  fireLines = true;

  private updateTouchBar() {
    const on = this.input.touchMode;
    document.body.classList.toggle('touch', on);
    const tb = $('touchbar');
    tb.classList.toggle('hidden', !on);
    if (!on) return;
    tb.querySelector('[data-t="queue"]')?.classList.toggle('on', this.input.touchQueue);
  }
  constructor(private w: World, private cam: RTSCamera, private input: Input, private onBegin: () => void) {
    this.buildCards();
    for (const u of w.units) {
      const b = document.createElement('div');
      b.className = 'banner ' + (u.side === w.playerSide ? 'own' : 'enemy');
      b.innerHTML = `<div class="flag"><span class="ic">${unitIcon(u.def)}</span><span class="nm">${esc(u.short)}</span><span class="rs"></span>${u.art ? '<span class="drill hidden"></span>' : ''}</div><div class="ms"></div><div class="st"><i></i></div>`;
      b.addEventListener('mousedown', e => { e.stopPropagation(); });
      b.addEventListener('click', e => {
        e.stopPropagation();
        if (this.input.taskMode && this.input.mine.length) { this.input.taskAt(0, 0, u); return; }
        // on a touch screen a tapped banner does what a tap on its men does: add or drop your unit, attack an enemy
        if (this.input.touchMode) { if (u.side !== w.playerSide && this.input.mine.length) this.input.attackFromBanner(u, this.input.touchQueue); else this.input.select(u, u.side === w.playerSide); return; }
        if (e.shiftKey && u.side !== w.playerSide && this.input.mine.length) { this.input.attack(u, false, true); return; }
        this.input.select(u, e.shiftKey || e.ctrlKey);
      });
      b.addEventListener('dblclick', e => { e.stopPropagation(); this.cam.setTarget(u.cx, u.cz); });
      b.addEventListener('mouseenter', () => { this.hoverUnit = u; });
      b.addEventListener('mouseleave', () => { if (this.hoverUnit === u) this.hoverUnit = null; });
      b.addEventListener('contextmenu', e => {
        e.preventDefault(); e.stopPropagation();
        if (this.input.taskMode && this.input.mine.length) { this.input.taskAt(0, 0, u); return; }
        if (u.side !== w.playerSide) this.input.attackFromBanner(u, e.shiftKey);
        else { const r = (document.getElementById('gl') as HTMLCanvasElement).getBoundingClientRect(); this.input.rightClickAt(e.clientX - r.left, e.clientY - r.top, e.shiftKey); }
      });
      $('banners').appendChild(b);
      this.banners.set(u.id, b);
    }
    // (on pointerdown: the card is redrawn several times a second, which can swallow a click)
    $('panel').addEventListener('pointerdown', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-guide]'); if (b) { e.preventDefault(); e.stopPropagation(); openFieldGuide(UNIT_TYPES[b.dataset.guide!]); } });
    $('panel').addEventListener('click', e => { if (!this.touch || (e.target as HTMLElement).closest('[data-guide]') || !$('guide').classList.contains('hidden')) return; this.detailPinned = !this.detailPinned; this.barKey = ''; this.updateDetail(); });
    $('ridebar').addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('[data-r]') as HTMLElement | null; if (!b) return;
      if (b.dataset.r === 'auto') { this.w.autoCommand = !this.w.autoCommand; this.flash(this.w.autoCommand ? 'The army AI has the command: watch the battle unfold' : 'You have the command again'); }
      else if (b.dataset.r === 'back') { this.cam.stopRide(); this.input.toggleRide(); }
      else this.input.toggleRide();
      this.rideKey = ''; this.updateRideBar();
    });
    $('ride-btn').addEventListener('click', () => { this.input.toggleRide(); this.rideKey = ''; this.updateRideBar(); });
    $('orderbar').addEventListener('mouseenter', () => { this.overBar = true; });
    $('orderbar').addEventListener('mouseleave', () => { this.overBar = false; this.overCmd = ''; });
    $('orderbar').addEventListener('mouseover', e => { const b = (e.target as HTMLElement).closest?.('[data-cmd]') as HTMLElement | null; this.overCmd = b?.dataset.cmd ?? ''; });
    $('orderbar').addEventListener('click', e => {
      const el = (e.target as HTMLElement).closest('[data-cmd]') as HTMLElement | null;
      if (!el) return;
      const [cmd, arg] = el.dataset.cmd!.split(':');
      if (cmd === 'begin') { this.onBegin(); return; }
      if (cmd === 'tpop') { this.tPop = this.tPop === arg ? null : arg; this.input.shellPop = false; this.barKey = ''; this.updateOrderBar(); return; }
      if (cmd !== 'shell') this.tPop = null;
      this.input.command(cmd, arg, (e as MouseEvent).shiftKey || this.input.touchQueue);
      this.barKey = ''; this.updateOrderBar();
    });
    // an open menu closes on Esc or a click on the field
    const shut = () => { this.tPop = null; this.barKey = ''; this.updateOrderBar(); };
    document.getElementById('gl')!.addEventListener('mousedown', () => { if (this.tPop) shut(); });
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && this.tPop) { e.stopImmediatePropagation(); shut(); } }, { capture: true });
    input.onChange = () => { this.barKey = ''; this.updateOrderBar(); this.updateCards(); this.updateDetail(); this.updateTouchBar(); };
    // touch screens: a column of buttons for what the mouse and keys do (clear, all, queue, the view)
    $('touchbar').addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('[data-t]') as HTMLElement | null; if (!b) return;
      e.stopPropagation();
      const ip = this.input;
      switch (b.dataset.t) {
        case 'none': ip.chargeMode = ip.bombardMode = ip.flareMode = ip.scoutMode = false; ip.taskMode = null; ip.shellPop = false; ip.select(null); break;
        case 'all': ip.selectAll(); break;
        case 'queue': ip.toggleQueue(); break;
        case 'view': this.cam.stopRide(); this.cam.preset(this.cam.gdist > 400 ? 'close' : 'tactical'); break;
        case 'focus': ip.focusSelection(); break;
        case 'help': $('help').classList.toggle('hidden'); break;
      }
      this.updateTouchBar();
    });
    this.updateTouchBar();
    this.initAim();
    input.onToggleDetail = () => { this.detailPinned = !this.detailPinned; this.updateDetail(); };
    input.onFlash = (t) => this.flash(t);
  }
  hoverUnit: Unit | null = null;
  /** pointer over the order bar: range rings are shown */
  overBar = false;
  /** the order-bar button under the pointer (for previews) */
  overCmd = '';

  flash(text: string) { const f = $('flash'); f.textContent = text; f.classList.remove('hidden'); this.flashT = 2.5; }

  // ---------------- cards ----------------
  private buildCards() {
    const root = $('cards');
    root.innerHTML = '';
    for (const u of this.w.units.filter(x => x.side === this.w.playerSide && !x.ai.pending)) {
      const c = document.createElement('div');
      c.className = 'card';
      c.innerHTML = `<svg class="ring" viewBox="0 0 36 36"><circle class="rb" cx="18" cy="18" r="${RING_R}"/><circle class="rf" cx="18" cy="18" r="${RING_R}" stroke-dasharray="${RING_C}" stroke-dashoffset="0"/></svg><div class="ci">${unitIcon(u.def)}</div><div class="cs"></div><div class="cg"></div><div class="cbars"><i class="bm"><b></b></i><i class="ba"><b></b></i></div>`;
      c.addEventListener('click', e => this.input.taskMode === 'support' && this.input.mine.length ? this.input.taskAt(0, 0, u) : this.input.select(u, e.shiftKey || e.ctrlKey || this.input.touchMode));
      c.addEventListener('dblclick', () => this.cam.setTarget(u.cx, u.cz));
      c.addEventListener('mouseenter', () => { this.hoverUnit = u; });
      c.addEventListener('mouseleave', () => { if (this.hoverUnit === u) this.hoverUnit = null; });
      root.appendChild(c);
      this.cards.set(u.id, c);
    }
  }
  private updateCards() {
    for (const u of this.w.units) {
      const c = this.cards.get(u.id); if (!c) continue;
      c.classList.toggle('sel', this.input.selected.has(u));
      c.classList.toggle('dead', u.removed);
      c.classList.toggle('rout', u.isRouting);
      (c.querySelector('.cs') as HTMLElement).textContent = u.removed ? '–' : String(u.alive);
      const rf = c.querySelector('.rf') as SVGCircleElement;
      rf.style.strokeDashoffset = String(RING_C * (1 - pct(u.morale) / 100));
      rf.style.stroke = STATE_COL[u.state];
      const gi = this.input.groups.findIndex(g => g.includes(u));
      (c.querySelector('.cg') as HTMLElement).textContent = gi >= 0 ? String(gi) : '';
      // bars (owner, 2026-11-18): morale in the state's colour, ammunition in brass
      const mf = pct(u.morale), af = u.art ? artAmmoFrac(u) : u.firearm ? u.ammo / Math.max(1, u.ammoMax) : -1;
      const bm = c.querySelector('.bm b') as HTMLElement, ba = c.querySelector('.ba') as HTMLElement;
      bm.style.width = mf + '%'; bm.style.background = STATE_COL[u.state];
      ba.style.visibility = af < 0 ? 'hidden' : '';
      if (af >= 0) { const b = ba.firstElementChild as HTMLElement; b.style.width = Math.round(Math.min(1, af) * 100) + '%'; b.style.background = af < 0.2 ? '#d0503a' : '#c9a24a'; }
      c.title = `${u.short} · ${u.alive} men · ${u.state} · morale ${Math.round(mf)}%${af >= 0 ? ` · ammunition ${Math.round(Math.min(1, af) * 100)}%` : ''}`;
    }
  }

  // ---------------- order bar ----------------
  private updateOrderBar() {
    const bar = $('orderbar');
    const units = this.input.mine;
    const deploying = this.w.phase === 'deploy';
    if (!units.some(u => u.art)) this.input.shellPop = false;
    if (!units.length && !deploying) { bar.classList.add('hidden'); this.barKey = ''; this.overBar = false; return; }
    bar.classList.remove('hidden');
    const key = (deploying ? 'D' + this.w.scouts.left + '/' + this.w.scouts.sent.length + this.w.scouts.out + (this.input.scoutMode ? 's' : '') : '') + (this.input.taskMode ?? '') + units.map(u => u.task?.kind[0] ?? '-').join('') + units.map(u => `${u.id}${u.formation}${u.pendingFormation ?? ''}${u.fireMode}${u.holdGround ? 1 : 0}${u.occupy ? 'o' : ''}${u.deployState}${u.autoShell ? 'a' : u.shellType}${u.order.run ? 'r' : ''}${u.art ? Object.values(u.shells).join('.') : ''}`).join() + (this.input.shellPop ? 'P' : '') + (this.input.chargeMode ? 'C' : '') + (this.input.bombardMode ? 'L' : '') + (this.input.flareMode ? 'J' : '') + units.map(u => u.starShells ?? '').join('') + units.map(u => u.groundTarget ? 'g' : '').join('') + (this.detailPinned ? 'D' : '') + (this.touch ? 'T' : '') + (this.tPop ?? '') + (this.input.touchQueue ? 'Q' : '') + (deploying ? units.map(u => u.queue.length || u.task ? 'q' : '-').join('') : '');
    if (key === this.barKey) return;
    this.barKey = key;
    if (deploying && !units.length) {
      bar.innerHTML = `<span class="ob-label">${this.w.scouts.sent.length && !this.w.scouts.out ? 'Your scouts go together' : this.input.touchMode ? 'Tap units, then tap or drag in the shaded zone to place them; beyond it, orders to begin with' : 'Deployment: select units, right-click or right-drag inside the shaded zone to place them; beyond it, or with Shift, for orders to begin with'}</span>` + this.scoutBtn() + this.btn('begin', ICONS.begin, 'Begin the battle', 'on big');
      return;
    }
    const forms = new Set<FormationType>(); const fires = new Set<FireMode>();
    for (const x of units) { x.def.formations.forEach(f => forms.add(f)); x.def.fireModes.forEach(f => fires.add(f)); }
    const keyF: Record<string, string> = { line: 'F1', column: 'F2', square: 'F3', extended: 'F4', skirmish: 'F5' };
    const keyM: Record<string, string> = { volley: 'V', independent: 'I', atWill: 'X', hold: 'Z' };
    const all = (f: (u: Unit) => boolean) => units.every(f);
    let formB = '', fireB = '';
    for (const f of forms) if (f !== 'deployed' && f !== 'limbered') formB += this.btn(`form:${f}`, ICONS[f] ?? '', `${FORMATION_NAMES[f]}${keyF[f] ? ' [' + keyF[f] + ']' : ''}`, all(u => u.formation === f) ? 'on' : '');
    for (const m of fires) fireB += this.btn(`fire:${m}`, ICONS[m], `${FIRE_MODE_NAMES[m]} [${keyM[m]}]`, all(u => u.fireMode === m) ? 'on' : '');
    // on a touch screen the bar keeps only the main orders: formation and fire open small bars above, the rest sit under ⋯
    if (this.touch) { this.touchBar(bar, units, deploying, formB, fireB); return; }
    // one button each for formation and fire, showing what most of the selection is doing; the choices open above (owner, 2026-12-22)
    const most = <T extends string>(vals: T[]) => [...new Set(vals)].sort((p, q) => vals.filter(v => v === q).length - vals.filter(v => v === p).length)[0];
    const choice = (cmd: string, icon: string, name: string, k: string | undefined, on: boolean) => `<button data-cmd="${cmd}" class="obp ${on ? 'on' : ''}"${on ? ' aria-pressed="true"' : ''}>${icon}<span>${name}</span><kbd>${k ?? ''}</kbd></button>`;
    const menu = (id: string, icon: string, title: string, inner: string) => inner ? `<span class="ob-wrap">${this.btn('tpop:' + id, icon, title, 'menu' + (this.tPop === id ? ' open' : ''))}${this.tPop === id ? `<div class="ob-pop list">${inner}</div>` : ''}</span>` : '';
    const f0 = most(units.map(u => u.pendingFormation ?? u.formation)), m0 = most(units.map(u => u.fireMode));
    const formL = [...forms].filter(f => f !== 'deployed' && f !== 'limbered').map(f => choice(`form:${f}`, ICONS[f] ?? '', FORMATION_NAMES[f], keyF[f], all(u => u.formation === f))).join('');
    const fireL = [...fires].map(m => choice(`fire:${m}`, ICONS[m], FIRE_MODE_NAMES[m], keyM[m], all(u => u.fireMode === m))).join('');
    let h = '<div class="og">' + menu('form', ICONS[f0] ?? ICONS.line, `Formation: ${FORMATION_NAMES[f0]} – click to choose [F1–F5]`, formL)
      + menu('fire', ICONS[m0], `Fire: ${FIRE_MODE_NAMES[m0]} – click to choose [V I X Z]`, fireL) + '</div><div class="og">';
    h += this.taskMenu(units);
    const movers = !deploying && units.some(u => !u.art || u.deployState === 'limbered');
    if (movers) h += this.btn('run', ICONS.run, 'At the double [R] (or double right-click)', all(u => u.order.run && u.order.type !== 'idle') ? 'on' : '');
    if (units.some(u => !u.art)) h += this.btn('hold', ICONS.holdground, 'Hold ground: keep facing this way, no wheeling or pursuit [G]', all(u => u.holdGround) ? 'on' : '');
    // specialist orders sit under More (2026-12-22); their keys work as before
    let more = '';
    if (units.some(u => u.def.category === 'infantry')) more += this.btn('occupy', ICONS.occupy, 'Occupy walls and houses where halted: men spread into the best cover within 45 m [O]', all(u => u.occupy || u.def.category !== 'infantry') ? 'on' : '');
    if (!deploying) h += this.btn('withdraw', ICONS.withdraw, 'Withdraw facing the enemy [B]');
    if (!deploying && units.some(u => !u.art)) h += this.btn('charge', ICONS.charge, 'Charge [C] (or double right-click an enemy)', this.input.chargeMode ? 'on warn' : '');
    if (!deploying) h += this.btn('halt', ICONS.halt, 'Halt [Backspace]');
    if (units.some(u => u.art)) {
      const limbered = units.filter(u => u.art).every(u => u.deployState === 'limbered');
      h += this.btn('deploy', limbered ? ICONS.deploy : ICONS.limber, limbered ? 'Deploy the guns [T]' : (units.filter(x => x.art).every(x => x.def.draught === 'horse') ? 'Limber up [T]' : 'Load the guns on the mules [T]'));
      const u = units.find(u => u.art)!;
      const laid = units.filter(x => x.art).some(x => x.groundTarget);
      more += this.btn('bombard', ICONS.bombard, laid ? 'Bombard: guns firing on a marked spot – mark another, or give any move or attack order to stop [L]' : 'Bombard a spot: right-click a wall, house or gateway for the guns to fire on (or Ctrl + right-click) [L]', this.input.bombardMode ? 'on warn' : laid ? 'on' : '');
      const guns = units.filter(x => x.art);
      const stars = guns.reduce((a, g) => a + (g.starShells ?? 0), 0);
      if (guns.some(g => g.starShells !== undefined) && !deploying) more += this.btn('flare', ICONS.flare, stars ? `Star shell: light up a spot 150 m across for 40 s (${stars} left) – then right-click the ground [J]` : 'No star shells left', (this.input.flareMode ? 'on warn' : '') + (stars ? '' : ' off'));
      h += `<span class="ob-wrap">${this.btn('shell', ICONS.shell, `Ammunition: ${u.autoShell ? 'automatic' : SHELL_NAMES[u.shellType]} – click to choose [N]`, (u.autoShell ? '' : 'on') + (this.input.shellPop ? ' open' : ''))}`;
      if (this.input.shellPop) {
        const types = (['shrapnel', 'common', 'case', 'roundshot'] as const).filter(s => guns.some(g => g.shells[s] !== undefined));
        const count = (s: typeof types[number]) => guns.reduce((a, g) => a + (g.shells[s] ?? 0), 0);
        h += `<div class="ob-pop">` + `<button data-cmd="shellset:auto" class="obp ${guns.every(g => g.autoShell) ? 'on' : ''}" title="The gunners choose by range and target">Automatic</button>`
          + types.map(s => `<button data-cmd="shellset:${s}" class="obp ${guns.every(g => !g.autoShell && g.shellType === s) ? 'on' : ''}" ${count(s) ? '' : 'disabled'}>${SHELL_NAMES[s]} <span class="dim">${count(s)}</span></button>`).join('') + `</div>`;
      }
      h += `</span>`;
    }
    const moreOn = /class="ob on|warn/.test(more);
    // a single order needs no menu of its own
    if ((more.match(/<button/g) ?? []).length === 1) h += more;
    else if (more) h += `<span class="ob-wrap">${this.btn('tpop:more', ICONS.more, 'More orders: occupy, bombard, star shell', (this.tPop === 'more' ? 'open ' : '') + (moreOn ? 'lit' : ''))}${this.tPop === 'more' ? `<div class="ob-pop">${more}</div>` : ''}</span>`;
    if (deploying && units.some(u => u.queue.length || u.task)) h += this.btn('halt', ICONS.halt, 'Take back the orders for the start [Backspace]');
    h += this.btn('queue', ICONS.queue, 'Chain orders: each waits for the ones before it [U], or hold Shift', this.input.touchQueue ? 'on' : '');
    h += '</div><div class="og">';
    h += this.btn('detail', ICONS.detail, 'Unit details [Tab]', this.detailPinned ? 'on' : '');
    h += this.btn('focus', ICONS.focus, 'Centre on selection [F]');
    h += '</div>';
    if (deploying) h += this.scoutBtn() + this.btn('begin', ICONS.begin, 'Begin the battle', 'on big');
    bar.innerHTML = h;
  }
  /** the order bar on a touch screen: fewer buttons, the rest in pop-up bars */
  private touchBar(bar: HTMLElement, units: Unit[], deploying: boolean, formB: string, fireB: string) {
    const all = (f: (u: Unit) => boolean) => units.every(f);
    const pop = (id: string, icon: string, title: string, inner: string, cls = '') => inner ? `<span class="ob-wrap">${this.btn('tpop:' + id, icon, title, cls + (this.tPop === id ? ' open' : ''))}${this.tPop === id ? `<div class="ob-pop">${inner}</div>` : ''}</span>` : '';
    const u0 = units[0];
    let h = '<div class="og">';
    h += pop('form', ICONS[u0.formation] ?? ICONS.line ?? '', `Formation: ${FORMATION_NAMES[u0.formation]}`, formB);
    h += pop('fire', ICONS[u0.fireMode] ?? '', `Fire: ${FIRE_MODE_NAMES[u0.fireMode]}`, fireB);
    h += '</div><div class="og">';
    h += this.taskMenu(units);
    const movers = !deploying && units.some(u => !u.art || u.deployState === 'limbered');
    if (movers) h += this.btn('run', ICONS.run, 'At the double', all(u => u.order.run && u.order.type !== 'idle') ? 'on' : '');
    if (units.some(u => !u.art)) h += this.btn('hold', ICONS.holdground, 'Hold ground', all(u => u.holdGround) ? 'on' : '');
    if (!deploying) h += this.btn('withdraw', ICONS.withdraw, 'Withdraw facing the enemy');
    if (!deploying && units.some(u => !u.art)) h += this.btn('charge', ICONS.charge, 'Charge (or double tap an enemy)', this.input.chargeMode ? 'on warn' : '');
    if (!deploying) h += this.btn('halt', ICONS.halt, 'Halt');
    else if (units.some(u => u.queue.length || u.task)) h += this.btn('halt', ICONS.halt, 'Take back the orders for the start');
    let more = '';
    if (units.some(u => u.def.category === 'infantry')) more += this.btn('occupy', ICONS.occupy, 'Occupy walls and houses', all(u => u.occupy || u.def.category !== 'infantry') ? 'on' : '');
    const guns = units.filter(x => x.art);
    if (guns.length) {
      const limbered = guns.every(u => u.deployState === 'limbered');
      h += this.btn('deploy', limbered ? ICONS.deploy : ICONS.limber, limbered ? 'Deploy the guns' : 'Limber up');
      const g = guns[0];
      h += `<span class="ob-wrap">${this.btn('shell', ICONS.shell, `Ammunition: ${g.autoShell ? 'automatic' : SHELL_NAMES[g.shellType]}`, (g.autoShell ? '' : 'on') + (this.input.shellPop ? ' open' : ''))}`;
      if (this.input.shellPop) {
        const types = (['shrapnel', 'common', 'case', 'roundshot'] as const).filter(s => guns.some(x => x.shells[s] !== undefined));
        const count = (s: typeof types[number]) => guns.reduce((a, x) => a + (x.shells[s] ?? 0), 0);
        h += `<div class="ob-pop"><button data-cmd="shellset:auto" class="obp ${guns.every(x => x.autoShell) ? 'on' : ''}">Automatic</button>`
          + types.map(s => `<button data-cmd="shellset:${s}" class="obp ${guns.every(x => !x.autoShell && x.shellType === s) ? 'on' : ''}" ${count(s) ? '' : 'disabled'}>${SHELL_NAMES[s]} <span class="dim">${count(s)}</span></button>`).join('') + `</div>`;
      }
      h += '</span>';
      const laid = guns.some(x => x.groundTarget);
      more += this.btn('bombard', ICONS.bombard, 'Bombard a spot: then tap a wall, house or gateway', this.input.bombardMode ? 'on warn' : laid ? 'on' : '');
      const stars = guns.reduce((a, x) => a + (x.starShells ?? 0), 0);
      if (guns.some(x => x.starShells !== undefined) && !deploying) more += this.btn('flare', ICONS.flare, stars ? `Star shell (${stars} left): then tap the ground` : 'No star shells left', (this.input.flareMode ? 'on warn' : '') + (stars ? '' : ' off'));
    }
    h += pop('more', ICONS.more, 'More orders', more, /class="ob on|warn/.test(more) ? 'lit' : '');
    h += '</div>';
    if (deploying) h += this.scoutBtn() + this.btn('begin', ICONS.begin, 'Begin the battle', 'on big');
    bar.innerHTML = h;
  }
  /** the purposes (sim/purpose.ts): one button, the four in a menu above it */
  private taskMenu(units: Unit[]): string {
    if (!units.some(canTask)) return '';
    const mode = this.input.taskMode, all = (k: TaskKind) => units.every(u => u.task?.kind === k), cur = mode ?? (Object.keys(TASK_NAMES) as TaskKind[]).find(all);
    const inner = (Object.keys(TASK_NAMES) as TaskKind[]).map(k => `<button data-cmd="task:${k}" class="obp ${mode === k || all(k) ? 'on' : ''}" title="${TASK_HELP[k]}">${ICONS['task_' + k]}<span>${TASK_NAMES[k]}</span><small class="dim">${TASK_HELP[k]}</small></button>`).join('');
    return `<span class="ob-wrap">${this.btn('tpop:task', ICONS[cur ? 'task_' + cur : 'task'], `Purpose${cur ? ': ' + TASK_NAMES[cur] : ''} – say what is to be done and leave the rest to the officer${this.touch ? '' : ' [P]'}`, 'menu' + (this.tPop === 'task' ? ' open' : '') + (mode ? ' on warn' : cur ? ' on' : ''))}${this.tPop === 'task' ? `<div class="ob-pop list tasks">${inner}</div>` : ''}</span>`;
  }
  private get touch() { return this.input.touchMode; }
  /** scouts for the ground beyond his own lines: placed first, then all sent out together */
  private scoutBtn() {
    const sc = this.w.scouts, n = sc.left, on = sc.sent.length;
    if (sc.out) return '';
    return this.btn('scout', ICONS.scout + `<i class="cnt">${n}</i>`, `${n ? `Place a scout (${n} left): ${this.touch ? 'tap' : 'click'} where he is to look, or one already placed to take him back` : `Move a scout: ${this.touch ? 'tap' : 'click'} him to take him back`}${this.touch ? '' : ' [Y]'}`, this.input.scoutMode ? 'on warn' : '')
      + (on ? this.btn('scoutgo', '', `Send out ${on > 1 ? on + ' scouts' : '1 scout'}`, 'big' + (n ? '' : ' on')) : '');
  }
  private btn(cmd: string, icon: string, title: string, cls = '') {
    return `<button data-cmd="${cmd}" class="ob ${cls}" title="${esc(title)}" aria-label="${esc(title)}"${cls.includes('off') ? ' aria-disabled="true"' : ''}${/\bon\b/.test(cls) ? ' aria-pressed="true"' : ''}>${icon}${cls.includes('big') ? `<span>${esc(title)}</span>` : ''}</button>`;
  }

  // ---------------- details (hover card / pinned panel) ----------------
  private updateDetail() {
    const panel = $('panel');
    const units = this.input.mine;
    const insp = this.input.inspect;
    const target = this.touch ? (units[0] ?? insp) : this.hoverUnit ?? this.input.hovered ?? (this.detailPinned ? (units[0] ?? insp) : null);
    if (!target && !(this.detailPinned && units.length > 1)) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    panel.classList.toggle('pinned', this.detailPinned);
    panel.classList.toggle('compact', this.touch && !this.detailPinned);
    if (this.touch && !this.detailPinned) {
      // one line on a phone; a tap opens the full card
      const u = target!;
      const own = u.side === this.w.playerSide;
      const r = own ? rankReasons(u.moraleReasons)[0] : undefined;
      const st = own ? u.state.toUpperCase() : u.isRouting ? 'ROUTING' : u.state === 'steady' ? 'FORMED' : 'DISORDERED';
      panel.innerHTML = `<span class="pic${own ? '' : ' enemy'}">${unitIcon(u.def)}</span> <b>${esc(own ? u.short : enemyName(this.w, u))}</b> <span class="dim">${own ? u.alive : 'c. ' + Math.max(5, Math.round(u.alive / 10) * 10)}</span>`
        + ` <span class="state" style="background:${STATE_COL[u.state]}">${st}</span>${r ? ` <span class="reason">${reasonBadge(r)} ${r.title}</span>` : ''}`
        + (own && units.length > 1 ? ` <span class="dim">+${units.length - 1}</span>` : '') + ' <span class="dim">▸</span>';
      return;
    }
    if (this.detailPinned && units.length > 1 && !this.hoverUnit) {
      panel.innerHTML = `<div class="ph"><b>${units.length} units selected</b></div>` + units.map(u =>
        `<div class="mrow"><span>${unitIcon(u.def)} ${esc(u.short)}</span><span>${u.alive}</span><span style="color:${STATE_COL[u.state]}">${u.state}</span><span class="dim">${esc(this.statusOf(u))}</span></div>`).join('');
      return;
    }
    const u = target!;
    panel.innerHTML = u.side === this.w.playerSide ? this.unitInfo(u, this.detailPinned) : this.enemyInfo(u);
  }

  private unitInfo(u: Unit, full: boolean) {
    const fa = u.firearm, art = u.art;
    const ammoF = art ? artAmmoFrac(u) : u.ammoMax ? u.ammo / u.ammoMax : 0;
    const reasons = rankReasons(u.moraleReasons).map(r => `<span class="reason">${reasonBadge(r)} ${r.title}</span>`).join('');
    const brief = `
      <div class="ph"><span class="pic">${unitIcon(u.def)}</span><div><div class="pn">${esc(u.short)} <span class="dim small">${u.alive}/${u.startMen}</span></div>
      <div class="pd">${esc(u.name)}</div></div></div>
      <div class="pr"><span class="state" style="background:${STATE_COL[u.state]}">${u.state.toUpperCase()}</span> ${reasons || '<span class="dim">no particular strain</span>'}</div>
      <div class="bars">${bar(u.confidence, '#7aa6d8', 'Confidence')}${bar(u.cohesion, '#8fc27a', 'Cohesion')}${bar(u.fatigue, '#d0a060', 'Fatigue')}${bar(100 - u.strain, '#b9a3d6', 'Nerve')}${bar(u.suppression, '#d06a5a', 'Suppression')}${bar(ammoF * 100, '#c9a64a', fa && !art ? 'Rounds a man' : 'Ammunition', art ? String(Object.values(u.shells).reduce((a, n) => a + (n ?? 0), 0)) : fa ? String(roundsAMan(u)) : '')}${heatOf(this.w) ? bar(u.thirst, '#5fb0c4', 'Thirst') : ''}</div>
      <div class="pr order">${esc(this.statusOf(u))}</div>${this.orderLine(u)}${this.taskLine(u)}${this.thenLine(u)}${this.rearLine(u)}`;
    if (!full) return brief + `<div class="pr dim small">${this.touch ? 'Tap for full details' : 'Tab for full details'}</div>`;
    const guide = `<div class="pr"><button class="g-link" data-guide="${u.def.id}">Field guide ›</button></div>`;
    const offs = u.officers.map(o => `<span class="${o.alive ? '' : 'deadoff'}" title="Leadership ${pct(o.leadership * 100)} · Competence ${pct(o.competence * 100)} · Initiative ${pct(o.initiative * 100)} · Discipline ${pct(o.discipline * 100)} · Experience ${pct(o.experience * 100)}">${o.alive ? '' : '† '}${esc(o.rank)} ${esc(o.name)}${o === u.commander ? ` (${TEMPER_NAMES[officerTemper(o, u.experience)]})` : ''}</span>`).join(', ');
    let weapon = '';
    if (fa) weapon = `${esc(fa.name)} — ${fa.loading}-loader, effective ${fa.effectiveRangeM} m, max ${fa.maxRangeM} m, up to ${fa.mechanicalRpm} rds/min`;
    if (art) weapon = `2 × ${esc(art.name)} — max ${art.maxRangeM} m; ${u.gunsInAction}/2 guns manned`;
    const ammo = art ? Object.entries(u.shells).map(([k, v]) => `${SHELL_NAMES[k as keyof typeof SHELL_NAMES]} ${v}`).join(' · ') : `${u.ammo.toLocaleString()} rds (${roundsAMan(u)}/man)`;
    const frm = FORMATION_NAMES[u.formation] + (u.pendingFormation ? ` → ${FORMATION_NAMES[u.pendingFormation]}…` : '') + (u.formation === 'line' || u.formation === 'extended' ? ` (${Math.min(u.files, u.alive)} files)` : '');
    return brief + `
      <div class="pr dim small">${esc(u.designation)} ${u.fictional ? '<span class="fict">fictional</span>' : ''} · ${u.def.discipline} · ${expLabel(u.experience)}</div>
      ${guide}
      <div class="pr"><b>Officers</b> ${offs} · <b>Leadership</b> ${pct(u.leadership * 100)}</div>
      <div class="pr"><b>Arms</b> ${weapon}${u.melee ? ` · ${esc(u.melee.name)}` : ''}</div>
      <div class="pr small"><b>Ammunition</b> ${ammo}</div>
      <div class="pr"><b>Formation</b> ${frm} · <b>Fire</b> ${FIRE_MODE_NAMES[u.fireMode]}${u.holdGround ? ' · holding ground' : ''}${u.occupying ? ' · occupying cover' : u.occupy ? ' · will occupy cover when halted' : ''}</div>
      <div class="pr"><b>Inflicted</b> ${u.kills} · <b>Fired</b> ${u.shotsFired} rds</div>`;
  }

  /** the purpose it has been given, and what its officer is about */
  private taskLine(u: Unit): string {
    const t = u.task; if (!t) return '';
    return `<div class="pr small task"><b>${TASK_NAMES[t.kind]} ${esc(t.unit ? (t.unit.side === u.side ? t.unit.short : enemyName(this.w, t.unit)) : t.kind === 'harass' ? 'the enemy there' : t.place)}:</b> ${esc(this.w.phase === 'deploy' ? 'when the battle begins' : t.note || 'about to begin')}</div>`;
  }
  /** the orders chained after what it is doing now */
  private thenLine(u: Unit): string {
    const then = u.task ? u.task.then : u.queue; if (!then.length) return '';
    const name = (o: Order) => { const p = o.act?.task; return p ? `${p.kind} ${p.unit ? (p.unit.side === u.side ? p.unit.short : enemyName(this.w, p.unit)) : p.kind === 'harass' ? 'the enemy there' : placeName(this.w, p.x, p.z)}` : o.act ? { form: 'form ' + (FORMATION_NAMES[o.act.arg as FormationType] ?? '').toLowerCase(), fire: 'fire: ' + (FIRE_MODE_NAMES[o.act.arg as FireMode] ?? '').toLowerCase(), hold: 'hold ground', occupy: 'take cover', deploy: 'deploy or limber the guns', withdraw: 'withdraw' }[o.act.cmd] ?? o.act.cmd : o.type === 'attack' && o.target ? `${o.charge ? 'charge' : 'attack'} ${enemyName(this.w, o.target)}` : o.run ? 'march at the double' : 'march'; };
    return `<div class="pr small task"><b>${this.w.phase === 'deploy' && !u.task ? 'When the battle begins' : 'Then'}:</b> ${esc(then.slice(0, 6).map(name).join(', then '))}${then.length > 6 ? ' …' : ''}</div>`;
  }
  /** what is coming up to it from the rear, and the wounded with it (sim/rear.ts) */
  private rearLine(u: Unit): string {
    const R = this.w.rearward, out: string[] = [];
    for (const p of R.parties) if (p.u === u && p.state !== 'back') out.push(p.state === 'busy' ? { ammo: 'Cartridges being given out', shells: 'Shells being unloaded', water: 'Water being given out', bearers: '' }[p.load] : { ammo: 'Ammunition mules on their way', shells: 'Shells on their way', water: 'Water on its way', bearers: '' }[p.load]);
    if (u.ai.carrying) out.push(`Carrying ${u.ai.carrying.length} wounded`); else if (u.ai.hurtNear) out.push(`${u.ai.hurtNear} wounded lying by it`);
    return out.length ? `<div class="pr small">${out.join(' · ')}</div>` : '';
  }
  /** orders by messenger: what is on its way to the unit, or how an order would reach it */
  private orderLine(u: Unit): string {
    const w = this.w; if (!w.realism.couriers || w.phase !== 'battle' || u.isRouting) return '';
    const d = w.cmd.pending(u);
    if (d) { const old = w.cmd.replaced(u) && u.task; return `<div class="pr small"><b>✉\uFE0E New order on its way ${VIA_NAMES[d.via]}, ${lasts(w.cmd.left(d, u))}:</b> ${esc(d.orders.filter(o => o.c.u === u).map(o => o.c.label).join(', '))}${old ? '<br><span class="dim">Until it comes:</span>' : ''}</div>`; }
    const { to, via } = w.cmd.how(u), s = w.cmd.eta(to, via), grp = w.cmd.localGroup(u), by = grp[0].commander, name = by && by.name !== '—' ? `${by.rank} ${by.name}` : grp[0].short;
    const local = grp.length < 2 ? '' : grp[0] === u ? `<div class="pr dim small">${esc(name)} commands the ${grp.length} units here and passes orders on</div>` : `<div class="pr dim small">Under ${esc(name)} (${esc(grp[0].short)}), who passes orders on</div>`;
    return local + (via === 'voice' ? '' : `<div class="pr dim small">Orders reach ${to === u ? 'it' : 'its commander'} ${VIA_NAMES[via]}, in about ${s < 60 ? Math.round(s / 5) * 5 + ' s' : (Math.round(s / 30) / 2) + ' min'}</div>`);
  }
  /** status line, with the ammunition situation where it matters */
  private statusOf(u: Unit): string {
    if (u.ai.drawing) return 'Drawing ammunition from the reserve…';
    if (u.firearm && !u.art && u.ammo / Math.max(1, u.ammoMax) < 0.2 && !u.isRouting) {
      const r = this.w.reserve[u.side];
      return r > 0 ? `${u.status} — low on ammunition: send it near your HQ to refill` : `${u.status} — low on ammunition, and the reserve is spent`;
    }
    if (u.def.category === 'hq') return `${u.status} · ammunition reserve ${this.w.reserve[u.side].toLocaleString()} rds (companies within ${SUPPLY_RADIUS} m refill when not firing)`;
    return u.status;
  }

  private enemyInfo(u: Unit) {
    if (!madeOut(this.w, u)) {
      const n = Math.max(10, Math.round(u.alive / 50) * 50), s0 = this.input.mine[0];
      return `<div class="ph"><span class="pic enemy">${unitIcon(u.def)}</span><div><div class="pn">${esc(enemyName(this.w, u))}</div><div class="pd">Too far off to make out</div></div></div>
        <div class="pr"><b>Strength</b> perhaps ${n}</div>${s0 ? `<div class="pr"><b>Range from selection</b> about ${Math.round(Math.hypot(u.cx - s0.cx, u.cz - s0.cz) / 50) * 50} m</div>` : ''}`;
    }
    const est = Math.max(5, Math.round(u.alive / 10) * 10);
    const fa = u.firearm, art = u.art;
    const sel = this.input.mine[0];
    const range = sel ? Math.round(Math.hypot(u.cx - sel.cx, u.cz - sel.cz)) : null;
    return `<div class="ph"><span class="pic enemy">${unitIcon(u.def)}</span><div><div class="pn">${esc(u.short)}</div><div class="pd">${esc(u.def.name)}</div></div></div>
      <div class="pr"><b>Strength</b> c. ${est} · <span class="state" style="background:${STATE_COL[u.state]}">${u.isRouting ? 'ROUTING' : u.state === 'steady' ? 'FORMED' : 'DISORDERED'}</span> · ${FORMATION_NAMES[u.formation]}</div>
      <div class="pr"><b>Arms</b> ${fa ? esc(fa.short) : art ? esc(art.short) : ''}${u.melee ? ' · ' + esc(u.melee.name) : ''}</div>
      ${range !== null ? `<div class="pr"><b>Range from selection</b> ${range} m</div>` : ''}
      <div class="pr dim small">${esc(u.def.description)}</div>`;
  }

  // ---------------- what you are there to do ----------------
  /** the card is up through deployment; afterwards the top strip's Attacking / Defending button calls it back */
  private aimShut = false;
  private aimAsked = false;
  private aim?: Aim;
  private initAim() {
    const w = this.w;
    this.aim = aimFor(w.scenario, w.objectives.list.map(o => o.name), w.units.some(u => u.def.wounded));
    $('aim').innerHTML = `<button class="aim-x" title="Close">×</button>${aimHtml(this.aim)}`;
    $('aim').classList.add('hidden');
    $('aim').onclick = e => { if ((e.target as HTMLElement).closest('.aim-x')) this.showAim(false); };
    // (on pointerdown: the strip is redrawn several times a second, which can swallow a click)
    $('top').addEventListener('pointerdown', e => { if (!(e.target as HTMLElement).closest('[data-aim]')) return; e.preventDefault(); e.stopPropagation(); this.showAim($('aim').classList.contains('hidden')); });
    // a touch on the field, the orders or the unit cards puts it away (on a phone it lies over the order menus)
    for (const id of ['gl', 'bottom']) $(id).addEventListener('pointerdown', () => this.showAim(false), true);
  }
  private showAim(on: boolean) { this.aimAsked = on; this.aimShut = !on; this.updateAim(); }
  private updateAim() {
    const on = !this.w.result && !this.aimShut && (this.w.phase === 'deploy' || this.aimAsked);
    $('aim').classList.toggle('hidden', !on);
  }
  private aimChip() {
    const a = this.aim!;
    return `<button class="aim-chip ${a.stance}" data-aim title="${esc(a.how)}: what wins and loses">${a.stance === 'attack' ? 'Attacking' : 'Defending'} ?</button>`;
  }

  // ---------------- top strip ----------------
  private updateTop() {
    const w = this.w, o = w.objectives, v = w.scenario.victory;
    this.updateAim();
    const verb = w.scenario.op ? '' : v.attacker === w.playerSide ? 'Take ' : 'Hold ';
    const objs = o.list.map(ob => {
      const own = o.owner(ob);
      const txt = ob.contested ? 'contested' : own ? SIDE_NAMES[own] : 'neutral';
      const k = (ob.progress + 1) / 2 * 100;
      return `<div class="obj" title="${esc(ob.description)}"><span>⚑ ${verb}${esc(ob.name)}</span><div class="ob"><div style="width:${k}%"></div></div><span class="os ${own ?? ''}">${txt}</span></div>`;
    }).join('');
    const op = w.op;
    let opTxt = '';
    if (op && op.def.kind === 'guns') opTxt = op.guns().map(g => `<div class="obj"><span>${esc(g.short)}</span><span class="os">${esc(g.ai.stranded ? g.status : 'on its way out')}</span></div>`).join('') + (op.gunsOut ? `<div class="obj"><span>Sections saved</span><span class="os british">${op.gunsOut}</span></div>` : '');
    if (op && op.def.kind === 'raid') opTxt = `<div class="obj"><span>${op.alarmT < 0 ? 'The camp is asleep' : 'The alarm is given'}</span><span class="os">${op.picquetsLost()}/${op.def.picquets ?? 2} picquets overrun</span></div>`;
    if (op && op.start + op.wStart > 0) {
      const B = op.start, need = Math.ceil(B * op.need), lost = op.lost();
      if (op.start > 0) opTxt = `<div class="obj" title="Baggage animals: ${need} must reach ${esc(w.scenario.op?.exit?.name ?? 'the exit')}; more than ${B - need} lost and the day is lost"><span>🐪 Baggage</span><div class="ob"><div style="width:${op.through / B * 100}%"></div></div><span class="os">${op.through}/${need} through · ${lost} lost</span></div>`;
      if (op.wStart > 0) {
        const WB = op.wStart, wn = Math.ceil(WB * op.wNeed), wl = op.wLost();
        opTxt += `<div class="obj" title="Wounded: ${wn} must reach ${esc(w.scenario.op?.exit?.name ?? 'the exit')}; more than ${WB - wn} lost and the day is lost"><span>✚ Wounded</span><div class="ob"><div style="width:${op.wThrough / WB * 100}%"></div></div><span class="os">${op.wThrough}/${wn} through · ${wl} lost</span></div>`;
      }
      if (op.clearedT >= 0) opTxt += `<div class="obj"><span>Rearguard away</span><span class="os">${op.fightThrough}/${Math.ceil(op.fightGoal)}</span></div>`;
    }
    const ps = w.playerSide, es = ps === 'british' ? 'french' : 'british';
    const me = o.strength(ps), en = o.strength(es);
    const hold = o.holdTimer > 0 ? `<div class="hold">Objectives held: ${Math.ceil(v.holdToWinS - o.holdTimer)} s</div>` : '';
    const lossMe = 1 - me.alive / me.start;
    if (this.touch) {
      // one thin line: clock, each objective coloured by who holds it, both sides' strength
      const objs1 = o.list.map(ob => { const own = o.owner(ob); return `<span class="os ${ob.contested ? '' : own ?? ''}" title="${esc(ob.description)}">⚑ ${verb}${esc(ob.name)}${ob.contested ? ' ⚔' : ''}</span>`; }).join(' ');
      const opT = op && op.def.kind === 'guns' ? ` <span>guns saved ${op.gunsOut}</span>` : op && op.def.kind === 'raid' ? ` <span>${op.alarmT < 0 ? 'camp asleep' : 'alarm given'}</span>` : op && op.start + op.wStart > 0 ? (op.start > 0 ? ` <span>🐪 ${op.through}/${Math.ceil(op.start * op.need)} · ${op.lost()} lost</span>` : '') + (op.wStart > 0 ? ` <span>✚ ${op.wThrough}/${Math.ceil(op.wStart * op.wNeed)}</span>` : '') : '';
      const held = o.holdTimer > 0 ? ` <span class="hold">held ${Math.ceil(v.holdToWinS - o.holdTimer)} s</span>` : '';
      const clock = w.phase === 'deploy' ? '<span class="deploy">DEPLOY</span>' : fmtTime(w.time);
      $('top').innerHTML = `<span class="clock">${clock}${this.condTag()}</span> ${this.aimChip()} ${objs1}${opT}${held} <span class="forces1"><span class="os ${ps}">${me.effective}</span> · <span class="dim">enemy</span> ${Math.round(en.effective / en.start * 100)}%</span>`;
      $('top').classList.add('thin');
      return;
    }
    const phase = w.phase === 'deploy' ? '<span class="deploy">DEPLOYMENT</span>' : fmtTime(w.time);
    $('top').innerHTML = `
      <div class="clock">${phase}${this.condTag()}</div>
      ${this.aimChip()}
      <div class="objs">${objs}${opTxt}${hold}</div>
      <div class="forces">
        <div title="Your losses: you give up at ${Math.round(v.lossLimit[ps] * 100)}%">${SIDE_NAMES[ps]}: ${me.effective} effective · losses ${Math.round(lossMe * 100)}% <div class="fb"><div style="width:${pct(100 - lossMe / v.lossLimit[ps] * 100)}%;background:#5d8fd0"></div></div></div>
        <div title="Enemy force breaks when ${Math.round(v.breakFraction[es] * 100)}% of it is routed or lost">${SIDE_NAMES[es]} (est.): ${Math.round(en.effective / en.start * 100)}% <div class="fb"><div style="width:${pct((en.effective / en.start - (1 - v.breakFraction[es])) / v.breakFraction[es] * 100)}%;background:#d0584a"></div></div></div>
      </div>`;
  }

  /** the light and the weather, beside the clock (nothing on a clear day) */
  private condTag() {
    const c = this.w.cond;
    if (c.light === 'day' && c.weather === 'clear') { const h = heatOf(this.w); return h ? ` <span class="cond" title="${h > 1 ? 'Fierce heat' : 'Hot'}: men grow thirsty">${ICONS.day}${h > 1 ? '!' : ''}</span>` : ''; }
    const glyph = ICONS[c.light] + (c.weather === 'rain' ? ICONS.rain : c.weather === 'snow' ? ICONS.snow : '');
    const stars = this.w.units.filter(u => u.side === this.w.playerSide && u.starShells !== undefined).reduce((a, u) => a + (u.starShells ?? 0), 0);
    const title = `${LIGHT_NAMES[c.light]}${c.weather !== 'clear' ? ', ' + WEATHER_NAMES[c.weather].toLowerCase() : ''}${stars ? ` · ${stars} star shells left` : ''}`;
    return ` <span class="cond" title="${esc(title)}" aria-label="${esc(title)}">${glyph}</span>`;
  }

  private updateMessages() {
    const w = this.w;
    const recent = w.messages.filter(m => w.time - m.t < 14).slice(-5);
    $('messages').innerHTML = recent.map(m => `<div class="msg ${m.side}" style="opacity:${Math.min(1, (14 - (w.time - m.t)) / 3)}">${esc(m.text)}</div>`).join('');
  }

  /** banner badge for the ground a unit stands in: real cover, or concealment in standing grain */
  private groundBadge(u: Unit): string {
    const t = this.w.terrain;
    let inCrop = 0, n = 0;
    for (let i = 0; i < u.soldiers.length; i += 4) { const s = u.soldiers[i]; if (!s.alive || s.kind === 'gun') continue; n++; if (t.crop[t.idxAt(s.x, s.z)]) inCrop++; }
    const cover = avgCover(this.w, u);
    if (cover >= 0.3) return `<span class="cov" title="In cover: about ${Math.round(cover * 100)}% protection from fire" aria-label="In cover">${GROUND.cover}</span>`;
    if (n && inCrop / n > 0.5) return `<span class="cov" title="In standing crops: hard to see, but no protection from fire" aria-label="Hidden in crops">${GROUND.crop}</span>`;
    return '';
  }

  /** our own guns: finding the range, or on the target (owner, 2026-12-27) */
  private rangeBadge(u: Unit): string {
    const s = u.art && u.side === this.w.playerSide ? rangeState(this.w, u) : null;
    return s === 'on' ? `<span class="cov rng on" title="On target: the range is found, until the target moves" aria-label="On target">${GROUND.ranged}</span>`
      : s ? `<span class="cov rng" title="Ranging: finding the range by trial shots" aria-label="Ranging">${GROUND.ranging}</span>` : '';
  }

  /** what the scouts reported, and where they went */
  private scoutEls: HTMLElement[] = [];
  private updateScouts() {
    const w = this.w, sc = w.scouts, deploy = w.phase === 'deploy';
    const list = [...sc.reports.map(r => ({ x: r.x, z: r.z, cls: r.kind === 'rumour' ? 'rep rumour' : 'rep', html: `<b>${esc(r.text)}</b><span>${agoText(r.age)}</span>`, title: r.kind === 'rumour' ? 'A rumour: it may be false' : 'A scout’s report: it may be out of date, or wrong' })),
      ...sc.sent.filter(s => deploy || (s.at ? !s.home : !s.lost!.found || !this.w.units.some(u => u.side === w.playerSide && Math.hypot(u.cx - s.x, u.cz - s.z) < 60))).map(s => ({ x: s.at?.x ?? s.x, z: s.at?.z ?? s.z, cls: s.result,
        html: ICONS.scout + (s.lost ? `<span>${!s.lost.found ? 'scout not back' : s.lost.left === 'horse' ? 'riderless horse' : 'scout killed'}</span>` : s.result === 'placed' ? '<span>to go here</span>' : deploy && s.result === 'nothing' ? '<span>nothing seen</span>' : deploy ? '' : '<span>riding back</span>'), title: s.lost ? 'A scout was sent here and has not come back' : 'Your scout' }))];
    while (this.scoutEls.length > list.length) this.scoutEls.pop()!.remove();
    list.forEach((m, i) => {
      let el = this.scoutEls[i];
      if (!el) { el = document.createElement('div'); $('banners').appendChild(el); this.scoutEls.push(el); }
      const cls = `scout ${m.cls}${deploy ? '' : ' old'}`; if (el.className !== cls) el.className = cls;
      if (el.dataset.h !== m.html) { el.dataset.h = m.html; el.innerHTML = m.html; el.setAttribute('aria-label', m.title); }
      const p = this.cam.project(m.x, w.terrain.heightAt(m.x, m.z) + 5 + Math.min(12, this.cam.dist / 60), m.z);
      if (!p || p.x < -80 || p.y < -40 || p.x > this.cam.width + 80 || p.y > this.cam.height + 40) { el.style.display = 'none'; return; }
      el.style.display = ''; el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -100%)`;
    });
  }

  // ---------------- banners & pop-ups ----------------
  private updateBanners(dt: number) {
    const w = this.w;
    this.updateScouts();
    if (w.phase !== 'deploy') this.input.scoutMode = false;
    for (const u of w.units) {
      const b = this.banners.get(u.id)!;
      const visible = !u.removed && u.alive > 0 && (u.side === w.playerSide || u.spotted[w.playerSide]);
      // losses suffered while a unit is unseen or off-screen are not shown later as a stale burst
      const offscreen = () => { b.style.display = 'none'; u.ai.hitsRecent = 0; u.ai.hitsAcc = 0; };
      if (!visible) { offscreen(); continue; }
      const p = this.cam.project(u.cx, u.cy + 7 + Math.min(14, this.cam.dist / 60), u.cz);
      if (!p || p.x < -50 || p.y < -50 || p.x > this.cam.width + 50 || p.y > this.cam.height + 50) { offscreen(); continue; }
      b.style.display = '';
      b.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -100%)`;
      const sel = this.input.selected.has(u) || this.input.inspect === u, hov = this.hoverUnit === u || this.input.hovered === u;
      b.classList.toggle('sel', sel);
      b.classList.toggle('hov', hov);
      // far banners fade back so they do not crowd the view (owner, 2026-12-22: the names were intrusive)
      b.style.opacity = sel || hov ? '1' : String(Math.max(0.45, Math.min(1, 1.2 - p.d / 1500)));
      const st = b.querySelector('.st i') as HTMLElement;
      st.style.width = (u.side === w.playerSide ? pct(100 * u.alive / Math.max(1, u.startMen)) : 100) + '%';
      if (u.art) {
        const dr = b.querySelector('.drill') as HTMLElement, on = u.deployState === 'deploying' || u.deployState === 'limbering';
        dr.classList.toggle('hidden', !on);
        if (on) { dr.style.setProperty('--p', (1 - u.deployTimer / Math.max(0.1, u.deployTotal)).toFixed(2)); dr.title = u.deployState === 'deploying' ? 'Unlimbering' : 'Limbering up'; }
      }
      b.classList.toggle('far', this.cam.dist > 700);
      b.classList.toggle('rout', u.isRouting);
      b.classList.toggle('shaken', u.state !== 'steady' && !u.isRouting);
      const ms = b.querySelector('.ms') as HTMLElement;
      ms.style.background = STATE_COL[u.state];
      ms.style.width = (u.side === w.playerSide ? pct(u.morale) : 100) + '%';
      if (w.realism.sight && u.side !== w.playerSide) { const nm = b.querySelector('.nm') as HTMLElement, t = enemyName(w, u); if (nm.textContent !== t) nm.textContent = t; }
      const rs = b.querySelector('.rs') as HTMLElement;
      // the most severe reason only, and how many more (all of them in the unit's card and detail panel)
      const ranked = rankReasons(u.side === w.playerSide ? u.moraleReasons : u.moraleReasons.filter(r => r === 'melee' || r === 'routers'));
      const mail = u.side === w.playerSide && w.cmd.pending(u);
      const html = (mail ? `<span class="cov" title="An order is on its way ${VIA_NAMES[mail.via]}" aria-label="Order on its way">✉\uFE0E</span>` : '') + this.rangeBadge(u) + this.groundBadge(u) + (ranked.length ? reasonBadge(ranked[0]) + (ranked.length > 1 ? `<span class="rmore" title="${ranked.slice(1).map(r => r.title).join(' · ')}">+${ranked.length - 1}</span>` : '') : '');
      if (rs.innerHTML !== html) rs.innerHTML = html;
      b.style.zIndex = String(10000 - Math.round(p.d));
      // casualty pop-ups
      const hits = u.ai.hitsRecent ?? 0;
      if (hits > 0) {
        u.ai.hitsAcc = (u.ai.hitsAcc ?? 0) + hits; u.ai.hitsRecent = 0;
        u.ai.hitsAccT = w.time;
      }
      if (u.ai.hitsAcc > 0 && w.time - (u.ai.hitsAccT ?? 0) > 0.8) {
        const el = document.createElement('div');
        el.className = 'pop ' + (u.side === w.playerSide ? 'own' : 'enemy');
        el.textContent = `−${u.ai.hitsAcc}`;
        $('banners').appendChild(el);
        this.pops.push({ u, n: u.ai.hitsAcc, t: 0, el });
        u.ai.hitsAcc = 0;
      }
    }
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const p = this.pops[i];
      p.t += dt;
      if (p.t > 1.8) { p.el.remove(); this.pops.splice(i, 1); continue; }
      const u = p.u;
      const s = this.cam.project(u.cx, u.cy + 4, u.cz);
      if (!s) { p.el.style.display = 'none'; continue; }
      p.el.style.display = '';
      p.el.style.opacity = String(Math.min(1, 2 - p.t));
      p.el.style.transform = `translate(${Math.round(s.x + 18)}px, ${Math.round(s.y - 20 - p.t * 28)}px)`;
    }
  }

  /** at the headquarters: who he is with, the telescope, the way back, and the switch that hands the army to the army AI */
  private rideKey = '';
  private updateRideBar() {
    const c = this.cam, r = c.ride, bar = $('ridebar'), gv = $('glassview');
    $('ride-btn').classList.toggle('on', !!r);
    $('stick').classList.toggle('hidden', !r || !this.touch);
    document.documentElement.classList.toggle('riding', !!r);
    if (!r) { bar.classList.add('hidden'); gv.classList.add('hidden'); this.rideKey = ''; return; }
    // the telescope: a round eyepiece over the view once it magnifies
    const up = c.glass > 1.25; gv.classList.toggle('hidden', !up); if (up) gv.dataset.x = `×${Math.round(c.glass)}`;
    const p = this.w.cmd.post(), away = p.unit ? Math.hypot(p.x - r.x, p.z - r.z) : 0, far = away > 60;
    const who = !p.unit ? 'Alone on the field' : far ? `${Math.round(away / 20) * 20} m from ${p.hq ? 'the headquarters' : p.unit.short}` : p.hq ? (this.w.playerSide === 'british' ? 'On the staff, at the headquarters' : `With the staff of ${p.unit.short}`) : `With ${p.unit.short}`;
    const auto = this.w.autoCommand, key = who + auto;
    if (key === this.rideKey) return;
    this.rideKey = key;
    bar.classList.remove('hidden');
    bar.innerHTML = `<span class="rb-who">${esc(who)}</span>`
      + (this.touch ? '' : `<span class="dim small">W A S D walk · Shift run · drag look · wheel: telescope</span>`)
      + (far ? `<button data-r="back" title="Go back to the headquarters">Back to the HQ</button>` : '')
      + `<button data-r="auto" class="${auto ? 'on' : ''}" title="Hand your army to the army AI while you watch (orders you give still count)">Auto-command: ${auto ? 'on' : 'off'}</button>`
      + `<button data-r="leave" title="Back to the view from above [K]">Leave</button>`;
  }

  private updateTooltip(mx: number, my: number, dt: number) {
    const tip = $('tooltip');
    const h = this.input.hovered;
    const over = this.input.overCanvas;
    // (a readout of the ground under the pointer sat above the minimap; removed at the owner's wish, 2026-12-08)
    const lines: string[] = [];
    if (over && h && h.side !== this.w.playerSide) {
      const sel = this.input.mine;
      for (const s of sel.slice(0, 3)) {
        const r = Math.round(Math.hypot(h.cx - s.cx, h.cz - s.cz));
        const see = this.w.losFraction(s, h) > 0.12;
        const max = s.art ? s.art.maxRangeM : s.firearm?.maxRangeM ?? 0, eff = s.art ? s.art.effectiveRangeM : s.firearm?.effectiveRangeM ?? 0;
        const rng = !max ? '' : r <= eff ? 'effective range' : r <= max ? 'long range' : 'out of range';
        lines.push(`${esc(s.short)}: ${r} m · ${see ? 'in view' : '<span class="warn">no line of sight</span>'}${rng ? ' · ' + rng : ''}${this.fireEstimate(s, h, r, see)}`);
      }
      if (sel.length) lines.push(`<span class="dim">${this.input.flareMode ? 'Right-click: STAR SHELL over this spot' : this.input.bombardMode ? 'Right-click: BOMBARD this spot' : this.input.chargeMode ? 'Right-click: CHARGE' : 'Right-click: attack · double right-click: charge'}</span>`);
    }
    if (over && !h && this.input.hoverSpots) lines.push(`<b>Occupy</b> <span class="dim">right-click: ${this.w.phase === 'deploy' ? 'place the men' : 'go'} here and man the walls</span>`);
    if (!lines.length) { tip.style.display = 'none'; return; }
    tip.style.display = '';
    tip.innerHTML = lines.join('<br>');
    // keep it clear of the bottom interface: flip above the pointer near the bottom of the screen
    const below = my < this.cam.height - 200;
    tip.style.transform = below ? `translate(${mx + 16}px, ${my + 18}px)` : `translate(${mx + 16}px, calc(${my - 12}px - 100%))`;
  }

  /** expected effect of this unit's fire on the target, as the player would judge it from experience */
  private fireEstimate(s: Unit, t: Unit, r: number, see: boolean): string {
    const fa = s.firearm;
    if (!fa || s.art || !see || r > fa.maxRangeM) return '';
    const m = this.w.fireMask(s, t);
    if (m.v > 0.8) return ` · <span class="warn">masked by ${esc(m.by?.short ?? 'friends')}</span>`;
    if (r > fa.effectiveRangeM * 1.6 && s.fireMode !== 'volley') return ' · <span class="dim">only volleys carry this far</span>';
    let men = 0; for (const x of s.soldiers) if (x.alive && x.officer < 0 && x.kind !== 'gun') men++;
    const mode = s.fireMode === 'hold' ? (s.canVolley ? 'volley' : 'independent') : s.fireMode;
    const p = hitChance(this.w, s, t, r, mode);
    const per = men * s.props.fireFraction * (1 - m.v) * p;
    const word = per < 0.6 ? 'negligible' : per < 2 ? 'light' : per < 5 ? 'telling' : 'heavy';
    const note = m.v > 0.3 ? ` (${Math.round(m.v * 100)}% masked)` : '';
    return ` · ${word} fire, ~${per < 1 ? per.toFixed(1) : Math.round(per)} hit${per >= 1.5 ? 's' : ''} per ${mode === 'volley' ? 'volley' : 'round'}${note}`;
  }

  showEnd() {
    if (this.endShown || !this.w.result) return;
    this.endShown = true;
    const w = this.w, r = w.result!;
    const won = r.winner === w.playerSide;
    const rows = (side: 'british' | 'french') => w.units.filter(u => u.side === side && !u.ai.pending).map(u =>
      `<tr><td>${esc(u.short)}</td><td>${u.startMen}</td><td>${u.startMen - u.alive}</td><td>${u.removed ? (u.ai.leaving ? 'went home' : u.alive ? 'fled' : 'destroyed') : u.state}</td><td>${u.kills}</td></tr>`).join('');
    // totals: men each side brought, lost, and killed (owner: show overall kills on the final screen)
    const units = (side: 'british' | 'french') => w.units.filter(u => u.side === side && !u.ai.pending);
    const tot = (side: 'british' | 'french') => { const us = units(side); return { men: us.reduce((a, u) => a + u.startMen, 0), lost: us.reduce((a, u) => a + u.startMen - u.alive, 0), kills: us.reduce((a, u) => a + u.kills, 0), dead: Object.values(w.casualties[side]).reduce((a, v) => a + v, 0) }; };
    const tb = tot('british'), ta = tot('french');
    const totRow = (t: ReturnType<typeof tot>) => `<tr class="tot"><td>Total</td><td>${t.men}</td><td>${t.lost}</td><td></td><td>${t.kills}</td></tr>`;
    $('end').innerHTML = `<div class="endbox"><h1>${won ? 'Victory' : 'Defeat'}</h1><p>${esc(r.reason)}</p>
      <div class="killsum"><div><span class="kn">${tb.kills}</span><span class="kl">casualties inflicted by the British</span></div><div><span class="kn">${ta.kills}</span><span class="kl">casualties inflicted by the French</span></div><div><span class="kn">${tb.dead + ta.dead}</span><span class="kl">casualties in all · British ${w.killed.british} killed, ${tb.dead - w.killed.british} wounded · French ${w.killed.french} killed, ${ta.dead - w.killed.french} wounded</span></div></div>
      ${w.rearward.saved.british + w.rearward.left.british + w.rearward.saved.french > 0 ? `<p class="small">Wounded brought in: British ${w.rearward.saved.british}, French ${w.rearward.saved.french}. Left to the enemy: British ${w.rearward.left.british}, French ${w.rearward.left.french}.</p>` : ''}
      ${afterAction(w)}
      <p class="dim small">Battle time ${fmtTime(w.time)}</p>
      <div class="tables"><table><tr><th>British</th><th>Men</th><th>Lost</th><th>State</th><th>Inflicted</th></tr>${rows('british')}${totRow(tb)}</table>
      <table><tr><th>French</th><th>Men</th><th>Lost</th><th>State</th><th>Inflicted</th></tr>${rows('french')}${totRow(ta)}</table></div>
      <div class="row">${'<button onclick="location.reload()">Main menu</button>'}</div></div>`;
    $('end').classList.remove('hidden');
  }

  update(dt: number, mx: number, my: number) {
    if (this.w.rosterChanged) { this.w.rosterChanged = false; this.buildCards(); this.updateCards(); }
    this.updateBanners(dt);
    this.acc += dt;
    if (this.acc > 0.2) {
      this.acc = 0;
      this.updateTop(); this.updateCards(); this.updateOrderBar(); this.updateMessages(); this.updateDetail(); this.updateRideBar();
      if (this.w.result) this.showEnd();
    }
    this.updateTooltip(mx, my, dt);
    if (this.flashT > 0) { this.flashT -= dt; if (this.flashT <= 0) $('flash').classList.add('hidden'); }
    const bx = $('box');
    if (this.input.boxStart && this.input.boxEnd) {
      const a = this.input.boxStart, b = this.input.boxEnd;
      bx.style.display = 'block';
      bx.style.left = Math.min(a.x, b.x) + 'px'; bx.style.top = Math.min(a.y, b.y) + 'px';
      bx.style.width = Math.abs(a.x - b.x) + 'px'; bx.style.height = Math.abs(a.y - b.y) + 'px';
    } else bx.style.display = 'none';
  }
}

const roundsAMan = (u: Unit) => u.alive ? Math.round(u.ammo / Math.max(1, u.soldiers.filter(s => s.alive && s.kind !== 'gun' && !s.sword).length)) : 0;
function artAmmoFrac(u: Unit) {
  if (!u.art) return 0;
  const max = Object.values(u.art.ammo).reduce((a, b) => a + (b ?? 0), 0) * 2;
  const cur = Object.values(u.shells).reduce((a, b) => a + (b ?? 0), 0);
  return cur / Math.max(1, max);
}
