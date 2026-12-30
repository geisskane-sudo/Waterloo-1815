// Unit-type icons, redrawn from the owner's set (2026-11-18): infantry a box with a small peak, cavalry a box
// cut by a diagonal, artillery a box with a dot, headquarters a flag. Single-colour SVG drawn in
// `currentColor`, so they take the colour of the banner, card or panel they sit on.
import type { UnitTypeDef } from '../data/units';

const svg = (body: string, vb = '0 0 24 16') =>
  `<svg class="uicon" viewBox="${vb}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;

const ICONS = {
  infantry: svg('<path d="M10 4.2 L12 1.2 L14 4.2 Z" fill="currentColor" stroke="none"/><rect x="2" y="4.5" width="20" height="10" fill="currentColor" stroke="none"/>'),
  cavalry: svg('<rect x="2.2" y="3.2" width="19.6" height="10.6"/><path d="M2.2 3.2 H21.8 L2.2 13.8 Z" fill="currentColor" stroke="none"/>'),
  // artillery: a box with a dot (the owner's symbol; the earlier gun-on-wheels drawing read badly)
  artillery: svg('<rect x="2.2" y="2.4" width="19.6" height="11.2"/><circle cx="12" cy="8" r="2.6" fill="currentColor" stroke="none"/>'),
  hq: svg('<path d="M6 15 V1.2" stroke-width="1.8"/><path d="M6.6 1.6 C10 0.4 13 3 17 2 C18.8 1.6 20.4 1 21.8 1.4 L21.8 8.6 C19.6 8 18 9.2 15.8 9.4 C12.4 9.8 10 7.6 6.6 8.8 Z" fill="currentColor" stroke="none"/><path d="M3.6 15 H8.4" stroke-width="1.6"/>'),
};

export function unitIcon(def: UnitTypeDef): string {
  return def.category === 'cavalry' ? ICONS.cavalry : def.category === 'artillery' ? ICONS.artillery : def.category === 'hq' ? ICONS.hq : ICONS.infantry;
}
