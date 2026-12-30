// Time of day and weather (campaign stage 2, part 5, 2026-12-14). A battle is fought by day, at dawn (the light
// grows over the first eight minutes), at dusk or at night, in clear weather, rain or snow.
//  sight   – spotting range: dusk ×0.59, night ×0.25, dawn 0.4 → 1; rain ×0.6, snow ×0.5. A unit that has just
//            fired shows by its flashes out to 1,200 m in the dark. Irregulars lying still are harder still to see.
//  fire    – aimed fire beyond ~150 m falls away in the dark (night ×0.35 at 220 m and beyond); guns spread wider.
//  misfire – wet powder: rain loses a quarter of matchlock and jezail shots, an eighth of other muzzle-loaders',
//            3% of cartridge rifles'; snow half that.
//  going   – rain makes fields and ploughland heavy; snow slows everyone; both tire men faster.
//  star shell – British guns carry a few light balls at dusk and night: a spot 150 m across lit for 40 s, where
//            the dark counts for nothing.
// All of it is 1 on a clear day, so day battles are unchanged.
import type { World } from './world';
import { Ground } from '../terrain/terrain';
import { smoothstep } from '../core/math';

export type Light = 'day' | 'dawn' | 'dusk' | 'night';
export type Weather = 'clear' | 'rain' | 'snow';
export interface Conditions { light: Light; weather: Weather;
  /** a hot (1) or fiercely hot (2) clear day: thirst (sim/rear.ts) */
  heat?: 0 | 1 | 2 }
export const DAY: Conditions = { light: 'day', weather: 'clear' };
export const LIGHT_NAMES: Record<Light, string> = { day: 'Day', dawn: 'Dawn', dusk: 'Dusk', night: 'Night' };
export const WEATHER_NAMES: Record<Weather, string> = { clear: 'Clear', rain: 'Rain', snow: 'Snow' };

/** a light ball fired by the guns */
export interface Flare { x: number; z: number; t0: number; until: number; r: number }
export const FLARE_LIFE = 40, FLARE_R = 150, STAR_SHELLS = 3;

/** how dark it is: 0 broad day … 1 night */
export function darkness(w: World): number {
  switch (w.cond.light) {
    case 'night': return 1;
    case 'dusk': return 0.55;
    case 'dawn': return w.phase === 'battle' ? 0.8 * (1 - smoothstep(0, 480, w.time)) : 0.8;
    default: return 0;
  }
}
export const weatherSight = (w: World) => (w.cond.weather === 'rain' ? 0.6 : w.cond.weather === 'snow' ? 0.5 : 1);

/** a burning light ball over this spot */
export function litAt(w: World, x: number, z: number) {
  for (const f of w.flares) if (w.time >= f.t0 && w.time < f.until && Math.hypot(x - f.x, z - f.z) < f.r) return true;
  return false;
}

/** spotting range multiplier for a target at (x, z) */
export function sightAt(w: World, x: number, z: number): number {
  const d = darkness(w);
  const light = d > 0 && litAt(w, x, z) ? 1 : 1 - 0.75 * d;
  return light * weatherSight(w);
}

/** aimed fire at this range on a target at (x, z): falls away beyond ~100–220 m in the dark */
export function aimAt(w: World, range: number, x: number, z: number): number {
  const d = darkness(w);
  let f = 1;
  if (d > 0 && !litAt(w, x, z)) f = 1 - d * 0.65 * smoothstep(90, 220, range);
  if (w.cond.weather !== 'clear') f *= 1 - 0.1 * smoothstep(200, 400, range);
  return f;
}

/** spread of the guns' fall of shot */
export function gunSpread(w: World, range: number, x: number, z: number): number {
  const d = darkness(w);
  let f = 1;
  if (d > 0 && !litAt(w, x, z)) f = 1 + d * 1.5 * smoothstep(150, 600, range);
  if (w.cond.weather !== 'clear' || w.cond.heat === 2) f *= 1.15; // (rain and snow, or haze and mirage)
  return f;
}

