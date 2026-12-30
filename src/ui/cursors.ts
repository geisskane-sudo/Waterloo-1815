// The game's own pointers (owner, 2026-12-22): brass and ink, one for each thing a click would do.
const ink = '#1c140c', brass = '#d9b25a', red = '#c8402e';
const svg = (body: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'>${body}</svg>`)}")`;
const SHAPES = {
  arrow: [svg(`<path d='M3 2 L3 24 L9 18.5 L13 27 L17 25.2 L13 16.8 L21 16.5 Z' fill='${brass}' stroke='${ink}' stroke-width='1.6' stroke-linejoin='round'/>`), 3, 2, 'default'],
  select: [svg(`<path d='M3 2 L3 24 L9 18.5 L13 27 L17 25.2 L13 16.8 L21 16.5 Z' fill='${brass}' stroke='${ink}' stroke-width='1.6' stroke-linejoin='round'/><circle cx='24' cy='24' r='5' fill='none' stroke='#b8ffb8' stroke-width='2'/>`), 3, 2, 'pointer'],
  move: [svg(`<ellipse cx='16' cy='25' rx='10' ry='4' fill='none' stroke='${ink}' stroke-width='3'/><ellipse cx='16' cy='25' rx='10' ry='4' fill='none' stroke='${brass}' stroke-width='1.6'/><path d='M16 22 L10 13 L14 13 L14 3 L18 3 L18 13 L22 13 Z' fill='${brass}' stroke='${ink}' stroke-width='1.4' stroke-linejoin='round'/>`), 16, 25, 'pointer'],
  attack: [svg(`<circle cx='16' cy='16' r='9' fill='none' stroke='${ink}' stroke-width='4'/><circle cx='16' cy='16' r='9' fill='none' stroke='${red}' stroke-width='2'/><path d='M16 1v9M16 22v9M1 16h9M22 16h9' stroke='${ink}' stroke-width='4'/><path d='M16 2v8M16 22v8M2 16h8M22 16h8' stroke='${red}' stroke-width='2'/>`), 16, 16, 'crosshair'],
  charge: [svg(`<g stroke-linecap='round'><path d='M5 27 L25 5' stroke='${ink}' stroke-width='5'/><path d='M27 27 L7 5' stroke='${ink}' stroke-width='5'/><path d='M5 27 L25 5' stroke='#e8e4dc' stroke-width='2.4'/><path d='M27 27 L7 5' stroke='#e8e4dc' stroke-width='2.4'/><path d='M3 22 L10 29 M29 22 L22 29' stroke='${brass}' stroke-width='3'/></g>`), 16, 16, 'crosshair'],
  bombard: [svg(`<circle cx='16' cy='16' r='10' fill='none' stroke='${ink}' stroke-width='4'/><circle cx='16' cy='16' r='10' fill='none' stroke='${brass}' stroke-width='2'/><circle cx='16' cy='16' r='3' fill='${brass}' stroke='${ink}'/><path d='M16 2v6M16 24v6M2 16h6M24 16h6' stroke='${brass}' stroke-width='2'/>`), 16, 16, 'crosshair'],
  flare: [svg(`<path d='M16 2 L19 12 L30 12 L21 18.5 L24.5 29 L16 22.5 L7.5 29 L11 18.5 L2 12 L13 12 Z' fill='#fff3c0' stroke='${ink}' stroke-width='1.5' stroke-linejoin='round'/>`), 16, 16, 'crosshair'],
  occupy: [svg(`<path d='M4 28 V13 L16 4 L28 13 V28 Z' fill='${brass}' stroke='${ink}' stroke-width='1.8' stroke-linejoin='round'/><path d='M13 28 V20 H19 V28 Z' fill='${ink}'/><path d='M8 16h3M21 16h3' stroke='${ink}' stroke-width='2.4'/>`), 16, 28, 'pointer'],
  nogo: [svg(`<circle cx='16' cy='16' r='10' fill='none' stroke='${ink}' stroke-width='5'/><circle cx='16' cy='16' r='10' fill='none' stroke='${red}' stroke-width='2.6'/><path d='M9 23 L23 9' stroke='${ink}' stroke-width='5'/><path d='M9 23 L23 9' stroke='${red}' stroke-width='2.6'/>`), 16, 16, 'not-allowed'],
} as const;
export type CursorKind = keyof typeof SHAPES;
export function cursorCss(k: CursorKind): string { const [u, x, y, fb] = SHAPES[k]; return `${u} ${x} ${y}, ${fb}`; }

/** the brass arrow over the whole page, and the select / attack pointers on banners */
export function installCursors() {
  const st = document.createElement('style');
  st.textContent = `body, #ui, .overlay { cursor: ${cursorCss('arrow')}; }
.banner.own { cursor: ${cursorCss('select')}; } .banner.enemy { cursor: ${cursorCss('attack')}; }
button, select, .card, .camp-map .stop.next { cursor: ${cursorCss('select')}; }`;
  document.head.appendChild(st);
}
