// The field guide: every kind of unit, what it carries and how to use it, from the game data.
import { UNIT_TYPES } from '../data/units';
import { FIREARMS, ARTILLERY } from '../data/weapons';
import { SIDE_NAMES } from '../scenario/types';

export function fieldGuide(el: HTMLElement) {
  el.innerHTML = (['british', 'french'] as const).map(s => `<h2>${SIDE_NAMES[s]}</h2>` + Object.values(UNIT_TYPES).filter(d => d.side === s && !d.baggage).map(d => {
    const arm = FIREARMS[d.firearm ?? ''] ?? ARTILLERY[d.artillery ?? ''];
    return `<h4>${d.name}</h4><p>${d.description}${arm ? ` <i>${arm.name}: effective to about ${arm.effectiveRangeM} m.</i>` : ''}</p>`;
  }).join('')).join('');
}

/** the guide opened over a battle */
export function openFieldGuide(..._at: unknown[]) {
  const g = document.getElementById('guide')!, body = g.querySelector('.m-body') as HTMLElement;
  if (!body.firstChild) fieldGuide(body);
  g.classList.remove('hidden'); (g.querySelector('.m-back') as HTMLElement).onclick = () => g.classList.add('hidden');
}
