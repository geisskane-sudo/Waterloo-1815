// Contextual tips: each explains a rule the first time the situation arises in play, once per player.
// They can be switched off from the main menu. Seen tips are remembered in browser storage when available.
import type { World } from '../sim/world';
import type { Unit } from '../sim/unit';
import type { Input } from './input';
import { SUPPLY_RADIUS } from '../sim/supply';
import { Ground } from '../terrain/terrain';

interface Tip { id: string; text: string; touch?: string; when: (w: World, inp: Input, mine: Unit[]) => boolean; }

const near = (a: Unit, b: Unit, d: number) => Math.hypot(a.cx - b.cx, a.cz - b.cz) < d;
const foes = (w: World) => w.units.filter(u => u.side !== w.playerSide && !u.removed && u.alive > 0 && u.spotted[w.playerSide] && !u.isRouting);

const TIPS: Tip[] = [
  { id: 'deploy', text: 'Deployment: drag your units anywhere inside the shaded zone (right-click places, right-drag sets frontage). Infantry in a village can press O to occupy its walls. Right-click beyond the zone, or hold Shift, for orders to begin with. Enemies your men can see from here are shown.',
    touch: 'Deployment: tap a unit (or All), then tap inside the shaded zone to place it; hold and drag to set a line. Tap beyond the zone, or use ⇢⇢, for orders to begin with. Enemies your men can see from here are shown.',
    when: w => w.phase === 'deploy' },
  { id: 'orders', text: 'Right-click ground to move, an enemy to attack. Right-drag sets a line and frontage. Hold Shift (or press U) to chain orders; right-click a farmstead to occupy it; Ctrl+1–9 makes a control group.',
    touch: 'Tap a unit to select it, then tap the ground to move or an enemy to attack (double tap to charge). Hold and drag sets a line. ⇢⇢ chains orders. One finger pans, two zoom and turn.',
    when: (w, inp) => w.phase === 'battle' && inp.mine.length > 0 },
  { id: 'cavalry', text: 'Enemy horse close by! Infantry in the open are cut down by a charge: form square (F3). Squares are slow and suffer badly from guns, so form them only when needed.',
    when: (w, _i, mine) => w.playerSide === 'british' && foes(w).some(f => f.def.category === 'cavalry' && mine.some(m => m.def.category === 'infantry' && near(m, f, 320))) },
  { id: 'shelled', text: 'Under shellfire. Open order (F4 extended, F5 skirmish) loses far fewer men; so does dead ground behind a crest. Your own guns can silence theirs.',
    when: (w, _i, mine) => mine.some(m => w.time - m.lastShellT < 3) },
  { id: 'ammo', text: `A unit is running low on ammunition. Pull it back to within ${SUPPLY_RADIUS} m of your HQ (the gold ring) and stop it firing: it refills from the reserve.`,
    when: (_w, _i, mine) => mine.some(m => m.firearm && !m.art && m.ammo / Math.max(1, m.ammoMax) < 0.25) },
  { id: 'masked', text: 'Your own men are in the line of fire. Troops cannot shoot through friends unless firing from well above them: move one unit aside or onto higher ground.',
    when: (w, _i, mine) => mine.some(m => m.fireTarget && w.fireMask(m, m.fireTarget).v > 0.6) },
  { id: 'wavering', text: 'A unit is wavering. Its banner shows why (flanked, losses, shelled…). Pull it back out of fire, near your HQ, before it breaks: broken units spread panic to their neighbours.',
    when: (_w, _i, mine) => mine.some(m => m.state === 'wavering') },
  { id: 'cover', text: 'Your infantry is halted in or beside walls and houses. Press O (Occupy) to spread the men into the best cover within 45 m.',
    when: (w, _i, mine) => mine.some(m => m.def.category === 'infantry' && !m.occupy && m.order.type === 'idle' && w.terrain.coverAt(m.cx, m.cz) >= 0.45) },
  { id: 'hidden', text: 'Irregulars in cover are hard to see until they fire, and their first shots from concealment hit hard. Cavalry and skirmishers see further: scout ahead of your main body.',
    when: w => w.playerSide === 'british' && w.time > 30 && w.chronicle.length === 0 && foes(w).length < w.units.filter(u => u.side !== w.playerSide).length * 0.6 },
  { id: 'ghazi', text: '',
    when: (w, _i, mine) => w.playerSide === 'british' && foes(w).some(f => f.def.fervour && mine.some(m => near(m, f, 500))) },
  { id: 'french', text: 'Clear the orchard first, wear the garrison down with fire, then go in at several places at once: the barn doorway on the west side is open, and infantry moved up against a closed gate will break it in. Sappers are fastest.',
    when: w => w.playerSide === 'french' && w.phase === 'battle' && w.time > 5 },
  { id: 'fields', text: 'Your men are in the fields. Standing grain hides kneeling men but stops no bullets (banner ⁂); walls, banks and ditches give real cover (banner ▣); ploughland slows everyone, guns and horses most. The line from your units to the cursor shows what they can see.',
    when: (w, _i, mine) => w.phase === 'battle' && mine.some(m => { const g = w.terrain.groundAt(m.cx, m.cz); return g === Ground.Crop || g === Ground.Ploughed || g === Ground.Flooded; }) },
  { id: 'qala', text: 'A qala: a walled farmstead with high mud walls and corner towers. One company can hold it (O to occupy). Guns are the quickest way to break into one.',
    when: (w, _i, mine) => w.phase === 'battle' && mine.some(m => w.terrain.qalas.some(q => Math.hypot(q.x - m.cx, q.z - m.cz) < 90)) },
  { id: 'objective', text: 'Objectives need a formed body of at least 15 men inside the circle to change hands, and enemies at the edge contest them.',
    when: w => w.objectives.list.some(o => o.contested) },
];