/** share of shots lost to damp powder and wet locks */
export function misfire(w: World, firearm: string | undefined, loading: 'breech' | 'muzzle' | undefined): number {
  if (w.cond.weather === 'clear' || !firearm) return 0;
  const k = w.cond.weather === 'snow' ? 0.5 : 1;
  const base = firearm === 'matchlock' ? 0.3 : firearm === 'jezail' || firearm === 'tribal_mixed' ? 0.25 : loading === 'muzzle' ? 0.12 : 0.03;
  return base * k;
}

/** going by ground type in this weather (multiplies `Terrain.speedFactor`) */
export function goingTable(c: Conditions): number[] | null {
  if (c.weather === 'clear') return null;
  const t: number[] = [];
  for (let g = 0; g <= 30; g++) t[g] = c.weather === 'snow' ? 0.82 : 0.95;
  if (c.weather === 'rain') {
    t[Ground.Ploughed] = 0.75; t[Ground.Field] = 0.85; t[Ground.Green] = 0.85; t[Ground.Crop] = 0.88; t[Ground.Vineyard] = 0.85;
    t[Ground.Dirt] = 0.92; t[Ground.Nullah] = 0.9; t[Ground.Bank] = 0.85; t[Ground.Ditch] = 0.8;
  } else {
    t[Ground.Track] = 0.88; t[Ground.Scree] = 0.75; t[Ground.Forest] = 0.75;
  }
  return t;
}

/** fatigue gained, multiplier */
export const coldFatigue = (w: World) => (w.cond.weather === 'snow' ? 1.25 : w.cond.weather === 'rain' ? 1.1 : 1);

/** a line for the briefing and the top strip */
export function conditionsLine(c: Conditions): string {
  if (c.light === 'day' && c.weather === 'clear' && !c.heat) return '';
  const l = { day: 'By day', dawn: 'At first light', dusk: 'At dusk', night: 'At night' }[c.light];
  const wx = { clear: c.heat && c.light === 'day' ? (c.heat > 1 ? ', in fierce heat' : ', in the heat') : '', rain: ', in rain', snow: ', in falling snow' }[c.weather];
  const what = [
    c.light === 'night' ? 'Nobody sees far: a body shows by its flashes when it fires, and aimed fire is wasted beyond close range.' : c.light === 'dusk' ? 'The light is going: sight is short and long-range fire poor.' : c.light === 'dawn' ? 'It is still half dark; the light grows over the first minutes.' : '',
    c.weather === 'rain' ? 'Wet powder: jezails and matchlocks misfire often, rifles seldom; the fields are heavy.' : c.weather === 'snow' ? 'Snow: sight is short, the going slow and the cold tiring.' : '',
    c.heat && c.weather === 'clear' ? 'Water bottles soon run dry: thirsty men tire fast and lose heart. Keep them near water, a village or the headquarters, or let the water carriers reach them.' : '',
  ].filter(Boolean).join(' ');
  return `${l}${wx}. ${what}`;
}

/** British guns not under the player's hand light up a body of the enemy that is firing close in the dark,
 *  at most one burning at a time and one every 90 s */
export function aiFlares(w: World) {
  if (w.phase !== 'battle' || w.playerSide === 'british' || darkness(w) < 0.3) return;
  if (w.flares.some(f => w.time < f.until) || w.time - (w.lastAiFlare ?? -999) < 90) return;
  const guns = w.units.filter(u => u.side === 'british' && u.art && !u.removed && u.alive > 0 && (u.starShells ?? 0) > 0 && u.deployState === 'deployed');
  if (!guns.length) return;
  const mine = w.units.filter(u => u.side === 'british' && !u.removed && u.alive > 0);
  for (const e of w.units) {
    if (e.side !== 'french' || e.removed || e.alive < 15 || !(w.time >= e.firedT && w.time - e.firedT < 6)) continue;
    if (!mine.some(m => Math.hypot(m.cx - e.cx, m.cz - e.cz) < 700)) continue;
    const g = guns.sort((a, b) => Math.hypot(a.cx - e.cx, a.cz - e.cz) - Math.hypot(b.cx - e.cx, b.cz - e.cz))[0];
    if (Math.hypot(g.cx - e.cx, g.cz - e.cz) > 1600) continue;
    if (w.fireFlare(g, e.cx, e.cz)) { w.lastAiFlare = w.time; return; }
  }
}
