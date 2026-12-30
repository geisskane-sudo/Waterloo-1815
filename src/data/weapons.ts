// Weapon data. Every figure is tagged with an evidence level:
//   documented     – stated in period sources / standard references (see docs/HISTORICAL_NOTES.md)
//   interpretation – a reasoned estimate from documented facts
//   abstraction    – a gameplay calibration with no claim to historical precision
// Hit-probability parameters are always abstractions calibrated so that casualty rates
// fall in a plausible band (battlefield hit rates of the period were very low).

export type Evidence = 'documented' | 'interpretation' | 'abstraction';
export interface Note { text: string; evidence: Evidence; }

export type FireMode = 'volley' | 'independent' | 'atWill' | 'hold';

export interface FirearmDef {
  id: string;
  name: string;
  short: string;
  loading: 'breech' | 'muzzle';
  calibre: string;
  /** longest range at which fire is permitted (volleys only beyond effective range) */
  maxRangeM: number;
  /** range for aimed individual fire */
  effectiveRangeM: number;
  /** best-case mechanical rate, rounds/min */
  mechanicalRpm: number;
  /** practical battlefield rates, rounds/min, by fire mode: [long range, close range] */
  battleRpm: { volley: [number, number]; independent: [number, number]; atWill: [number, number] };
  /** abstraction: base hit probability per shot against a close-order body at point blank */
  baseHit: number;
  /** abstraction: range (m) at which hit probability halves */
  r50: number;
  /** smoke produced per shot (black powder) */
  smoke: number;
  notes: Note[];
}

export interface MeleeDef { id: string; name: string; attack: number; defence: number; notes: Note[]; }

export type ShellType = 'common' | 'shrapnel' | 'case' | 'roundshot';
export interface ArtilleryDef {
  id: string;
  name: string;
  short: string;
  calibre: string;
  maxRangeM: number;
  effectiveRangeM: number;
  caseRangeM: number;
  /** seconds per round for a full crew, including relaying (abstraction informed by sources) */
  reloadS: number;
  deployS: number;
  limberS: number;
  crewPerGun: number;
  ammo: Partial<Record<ShellType, number>>; // rounds per gun
  /** base dispersion as fraction of range (abstraction) */
  dispersion: number;
  /** weight of shell relative to the 9-pounder: scales the danger area of common shell and shrapnel and the
   *  killing power of case (2026-11-18 review; abstraction informed by shell weights) */
  shellPower: number;
  notes: Note[];
}

export const FIREARMS: Record<string, FirearmDef> = {
  baker: {
    id: 'baker', name: 'Baker rifle', short: 'Baker rifle', loading: 'muzzle', calibre: '.625',
    maxRangeM: 350, effectiveRangeM: 180, mechanicalRpm: 2,
    battleRpm: { volley: [1, 1.4], independent: [1.2, 1.7], atWill: [1.4, 2] },
    baseHit: 0.085, r50: 140, smoke: 1.2,
    notes: [
      { text: 'Rifled muzzle-loader of the 95th and of the light battalions of the King\'s German Legion. Its ball did not fit the infantry musket, nor the musket ball the rifle.', evidence: 'documented' },
      { text: 'Slower to load than a musket (up to about 2 rounds a minute), but accurate to 200 yards and beyond.', evidence: 'documented' },
    ],
  },
  brown_bess: {
    id: 'brown_bess', name: 'India Pattern musket ("Brown Bess")', short: 'Musket', loading: 'muzzle', calibre: '.75',
    maxRangeM: 220, effectiveRangeM: 90, mechanicalRpm: 3.5,
    battleRpm: { volley: [1.8, 2.6], independent: [2, 2.8], atWill: [2.2, 3] },
    baseHit: 0.08, r50: 65, smoke: 1.3,
    notes: [{ text: 'Smoothbore flintlock of the British, KGL and (often) Nassau line. Good for volleys at under 100 yards.', evidence: 'documented' }],
  },
  charleville: {
    id: 'charleville', name: 'Year IX musket ("Charleville")', short: 'Musket', loading: 'muzzle', calibre: '.69',
    maxRangeM: 220, effectiveRangeM: 90, mechanicalRpm: 3.2,
    battleRpm: { volley: [1.6, 2.3], independent: [1.9, 2.6], atWill: [2, 2.8] },
    baseHit: 0.075, r50: 62, smoke: 1.3,
    notes: [{ text: 'Smoothbore flintlock of the French infantry: a lighter ball than the British musket\'s.', evidence: 'documented' }],
  },
  cav_carbine: {
    id: 'cav_carbine', name: 'Cavalry carbine or pistols', short: 'Pistols', loading: 'muzzle', calibre: 'various',
    maxRangeM: 90, effectiveRangeM: 35, mechanicalRpm: 1.5,
    battleRpm: { volley: [0.8, 1], independent: [0.8, 1.2], atWill: [1, 1.4] },
    baseHit: 0.05, r50: 30, smoke: 1.1,
    notes: [{ text: 'Seldom used: heavy cavalry fought with the sword.', evidence: 'interpretation' }],
  },
};

export const MELEE: Record<string, MeleeDef> = {
  bayonet: { id: 'bayonet', name: 'Bayonet', attack: 1.0, defence: 1.2, notes: [{ text: 'Socket bayonet on the musket.', evidence: 'documented' }] },
  sword_bayonet: { id: 'sword_bayonet', name: 'Sword-bayonet', attack: 0.95, defence: 1.15, notes: [{ text: 'A rifleman\'s sword-bayonet: the rifle is short, the blade long.', evidence: 'documented' }] },
  axe: { id: 'axe', name: 'Axes and bayonets', attack: 1.1, defence: 1.0, notes: [{ text: 'Sappers with axes for the gates.', evidence: 'documented' }] },
  heavy_sabre: { id: 'heavy_sabre', name: 'Heavy cavalry sword', attack: 1.35, defence: 1.1, notes: [{ text: 'The long straight sword of the cuirassiers; helmet and cuirass help in close fighting.', evidence: 'documented' }] },
  sword_pistol: { id: 'sword_pistol', name: 'Sword & pistol', attack: 0.9, defence: 0.9, notes: [] },
  gunner: { id: 'gunner', name: 'Gunners\' side-arms', attack: 0.6, defence: 0.6, notes: [] },
};

export const ARTILLERY: Record<string, ArtilleryDef> = {
  br_9pdr: {
    id: 'br_9pdr', name: 'British 9-pounder field gun', short: '9-pdr', calibre: '4.2 in',
    maxRangeM: 1300, effectiveRangeM: 800, caseRangeM: 300, reloadS: 28, deployS: 35, limberS: 35, crewPerGun: 8,
    ammo: { roundshot: 45, shrapnel: 8, case: 10 }, dispersion: 0.04, shellPower: 1.0,
    notes: [{ text: 'Smoothbore. Round shot, spherical case (only the British had it) and canister.', evidence: 'documented' }, { text: 'Rates and rounds at the gun are estimates.', evidence: 'interpretation' }],
  },
  fr_12pdr: {
    id: 'fr_12pdr', name: 'French 12-pounder field gun', short: '12-pdr', calibre: '4.8 in',
    maxRangeM: 1500, effectiveRangeM: 900, caseRangeM: 350, reloadS: 36, deployS: 45, limberS: 45, crewPerGun: 8,
    ammo: { roundshot: 45, case: 10 }, dispersion: 0.04, shellPower: 1.1,
    notes: [{ text: 'The corps reserve batteries of the grand battery had 12-pounders.', evidence: 'documented' }, { text: 'Rates and rounds at the gun are estimates.', evidence: 'interpretation' }],
  },
};
