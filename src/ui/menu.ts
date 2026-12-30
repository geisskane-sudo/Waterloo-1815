// Menus: choose a side for La Haye Sainte, the briefing, and the settings.
import { setTipsEnabled, tipsEnabled } from './tips';
import { display, saveDisplay } from './display';
import { markdown } from './md';
import history from '../../docs/HISTORICAL_NOTES.md';
import credits from '../../assets/CREDITS.md';
import type { Side } from '../data/units';
import { SIDE_NAMES, type ScenarioDef } from '../scenario/types';
import { haieSainte } from '../scenario/haieSainte';
import { bloodEnabled, setBloodEnabled } from '../render/effects';
import { fieldGuide } from './fieldGuide';
import { aimFor, aimHtml } from '../scenario/aim';
import { DAY, type Conditions, type Light, type Weather } from '../sim/conditions';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function savedQuality(): 'high' | 'medium' | 'low' {
  const v = (document.getElementById('menu-quality') as HTMLSelectElement | null)?.value;
  return v === 'medium' || v === 'low' ? v : 'high';
}

export type Screen = 'main' | 'settings' | 'help' | 'brief';
const SCREENS: Record<Screen, string> = { main: 'start', settings: 'settings', help: 'help', brief: 'brief' };

export class Menu {
  /** set once a battle has started: the menu must never reappear over it */
  inBattle = false;
  private current: Screen = 'main';
  constructor(private onStart: (s: ScenarioDef) => void) {
    this.initSettings();
    for (const b of document.querySelectorAll<HTMLElement>('[data-play]')) b.onclick = () => this.showBriefing(haieSainte(b.dataset.play as Side));
    document.querySelectorAll<HTMLElement>('[data-back]').forEach(b => { b.onclick = () => this.show('main'); });
    $('menu-settings-btn').onclick = () => { this.fillSettings(); this.show('settings'); };
    $('help').addEventListener('click', () => { if (this.inBattle) $('help').classList.add('hidden'); });
    $('brief-back').onclick = () => this.show('main');
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && !this.inBattle && this.current !== 'main') this.show('main'); });
  }

  show(which: Screen) {
    if (this.inBattle && which !== 'help') return;
    this.current = which;
    for (const [k, id] of Object.entries(SCREENS)) $(id).classList.toggle('hidden', k !== which);
  }

  // ---------------- settings ----------------
  private initSettings() {
    for (const b of document.querySelectorAll<HTMLElement>('[data-stab]')) b.onclick = () => {
      for (const o of document.querySelectorAll<HTMLElement>('[data-stab]')) o.classList.toggle('on', o === b);
      if (b.dataset.stab === 'guide' && !$('guide-body').firstChild) fieldGuide($('guide-body'));
      for (const p of document.querySelectorAll<HTMLElement>('[data-spane]')) p.classList.toggle('hidden', p.dataset.spane !== b.dataset.stab);
      $('settings').querySelector('.m-body')!.scrollTop = 0;
    };
    // the same controls the H key shows in battle
    $('set-controls').innerHTML = [...$('help').querySelectorAll('.box > .cols, .box > p.dim:not(:last-child)')].map(e => e.outerHTML).join('');
    $('history-body').innerHTML = markdown(history);
    $('credits-body').innerHTML = markdown(credits);
    const q = $('menu-quality') as HTMLSelectElement;
    try { const saved = localStorage.getItem('waterloo.quality'); if (saved) q.value = saved; } catch { /* storage unavailable */ }
    q.addEventListener('change', () => { try { localStorage.setItem('waterloo.quality', q.value); } catch { /* ignore */ } });
    const blood = $('menu-blood') as HTMLInputElement;
    blood.checked = bloodEnabled();
    blood.addEventListener('change', () => setBloodEnabled(blood.checked));
    const tips = $('menu-tips') as HTMLInputElement;
    tips.checked = tipsEnabled();
    tips.addEventListener('change', () => setTipsEnabled(tips.checked));
    $('set-display').addEventListener('change', e => {
      const el = e.target as HTMLInputElement | HTMLSelectElement, k = el.dataset.s; if (!k) return;
      const v = el instanceof HTMLInputElement ? el.checked : el.value;
      if (k === 'minimap') { try { localStorage.setItem('waterloo.minimap', v ? '1' : '0'); } catch { /* ignore */ } return; }
      (display as any)[k] = v;
      saveDisplay();
    });
  }

  /** the battle-screen switches as they stand (they can also be changed in battle) */
  private fillSettings() {
    for (const el of $('set-display').querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-s]')) {
      const k = el.dataset.s!;
      let v: unknown = (display as any)[k];
      if (k === 'minimap') { let saved: string | null = null; try { saved = localStorage.getItem('waterloo.minimap'); } catch { /* ignore */ } v = saved ? saved === '1' : !document.documentElement.classList.contains('touch'); }
      if (el instanceof HTMLInputElement) el.checked = !!v; else el.value = String(v);
    }
  }

  private showBriefing(sc: ScenarioDef) {
    $('brief-title').textContent = sc.title;
    $('brief-sub').textContent = `${sc.subtitle} · playing as the ${sc.playerSide === 'british' ? 'Allies' : SIDE_NAMES[sc.playerSide]}`;
    sc.aiTemper = (['cautious', 'steady', 'reckless'] as const)[Math.floor(Math.random() * 3)];
    const c: Conditions = sc.conditions ??= { ...DAY };
    const bl = $('brief-light') as HTMLSelectElement, bw = $('brief-weather') as HTMLSelectElement;
    bl.value = c.light; bw.value = c.weather;
    bl.onchange = bw.onchange = () => { sc.conditions = { light: bl.value as Light, weather: bw.value as Weather }; };
    $('brief-aim').innerHTML = aimHtml(aimFor(sc, sc.objectives(undefined as never).map(o => o.name)));
    $('brief-text').innerHTML = sc.briefing[sc.playerSide].map(p => `<p>${esc(p)}</p>`).join('')
      + '<p class="dim small">The battle opens with a deployment phase: place your units inside the shaded zones, then press <b>Begin the battle</b>.</p>'
      + `<h3>Simplified for the game</h3><ul>${sc.fictionalElements.map(f => `<li>${esc(f)}</li>`).join('')}</ul>`;
    $('brief-start').onclick = () => { if (this.inBattle) return; this.inBattle = true; (document.activeElement as HTMLElement | null)?.blur(); this.onStart(sc); };
    this.show('brief');
  }
}