export class Tips {
  private seen = new Set<string>();
  private box: HTMLElement;
  private t = 0;
  private showing: string | null = null;
  enabled = true;

  constructor() {
    try {
      this.enabled = localStorage.getItem('waterloo.tips') !== 'off';
      for (const id of JSON.parse(localStorage.getItem('waterloo.tipsSeen') ?? '[]')) this.seen.add(id);
    } catch { /* storage unavailable: tips show once per page */ }
    this.box = document.getElementById('tipbox')!;
    this.box.addEventListener('click', e => { if ((e.target as HTMLElement).dataset.close !== undefined) this.hide(); });
  }

  private hide() { this.box.classList.add('hidden'); this.showing = null; }

  update(w: World, inp: Input, dt: number) {
    if (!this.enabled || w.result) { if (this.showing) this.hide(); return; }
    // a tip waits while the objective card is up, rather than sit under it
    const aim = !document.getElementById('aim')?.classList.contains('hidden');
    this.box.style.visibility = aim ? 'hidden' : '';
    if (aim) return;
    this.t += dt;
    if (this.showing) { if (this.t > 16 || (this.showing === 'deploy' && w.phase !== 'deploy')) this.hide(); return; }
    if (this.t < 0.5) return;
    this.t = 0;
    const mine = w.units.filter(u => u.side === w.playerSide && !u.removed && u.alive > 0);
    for (const tip of TIPS) {
      if (this.seen.has(tip.id)) continue;
      if (!tip.when(w, inp, mine)) continue;
      this.seen.add(tip.id);
      try { localStorage.setItem('waterloo.tipsSeen', JSON.stringify([...this.seen])); } catch { /* ignore */ }
      this.box.innerHTML = `<b>Tip</b> ${(inp.touchMode && tip.touch) || tip.text}<span class="tx" data-close title="Close">×</span>`;
      this.box.classList.remove('hidden');
      this.showing = tip.id; this.t = 0;
      return;
    }
  }
}

export function setTipsEnabled(on: boolean) { try { localStorage.setItem('waterloo.tips', on ? 'on' : 'off'); if (on) localStorage.removeItem('waterloo.tipsSeen'); } catch { /* ignore */ } }
export function tipsEnabled(): boolean { try { return localStorage.getItem('waterloo.tips') !== 'off'; } catch { return true; } }
