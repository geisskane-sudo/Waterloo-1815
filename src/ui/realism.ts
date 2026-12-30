// The two realism settings (owner, 2026-12-25), changed in Settings, when a skirmish is set up or in a battle's briefing and remembered in
// browser storage. On unless switched off. Read when a battle starts (main.ts).
export interface RealismSettings { couriers: boolean; sight: boolean }
const KEY = 'waterloo.realism';
export function realism(): RealismSettings {
  try { return { couriers: true, sight: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { couriers: true, sight: true }; }
}
const COMMAND = [
  { on: true, name: 'By messenger', text: 'Orders go out from your headquarters. They take time and can go astray, and officers act for themselves meanwhile.' },
  { on: false, name: 'Direct', text: 'Units obey at once, wherever they are, and do only what you tell them.' },
];
export const commandName = () => COMMAND.find(c => c.on === realism().couriers)!.name;
/** every tick box with data-real shows the setting and changes it */
export function bindRealism(changed: () => void = () => {}) {
  const boxes = document.querySelectorAll<HTMLInputElement>('[data-real]');
  const picks = document.querySelectorAll<HTMLElement>('[data-command]');
  const save = (s: Partial<RealismSettings>) => { try { localStorage.setItem(KEY, JSON.stringify({ ...realism(), ...s })); } catch { /* storage unavailable */ } fill(); changed(); };
  const fill = () => { const r = realism();
    picks.forEach(p => { p.innerHTML = COMMAND.map(c => `<button type="button" class="${c.on === r.couriers ? 'on' : ''}" aria-pressed="${c.on === r.couriers}" data-couriers="${c.on ? 1 : 0}"><b>${c.name}</b><span>${c.text}</span></button>`).join(''); });
    boxes.forEach(b => { b.checked = r[b.dataset.real as keyof RealismSettings]; }); };
  boxes.forEach(b => b.addEventListener('change', () => save({ [b.dataset.real!]: b.checked })));
  picks.forEach(p => p.addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-couriers]'); if (b) save({ couriers: b.dataset.couriers === '1' }); }));
  fill();
}
