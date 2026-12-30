// After-action report: the losses and turning points of the battle, drawn from the simulation's own records
// (the chronicle, and when each man fell), with what to try next.
import type { World } from '../sim/world';
import type { Side } from '../data/units';
import { otherSide, SIDE_NAMES } from '../scenario/types';

const REASON_WORDS: Record<string, string> = {
  flanked: 'taken in flank', cavalry: 'threatened by horse', shelled: 'under shellfire', officer: 'an officer fell',
  noofficers: 'no officers left', lowammo: 'ammunition low', noammo: 'out of ammunition', losses: 'heavy losses',
  routers: 'friends running', strained: 'nerves worn', thirst: 'parched with thirst', suppressed: 'pinned by fire', exhausted: 'exhausted', melee: 'in close combat',
};

const CAUSE_WORDS: Record<string, string> = {
  fire: 'rifle and musket fire', melee: 'close combat', case: 'case shot', shrapnel: 'shrapnel', common: 'common shell',
  roundshot: 'roundshot', heat: 'the heat', cavalry: 'cavalry charges', charge: 'the shock of charges', bayonet: 'the bayonet', shell: 'shell fire',
};

function esc(s: string) { return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!)); }
function mmss(t: number) { const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, '0')}`; }
const ARTY = ['case', 'shrapnel', 'common', 'roundshot'];

const COLOUR: Record<Side, string> = { british: '#2f5788', french: '#8e3328' };
const SIDES: Side[] = ['british', 'french'];

interface Fall { t: number; side: Side; unit: string }
export interface TurningPoint { t: number; side: Side; weight: number; text: string }

function falls(w: World): Fall[] {
  return w.units.flatMap(u => u.soldiers.filter(s => !s.alive && s.deathT > 0).map(s => ({ t: s.deathT, side: u.side, unit: u.short }))).sort((a, b) => a.t - b.t);
}

/** the moments that swung the battle, weighted, the heaviest six in order of time */
export function turningPoints(w: World, fell = falls(w)): TurningPoint[] {
  const c = w.chronicle, out: TurningPoint[] = [];
  const add = (t: number, side: Side, weight: number, text: string) => out.push({ t, side, weight, text });
  for (const side of SIDES) {
    const breaks = c.filter(e => e.side === side && e.kind === 'broke');
    if (breaks.length) {
      const b = breaks[0], why = (b.reasons ?? []).map(r => REASON_WORDS[r]).filter(Boolean).slice(0, 3).join(', ');
      add(b.t, side, 80, `${b.unit ?? 'A unit'} was the first ${SIDE_NAMES[side]} unit to break${why ? ` (${why})` : ''}.`);
    }
    // a collapse: the most units breaking within two minutes of each other
    let best: typeof breaks = [];
    for (const b of breaks) { const run = breaks.filter(e => e.t >= b.t && e.t - b.t < 120); if (run.length > best.length) best = run; }
    const units = new Set(best.map(e => e.unit)).size;
    if (units >= 3) add(best[best.length - 1].t, side, 85, `${units} ${SIDE_NAMES[side]} units broke within two minutes: the panic spread.`);
    // the heaviest two minutes, if they cost a tenth of the army
    const own = fell.filter(f => f.side === side);
    const strength = w.units.reduce((a, u) => a + (u.side === side && !u.ai.pending ? u.startMen : 0), 0);
    let lo = 0, n = 0, at = 0;
    for (let i = 0, j = 0; i < own.length; i++) { while (own[i].t - own[j].t > 120) j++; if (i - j + 1 > n) { n = i - j + 1; lo = j; at = own[i].t; } }
    if (n >= 20 && n >= strength * 0.1) {
      const by: Record<string, number> = {};
      for (const f of own.slice(lo, lo + n)) by[f.unit] = (by[f.unit] ?? 0) + 1;
      const [worst, m] = Object.entries(by).sort((a, b) => b[1] - a[1])[0];
      add(at, side, 65, `The ${SIDE_NAMES[side]} army's worst two minutes: ${n} men down, ${m} of them from ${worst}.`);
    }
  }
  const once = new Set<string>();
  for (const e of c) {
    const first = (k: string) => !once.has(k) && !!once.add(k);
    if (e.kind === 'commander') add(e.t, e.side, 90, `${e.text}.`);
    else if (e.kind === 'objective') add(e.t, e.side, 70, `${e.text}.`);
    else if (e.kind === 'standard' && first('standard' + e.side)) add(e.t, e.side, 50, `${e.text}.`);
    else if (e.kind === 'plunder' && first('plunder')) add(e.t, e.side, 70, `${e.text}.`);
    else if (e.kind === 'arrived' && first('arrived' + e.side)) add(e.t, e.side, 30, `${e.text}.`);
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, 6).sort((a, b) => a.t - b.t);
}

