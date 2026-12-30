// Display settings (owner, 2026-12-22): what the battle screen shows, switched from the ◫ button by the map;
// remembered in browser storage (khyber.display). Most are body classes read by styles.css.
export interface DisplaySettings {
  banners: 'full' | 'icons' | 'off';
  names: 'hover' | 'always';
  fireLines: boolean;
  ranges: boolean;
  sight: boolean;
  messages: boolean;
  top: boolean;
  cards: boolean;
}
const DEFAULTS: DisplaySettings = { banners: 'full', names: 'hover', fireLines: true, ranges: true, sight: true, messages: true, top: true, cards: true };

export const display: DisplaySettings = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('waterloo.display') || '{}') }; } catch { return { ...DEFAULTS }; }
})();

export function saveDisplay() {
  try { localStorage.setItem('waterloo.display', JSON.stringify(display)); } catch { /* storage unavailable */ }
  applyDisplay();
}

export function applyDisplay() {
  const b = document.body.classList;
  b.toggle('ban-off', display.banners === 'off');
  b.toggle('ban-icons', display.banners === 'icons');
  b.toggle('names-always', display.names === 'always');
  b.toggle('no-msgs', !display.messages);
  b.toggle('no-top', !display.top);
  b.toggle('no-cards', !display.cards);
}
