// The battle interface's icons (2026-12-22 redesign): one registry, a shared 24×24 grid, monochrome line work in
// currentColor (stroke 1.8, round joins, 2 px clear margin), so each takes the brass / ivory / charcoal of the
// button or badge it sits on. Troops are drawn as small blocks after staff-map notation (irregulars as dots).
// Unit-type symbols stay in unitIcons.ts (the owner's own set).

const svg = (body: string, cls = 'ic') =>
  `<svg class="${cls}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
/** a man in a formed body: a small filled block */
const blk = (pts: [number, number][], s = 2.6) => pts.map(([x, y]) => `<rect x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" fill="currentColor" stroke="none"/>`).join('');
/** a man in a loose crowd: a dot */
const dot = (pts: [number, number][], r = 1.4) => pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`).join('');
/** the firing line's own edge, for the fire-mode set */
const firer = '<path d="M4 5v14"/>';

export const ICONS: Record<string, string> = {
  // ---- formations: two closed ranks / a column of fours / a hollow square / one open rank / a staggered screen / a crowd
  line: svg(blk([[4, 10], [8, 10], [12, 10], [16, 10], [20, 10], [4, 14.5], [8, 14.5], [12, 14.5], [16, 14.5], [20, 14.5]])),
  column: svg(blk([[10, 4], [14, 4], [10, 8.5], [14, 8.5], [10, 13], [14, 13], [10, 17.5], [14, 17.5], [10, 22], [14, 22]].map(([x, y]) => [x, y - 1] as [number, number]))),
  square: svg('<rect x="5" y="5" width="14" height="14" stroke-width="2.8" stroke-dasharray="2.6 1.7"/>'),
  extended: svg(blk([[3, 12], [7.5, 12], [12, 12], [16.5, 12], [21, 12]], 2.2) + '<path d="M3 16.5h18" stroke-width="1" stroke-dasharray="1 2.5"/>'),
  skirmish: svg(blk([[3.5, 9], [9, 15], [14.5, 9], [20, 15]], 2.2) + '<path d="M3.5 9L9 15l5.5-6 5.5 6" stroke-width="1" stroke-dasharray="1 2"/>'),
  mass: svg(dot([[9, 6], [14, 5.5], [6, 10], [11, 10], [16, 9.5], [19, 13], [8, 14.5], [13, 14], [17, 17.5], [11, 18.5], [6, 18]])),
  // ---- fire: all together / each in turn / as fast as he can / none (each from the firer's edge)
  volley: svg(firer + '<path d="M8 7h12M8 12h12M8 17h12"/>'),
  independent: svg(firer + '<path d="M8 7h7M11 12h9M8 17h10"/>'),
  atWill: svg(firer + '<path d="M8 7h3M14 7h3M10 12h3M16 12h3M8 17h3M14 17h3"/>'),
  hold: svg(firer + '<path d="M9 8l9 8M18 8l-9 8"/>'),
  // ---- movement
  run: svg('<path d="M5 6l6 6-6 6M12 6l6 6-6 6"/>'),
  // purposes (sim/purpose.ts)
  task: svg('<path d="M6 21V4M6 5h11l-3 3.5 3 3.5H6"/>'),
  task_take: svg('<path d="M3 20l6-9 3 4 3-5 6 10z"/><path d="M12 9V3h5l-1.5 1.7L17 6.5h-5"/>'),
  task_hold: svg('<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/>'),
  task_support: svg('<rect x="3" y="6" width="8" height="5"/><rect x="13" y="13" width="8" height="5"/><path d="M7 14v3h3M17 10V7h-3"/>'),
  task_harass: svg('<circle cx="17" cy="7" r="3.5"/><path d="M3 20l3-3M7 16l2-2M10.5 12.5l2-2"/><path d="M3 13v7h7"/>'),
  withdraw: svg('<path d="M5 5h14"/>' + '<path d="M12 9v11M8 16l4 4 4-4"/>'),
  charge: svg('<path d="M5 19L18.5 5.5c.8-.8 1.5-1 1.5-1s-.2.7-1 1.5L5.5 19.5"/><path d="M6.5 14.5l3 3M4 21l2.2-2.2"/>'),
  halt: svg('<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none"/>'),
  holdground: svg('<path d="M12 4v13M8 8h8M4 17h16M6.5 17l-2 3.5M10.5 17l-2 3.5M14.5 17l-2 3.5M18.5 17l-2 3.5"/>'),
  // ---- guns: unlimber and bring into action / hook on to the limber / fire on a spot / star shell / choice of shell
  deploy: svg('<circle cx="9" cy="15.5" r="4"/><path d="M10 13.5L20.5 7.5" stroke-width="2.6"/><path d="M7 18.5L3 21"/>'),
  limber: svg('<circle cx="6.5" cy="15.5" r="3.5"/><circle cx="17.5" cy="15.5" r="3.5"/><path d="M6.5 12V9h11v3M10 15.5h4"/><path d="M3 9h3" stroke-width="2.4"/>'),
  bombard: svg('<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><rect x="10" y="10" width="4" height="4" fill="currentColor" stroke="none"/>'),
  flare: svg('<circle cx="12" cy="7" r="2.4" fill="currentColor" stroke="none"/><path d="M12 2v1.2M7 7H5.8M18.2 7H17M8.4 3.4l.9.9M15.6 3.4l-.9.9M8.4 10.6l.9-.9M15.6 10.6l-.9-.9"/><path d="M12 11.5v9.5" stroke-dasharray="1.6 2"/>'),
  shell: svg('<path d="M12 3c2.6 2.6 3.6 5.2 3.6 8.2V19H8.4v-7.8C8.4 8.2 9.4 5.6 12 3z"/><path d="M8.4 15.5h7.2M7 21h10"/>'),
  // ---- infantry
  occupy: svg('<path d="M3 20h18M5 20V10l7-5 7 5v10"/><path d="M10 20v-5h4v5"/><path d="M7.5 12.5h2M14.5 12.5h2"/>'),
  // ---- interface
  scout: svg('<path d="M2.5 12c3-5 6-7 9.5-7s6.5 2 9.5 7c-3 5-6 7-9.5 7s-6.5-2-9.5-7z"/><circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/>'),
  detail: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v6"/><circle cx="12" cy="7.6" r="1.1" fill="currentColor" stroke="none"/>'),
  focus: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>'),
  begin: svg('<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>'),
  more: svg(dot([[5.5, 12], [12, 12], [18.5, 12]], 1.8)),
  // ---- utility strip and touch bar
  help: svg('<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.8v.5"/><circle cx="12" cy="17" r="1.1" fill="currentColor" stroke="none"/>'),
  lines: svg('<circle cx="5" cy="18" r="2" fill="currentColor" stroke="none"/><circle cx="19" cy="6" r="2" fill="currentColor" stroke="none"/><path d="M7.5 16l9-8" stroke-dasharray="2 2.2"/>'),
  sound: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.6 7.6 0 0 1 0 11"/>'),
  muted: svg('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>'),
  glass: svg('<circle cx="7" cy="15" r="4"/><circle cx="17" cy="15" r="4"/><path d="M11 15h2M5 11l2-6h3l1 6M19 11l-2-6h-3l-1 6"/>'),
  map: svg('<path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>'),
  display: svg('<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="7" cy="17" r="2" fill="currentColor"/>'),
  full: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  unfull: svg('<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>'),
  quit: svg('<path d="M14 4H5v16h9"/><path d="M10 12h10M16.5 8.5L20 12l-3.5 3.5"/>'),
  clear: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  all: svg('<rect x="3" y="6" width="18" height="12" rx="1.5" stroke-dasharray="2.4 2"/>' + blk([[8, 12], [12, 12], [16, 12]])),
  queue: svg('<path d="M4 7h8M4 12h8M4 17h8"/><path d="M15 9l3 3-3 3M19 9l3 3-3 3" transform="translate(-2 0)"/>'),
  view: svg('<path d="M2.5 19l6-10 4 6 3-4 6 8z"/>'),
  // ---- light and weather (top strip)
  day: svg('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>'),
  dawn: svg('<path d="M3 17h18M7 17a5 5 0 0 1 10 0"/><path d="M12 7v2.5M5.5 10.5l1.6 1.6M18.5 10.5l-1.6 1.6"/><path d="M9.5 21l2.5-2 2.5 2"/>'),
  dusk: svg('<path d="M3 17h18M7 17a5 5 0 0 1 10 0"/><path d="M12 7v2.5M5.5 10.5l1.6 1.6M18.5 10.5l-1.6 1.6"/><path d="M9.5 19l2.5 2 2.5-2"/>'),
  night: svg('<path d="M15.5 4.5a8 8 0 1 0 4 11.5 6.5 6.5 0 0 1-4-11.5z"/>'),
  rain: svg('<path d="M7 13a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5 3.3 3.3 0 0 1 0 6.5z"/><path d="M8 16l-1 3M12 16l-1 3M16 16l-1 3"/>'),
  snow: svg('<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M10 4.5l2 2 2-2M10 19.5l2-2 2 2"/>'),
};

// ---- morale reasons and ground marks: small status icons ----
const sIcon = (body: string) => svg(body, 'ic sic');
const ST = {
  flanked: sIcon('<path d="M4 9h11"/><path d="M20 19c0-5-2-8-6.5-8" /><path d="M16 8.5l-2.5 2.5 2.5 2.5"/>'),
  cavalry: sIcon('<rect x="3" y="6" width="18" height="12"/><path d="M3 18L21 6"/>'),
  shelled: sIcon('<circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>'),
  officer: sIcon('<path d="M12 4l2.3 5 5.2.5-4 3.5 1.2 5.2L12 15.5 7.3 18.2 8.5 13l-4-3.5 5.2-.5z"/><path d="M4 20L20 4"/>'),
  ammoLow: sIcon('<rect x="4" y="6" width="4" height="13" rx="2"/><rect x="10" y="6" width="4" height="13" rx="2"/><rect x="16" y="6" width="4" height="13" rx="2" fill="currentColor"/>'),
  ammoOut: sIcon('<rect x="4" y="6" width="4" height="13" rx="2"/><rect x="10" y="6" width="4" height="13" rx="2"/><rect x="16" y="6" width="4" height="13" rx="2"/><path d="M3 21L21 3"/>'),
  losses: sIcon('<path d="M4 20h16"/><path d="M6 20V6M11 20v-9M16 20v-5" stroke-width="3"/>'),
  routers: sIcon('<path d="M12 3v6l-3 3 4 3-1 3"/><path d="M8.5 17l3.5 4 3.5-4"/>'),
  suppressed: sIcon('<path d="M3 18h18"/><path d="M3 9c2-2 4 2 6 0s4 2 6 0 4 2 6 0M3 13.5c2-2 4 2 6 0s4 2 6 0 4 2 6 0"/>'),
  thirst: sIcon('<path d="M12 3c3.5 5 6 8 6 11.5a6 6 0 0 1-12 0C6 11 8.5 8 12 3z"/><path d="M9 15a3 3 0 0 0 3 3"/>'),
  exhausted: sIcon('<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/>'),
  melee: sIcon('<path d="M5 5l14 14M19 5L5 19"/><path d="M3.5 8.5l5-5M15.5 20.5l5-5M20.5 8.5l-5-5M8.5 20.5l-5-5"/>'),
  cover: sIcon('<path d="M3 20h18v-7h-3v-3h-3.5v3h-5v-3H6v3H3z"/>'),
  ranging: sIcon('<circle cx="12" cy="12" r="8" stroke-dasharray="3 3.2"/>'),
  ranged: sIcon('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/>'),
  crop: sIcon('<path d="M7 21V9M12 21V5M17 21V9"/><path d="M7 11l-2.5-2M7 14l2.5-2M12 8l-2.5-2M12 11l2.5-2M17 11l2.5-2M17 14l-2.5-2"/>'),
};

/**
 * Morale reasons (sim/morale.ts) as status badges. `sev` 1 strain, 2 serious, 3 critical: banners and cards show
 * the one or two most severe (ties keep the sim's order), the detail panel all of them. Severity is drawn by the
 * badge's frame (none / outline / solid), not by colour alone.
 */
export const REASONS: Record<string, { icon: string; title: string; sev: 1 | 2 | 3 }> = {
  routers: { icon: ST.routers, title: 'Friends routing nearby', sev: 3 },
  noammo: { icon: ST.ammoOut, title: 'Out of ammunition', sev: 3 },
  noofficers: { icon: ST.officer, title: 'No officers left', sev: 3 },
  melee: { icon: ST.melee, title: 'In close combat', sev: 2 },
  flanked: { icon: ST.flanked, title: 'Flanked: enemy to the side or rear', sev: 2 },
  cavalry: { icon: ST.cavalry, title: 'Enemy cavalry close by and no square', sev: 2 },
  shelled: { icon: ST.shelled, title: 'Under artillery fire', sev: 2 },
  officer: { icon: ST.officer, title: 'An officer has just fallen', sev: 2 },
  losses: { icon: ST.losses, title: 'Heavy losses', sev: 2 },
  lowammo: { icon: ST.ammoLow, title: 'Ammunition running low', sev: 1 },
  suppressed: { icon: ST.suppressed, title: 'Pinned by fire', sev: 1 },
  exhausted: { icon: ST.exhausted, title: 'Exhausted', sev: 1 },
  thirst: { icon: ST.thirst, title: 'Parched with thirst', sev: 1 },
  strained: { icon: ST.exhausted, title: 'Nerves worn', sev: 1 },
};
export const GROUND = { cover: ST.cover, crop: ST.crop, ranging: ST.ranging, ranged: ST.ranged };

/** the reasons, most severe first */
export function rankReasons(keys: string[]) {
  return keys.map((k, i) => ({ k, i, r: REASONS[k] })).filter(x => x.r).sort((a, b) => b.r.sev - a.r.sev || a.i - b.i).map(x => x.r);
}
/** one reason as a badge: frame by severity */
export function reasonBadge(r: { icon: string; title: string; sev: number }) {
  return `<span class="rb s${r.sev}" title="${r.title}" aria-label="${r.title}">${r.icon}</span>`;
}