/** losses over the battle, both armies, with the turning points numbered */
function chart(w: World, fell: Fall[], points: TurningPoint[]): string {
  const W = 440, H = 190, L = 34, R = 10, T = 22, B = 22, end = Math.max(60, w.time);
  const most = Math.max(10, ...SIDES.map(s => fell.filter(f => f.side === s).length));
  const step = [5, 10, 25, 50, 100, 250, 500, 1000].find(s => most / s <= 4) ?? 2000, top = Math.ceil(most / step) * step;
  const x = (t: number) => L + (W - L - R) * Math.min(1, t / end), y = (n: number) => H - B - (H - T - B) * n / top;
  let g = '';
  for (let n = 0; n <= top; n += step) g += `<path d="M${L} ${y(n)} H${W - R}" stroke="#c8b894" stroke-width="1"/><text x="${L - 5}" y="${y(n) + 4}" text-anchor="end">${n}</text>`;
  const every = [1, 2, 5, 10, 15, 30].find(m => end / 60 / m <= 7) ?? 60;
  for (let m = 0; m * 60 <= end; m += every) g += `<text x="${x(m * 60)}" y="${H - 6}" text-anchor="middle">${m}${m ? '' : ' min'}</text>`;
  points.forEach((p, i) => { g += `<path d="M${x(p.t)} ${T - 6} V${H - B}" stroke="#6e5f48" stroke-width="1" stroke-dasharray="3 3"/>`; });
  for (const side of SIDES) {
    let d = `M${L} ${y(0)}`, n = 0;
    for (const f of fell) if (f.side === side) d += ` H${x(f.t).toFixed(1)} V${y(++n).toFixed(1)}`;
    g += `<path d="${d} H${x(end)}" fill="none" stroke="${COLOUR[side]}" stroke-width="2.2"${side === 'french' ? ' stroke-dasharray="7 2"' : ''}/>`;
  }
  // numbers last, staggered where they would sit on each other
  let lastX = -99, row = 0;
  points.forEach((p, i) => {
    const px = x(p.t); row = px - lastX < 15 ? 1 - row : 0; lastX = px;
    g += `<circle cx="${px}" cy="${8 + row * 12}" r="7" fill="${COLOUR[p.side]}"/><text x="${px}" y="${11.5 + row * 12}" text-anchor="middle" style="fill:#fff">${i + 1}</text>`;
  });
  return `<svg class="aar-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Men lost by each side over the battle">${g}</svg>
    <div class="aar-key">${SIDES.map(s => `<span><i style="border-color:${COLOUR[s]};border-style:${s === 'french' ? 'dashed' : 'solid'}"></i>${SIDE_NAMES[s]} losses (${fell.filter(f => f.side === s).length})</span>`).join('')}</div>`;
}

/** what did the killing, and which units suffered most */
function losses(w: World): string {
  return `<div class="aar-cols">${SIDES.map(s => {
    const by = Object.entries(w.casualties[s]).sort((a, b) => b[1] - a[1]), all = by.reduce((a, [, n]) => a + n, 0);
    const bars = by.slice(0, 5).map(([k, n]) => `<div class="aar-bar"><span>${CAUSE_WORDS[k] ?? k}</span><span class="t"><span style="width:${Math.max(2, n / Math.max(1, by[0][1]) * 100)}%;background:${COLOUR[s]}"></span></span><span>${n}</span></div>`).join('');
    const hard = w.units.filter(u => u.side === s && !u.ai.pending && u.alive < u.startMen).sort((a, b) => (b.startMen - b.alive) / b.startMen - (a.startMen - a.alive) / a.startMen).slice(0, 3)
      .map(u => `${esc(u.short)} ${u.startMen - u.alive} of ${u.startMen}`).join(', ');
    return `<div><h4>${SIDE_NAMES[s]}: ${all} lost</h4>${bars || '<p class="small">None.</p>'}${hard ? `<p class="small">Hardest hit: ${hard}.</p>` : ''}</div>`;
  }).join('')}</div>`;
}

/** what a marching column got away (convoys and rearguards) */
function gotAway(w: World): string {
  const op = w.op;
  if (!op || !op.start) return '';
  const parts = [`baggage ${op.through} of ${op.start}`];
  if (op.wStart) parts.push(`wounded ${op.wThrough} of ${op.wStart}`);
  // the fighting men only count once the baggage is clear
  if (op.def.kind === 'rearguard' && op.clearedT >= 0) parts.push(`fighting men ${op.fightThrough} (${Math.ceil(op.fightGoal)} needed)`);
  return `<p><b>Got away:</b> ${parts.join(' · ')}.</p>`;
}

/** HTML: losses over time, turning points, what did the killing, and what to try next */
export function afterAction(w: World): string {
  const me: Side = w.playerSide, foe = otherSide(me);
  const won = w.result?.winner === me;
  const c = w.chronicle;
  const lost = (s: Side) => Object.values(w.casualties[s]).reduce((a, b) => a + b, 0);
  const share = (s: Side, causes: string[]) => { const L = lost(s); return L ? causes.reduce((a, k) => a + (w.casualties[s][k] ?? 0), 0) / L : 0; };
  const findings: string[] = [];

  // advice from the player's own losses and records
  const advice: string[] = [];
  if (share(me, ['case']) > 0.2) advice.push('Case shot did great damage: guns are deadly within about 300 m. Approach batteries through cover, from a flank, or silence them with your own guns first.');
  else if (share(me, ARTY) > 0.35) advice.push('Enemy artillery caused much of your loss. Open order (extended or skirmish) and dead ground reduce it; so does counter-battery fire.');
  if (share(me, ['melee', 'cavalry']) > 0.3) advice.push(me === 'british'
    ? 'Close combat cost you dearly. Volley fire at 300–150 m breaks a rush before it arrives; form square when horse are near.'
    : 'Close combat cost you dearly: charge only formed troops that are already shaken, or catch them from a flank.');
  const dry = c.filter(e => e.side === me && e.kind === 'dry');
  if (dry.length) advice.push(`${dry.length} of your units ran out of ammunition (${dry.slice(0, 3).map(e => esc(e.unit ?? '')).join(', ')}). Pull companies back near the HQ to refill while others hold the line.`);
  const offs = c.filter(e => e.side === me && (e.kind === 'officer' || e.kind === 'commander')).length;
  const mis = c.filter(e => e.side === me && e.kind === 'misread');
  if (mis.length) findings.push(`<b>Orders.</b> ${esc(mis.slice(0, 2).map(e => e.text).join('; '))}.`);
  if (offs >= 3) advice.push(`You lost ${offs} officers. Units without officers waver quickly.`);
  const flankBreaks = c.filter(e => e.side === me && e.kind === 'broke' && e.reasons?.includes('flanked')).length;
  if (flankBreaks) advice.push('Units broke after being taken in flank: anchor the ends of your line on rough ground, a village or a reserve.');
  if (won && !advice.length) advice.push(lost(me) < lost(foe) / 3 ? 'A clean victory: you won the firefight before closing.' : 'A hard-won victory. Look at where your losses came from above.');
  findings.push(...advice.slice(0, 3).map(a => `<b>Next time.</b> ${a}`));

  const fell = falls(w), points = turningPoints(w, fell);
  const list = points.map(p => `<li><span class="dim">${mmss(p.t)}</span> <span class="${p.side}">${esc(p.text)}</span></li>`).join('');
  const chron = c.filter(e => e.kind === 'broke' || e.kind === 'objective' || e.kind === 'commander' || e.kind === 'destroyed')
    .map(e => `<li><span class="dim">${mmss(e.t)}</span> <span class="${e.side}">${esc(e.text)}</span></li>`).join('');

  return `<div class="aar">${gotAway(w)}<h3>Losses through the battle</h3>${chart(w, fell, points)}
    ${list ? `<h3>Turning points</h3><ol class="points">${list}</ol>` : ''}
    <h3>Where the losses came from</h3>${losses(w)}
    ${findings.length ? `<h3>What to make of it</h3><ul>${findings.map(f => `<li>${f}</li>`).join('')}</ul>` : ''}
    ${chron ? `<details><summary>Every break and loss, in order</summary><ul class="chron">${chron}</ul></details>` : ''}</div>`;
}
