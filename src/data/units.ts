// Unit type definitions (data-driven). Scenario files instantiate these with names/strengths.
import type { Note, FireMode } from './weapons';

export type Side = 'british' | 'french';
export type Category = 'infantry' | 'cavalry' | 'artillery' | 'hq';
export type FormationType = 'line' | 'column' | 'square' | 'extended' | 'skirmish' | 'mass' | 'deployed' | 'limbered';
export type Mobility = 'foot' | 'hillfoot' | 'mounted' | 'guns';

export interface Colour3 { r: number; g: number; b: number; }
const c = (hex: string): Colour3 => {
  const n = parseInt(hex.slice(1), 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
};

export interface Uniform { coat: Colour3; trousers: Colour3; headgear: Colour3; skin: Colour3; horse?: Colour3; }

export interface UnitTypeDef {
  id: string;
  name: string;
  category: Category;
  side: Side;
  discipline: 'regular' | 'irregular';
  formations: FormationType[];
  defaultFormation: FormationType;
  fireModes: FireMode[];
  defaultFireMode: FireMode;
  firearm?: string;
  melee: string;
  artillery?: string;
  men: number;
  officers: number;
  ammoPerMan: number;
  /** 0..1 */
  experience: number;
  /** 0..1: drill quality – speed of formation changes, volley control */
  drill: number;
  marksmanship: number;
  baseConfidence: number;
  walk: number; run: number; charge: number;
  mobility: Mobility;
  /** 0..1 reduces movement penalty on rough slopes */
  terrainFamiliarity: number;
  /** 0..1 multiplies how hard the unit is to spot when stationary in cover */
  concealment: number;
  /** speed at which a routed unit recovers (multiplier) */
  rallyRate: number;
  /** 0..1 religious or tribal fervour: shrugs off suppression, losses and flanking until it breaks (ghazis) */
  fervour?: number;
  /**
   * 0..1 share of the men armed with sword (tulwar) and shield rather than a firearm: they do not fire
   * (nor carry ammunition) and cut harder in close combat (`melee.ts`).
   */
  swordFrac?: number;
  /** the unit carries a standard (British colours: the owner's Union flag; Afghan: the owner's banner); the
   *  value is a fallback colour. Rifle regiments (Gurkhas) carried none. */
  standard?: string;
  /** cavalry armed with the lance: a harder first shock (×1.15 on impact only) */
  lance?: boolean;
  /** a baggage train (scenarios): drivers leading pack animals; no firearms, not counted in the army's
   *  strength for breaking, protected or plundered for the scenario's end rules (`sim/operations.ts`) */
  baggage?: boolean;
  /** wounded in dhoolies and camel panniers (rearguard): a kind of baggage, counted on its own */
  wounded?: boolean;
  /** no cartridges to be had for this arm: neither the ridge nor the mules can refill it (Baker rifles at La Haye Sainte) */
  noResupply?: boolean;
  /** ranks in line (default 2; the French stood three deep) */
  ranks?: number;
  /** men with axes: they break a gate in a third of the time (sim/gates.ts) */
  sappers?: boolean;
  /** what draws the guns when limbered (artillery only; default mules) */
  draught?: 'mule' | 'horse';
  uniform: Uniform;
  icon: string;
  description: string;
  notes: Note[];
}

const skin = c('#e0b394');

export const UNIT_TYPES: Record<string, UnitTypeDef> = {
  kgl_light: {
    id: 'kgl_light', name: "KGL Light Infantry Company", category: 'infantry', side: 'british', discipline: 'regular',
    formations: ['line', 'column', 'square', 'extended', 'skirmish'], fireModes: ['volley', 'independent', 'atWill', 'hold'], defaultFormation: 'extended', defaultFireMode: 'independent',
    firearm: 'baker', melee: 'sword_bayonet', men: 62, officers: 3, ammoPerMan: 60, noResupply: true,
    experience: 0.85, drill: 0.85, marksmanship: 1.1, baseConfidence: 86,
    walk: 1.45, run: 2.8, charge: 3.8, mobility: 'foot', terrainFamiliarity: 0.3, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#2f4030'), trousers: c('#6a6c70'), headgear: c('#1c1c1e'), skin },
    icon: '▭', description: "Riflemen of the King’s German Legion: Hanoverians in British service, veterans of the Peninsula. No cartridges for their rifles can reach them.",
    notes: [{ text: "The 2nd Light Battalion KGL, about 380 to 400 men in six companies, held the farm.", evidence: 'documented' }, { text: "Each man had about 60 rounds; repeated requests for more rifle ammunition were not met.", evidence: 'documented' }],
  },
  kgl_line: {
    id: 'kgl_line', name: "KGL Line Infantry", category: 'infantry', side: 'british', discipline: 'regular',
    formations: ['line', 'column', 'square', 'extended', 'skirmish'], fireModes: ['volley', 'independent', 'atWill', 'hold'], defaultFormation: 'line', defaultFireMode: 'volley',
    firearm: 'brown_bess', melee: 'bayonet', men: 90, officers: 3, ammoPerMan: 60, standard: '#c8102e',
    experience: 0.75, drill: 0.85, marksmanship: 1.0, baseConfidence: 82,
    walk: 1.45, run: 2.8, charge: 3.8, mobility: 'foot', terrainFamiliarity: 0.3, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#a5282c'), trousers: c('#76777a'), headgear: c('#1c1c1e'), skin },
    icon: '▭', description: "Musket-armed infantry of the King’s German Legion, in red.",
    notes: [{ text: "The light company of the 5th Line Battalion KGL was sent into the farm.", evidence: 'documented' }],
  },
  nassau_light: {
    id: 'nassau_light', name: "Nassau Light Company", category: 'infantry', side: 'british', discipline: 'regular',
    formations: ['line', 'column', 'square', 'extended', 'skirmish'], fireModes: ['volley', 'independent', 'atWill', 'hold'], defaultFormation: 'extended', defaultFireMode: 'independent',
    firearm: 'brown_bess', melee: 'bayonet', men: 90, officers: 3, ammoPerMan: 60,
    experience: 0.5, drill: 0.75, marksmanship: 0.95, baseConfidence: 74,
    walk: 1.45, run: 2.8, charge: 3.8, mobility: 'foot', terrainFamiliarity: 0.3, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#31503a'), trousers: c('#31503a'), headgear: c('#1c1c1e'), skin },
    icon: '▭', description: "Musket-armed light infantry of Nassau, in green.",
    notes: [{ text: "Nassau light troops, about 150 to 200 men, reinforced the farm; their kettles carried water to the burning barn.", evidence: 'documented' }],
  },
  rifles_95: {
    id: 'rifles_95', name: "95th Rifles Company", category: 'infantry', side: 'british', discipline: 'regular',
    formations: ['line', 'column', 'square', 'extended', 'skirmish'], fireModes: ['volley', 'independent', 'atWill', 'hold'], defaultFormation: 'extended', defaultFireMode: 'independent',
    firearm: 'baker', melee: 'sword_bayonet', men: 62, officers: 3, ammoPerMan: 60,
    experience: 0.85, drill: 0.85, marksmanship: 1.15, baseConfidence: 86,
    walk: 1.45, run: 2.8, charge: 3.8, mobility: 'foot', terrainFamiliarity: 0.3, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#26352a'), trousers: c('#26352a'), headgear: c('#1c1c1e'), skin },
    icon: '▭', description: "British riflemen in the sandpit across the road from the farm.",
    notes: [{ text: "Companies of the 1/95th held the sandpit and the knoll behind it.", evidence: 'documented' }],
  },
  french_line: {
    id: 'french_line', name: "French Line Infantry", category: 'infantry', side: 'french', discipline: 'regular',
    formations: ['line', 'column', 'square', 'extended', 'skirmish'], fireModes: ['volley', 'independent', 'atWill', 'hold'], defaultFormation: 'line', defaultFireMode: 'volley',
    firearm: 'charleville', melee: 'bayonet', men: 165, officers: 3, ammoPerMan: 60, standard: '#2b3f7a', ranks: 3,
    experience: 0.6, drill: 0.75, marksmanship: 0.95, baseConfidence: 78,
    walk: 1.45, run: 2.8, charge: 3.8, mobility: 'foot', terrainFamiliarity: 0.3, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#26365f'), trousers: c('#d9d4c6'), headgear: c('#1a1a1c'), skin },
    icon: '▭', description: "Two companies side by side: a “division”, the block from which French columns were built. They form three deep.",
    notes: [{ text: "Charlet’s brigade (54th and 55th Line, just over 2,000 men) made the first attack.", evidence: 'documented' }, { text: "Two-company divisions of about 165 men are used as the unit of manoeuvre.", evidence: 'interpretation' }],
  },
  voltigeurs: {
    id: 'voltigeurs', name: "French Voltigeurs", category: 'infantry', side: 'french', discipline: 'regular',
    formations: ['line', 'column', 'square', 'extended', 'skirmish'], fireModes: ['volley', 'independent', 'atWill', 'hold'], defaultFormation: 'skirmish', defaultFireMode: 'atWill',
    firearm: 'charleville', melee: 'bayonet', men: 85, officers: 3, ammoPerMan: 60,
    experience: 0.7, drill: 0.78, marksmanship: 1.05, baseConfidence: 80,
    walk: 1.45, run: 2.8, charge: 3.8, mobility: 'foot', terrainFamiliarity: 0.3, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#2a3a66'), trousers: c('#d9d4c6'), headgear: c('#1a1a1c'), skin },
    icon: '▭', description: "The battalion’s light company: skirmishers who go ahead of the columns.",
    notes: [{ text: "Each French battalion had one voltigeur company.", evidence: 'documented' }],
  },
  french_light: {
    id: 'french_light', name: "French Light Infantry", category: 'infantry', side: 'french', discipline: 'regular',
    formations: ['line', 'column', 'square', 'extended', 'skirmish'], fireModes: ['volley', 'independent', 'atWill', 'hold'], defaultFormation: 'line', defaultFireMode: 'volley',
    firearm: 'charleville', melee: 'bayonet', men: 165, officers: 3, ammoPerMan: 60, standard: '#2b3f7a', ranks: 3,
    experience: 0.72, drill: 0.8, marksmanship: 1.0, baseConfidence: 84,
    walk: 1.45, run: 2.8, charge: 3.8, mobility: 'foot', terrainFamiliarity: 0.3, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#22305a'), trousers: c('#2b3a63'), headgear: c('#1a1a1c'), skin },
    icon: '▭', description: "Men of the 13th Light: two companies side by side. They made the last assault on the farm.",
    notes: [{ text: "Three battalions of the 13th Light, about 1,800 men, led the final assault.", evidence: 'documented' }],
  },
  sappers: {
    id: 'sappers', name: "French Sappers", category: 'infantry', side: 'french', discipline: 'regular',
    formations: ['line', 'column', 'square', 'extended', 'skirmish'], fireModes: ['volley', 'independent', 'atWill', 'hold'], defaultFormation: 'column', defaultFireMode: 'independent',
    firearm: 'charleville', melee: 'axe', men: 70, officers: 3, ammoPerMan: 60, sappers: true,
    experience: 0.75, drill: 0.78, marksmanship: 0.9, baseConfidence: 86,
    walk: 1.45, run: 2.8, charge: 3.8, mobility: 'foot', terrainFamiliarity: 0.3, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#242c48'), trousers: c('#2b3148'), headgear: c('#1a1a1c'), skin },
    icon: '▭', description: "Engineers with axes. Get them to a gate: they break it in a third of the time.",
    notes: [{ text: "A company of the 2nd Battalion, 1st Engineers went in with the last assault and broke the main gate.", evidence: 'documented' }],
  },
  cuirassiers: {
    id: 'cuirassiers', name: 'Cuirassier Squadron', category: 'cavalry', side: 'french', discipline: 'regular',
    formations: ['line', 'column', 'extended'], defaultFormation: 'line', fireModes: ['independent', 'hold'], defaultFireMode: 'hold',
    firearm: 'cav_carbine', melee: 'heavy_sabre', men: 110, officers: 3, ammoPerMan: 20,
    experience: 0.8, drill: 0.85, marksmanship: 0.6, baseConfidence: 88,
    walk: 2.0, run: 4.6, charge: 9.0, mobility: 'mounted', terrainFamiliarity: 0.15, concealment: 1.0, rallyRate: 1.0,
    uniform: { coat: c('#8f979d'), trousers: c('#d9d4c6'), headgear: c('#a9afb3'), skin, horse: c('#2e2019') },
    icon: '◆', description: 'Armoured heavy cavalry. They cannot get into the farm, but they ride down anyone caught in the open round it.',
    notes: [{ text: "Dubois’s brigade (1st and 4th Cuirassiers) caught the Luneburg battalion and Baring’s men in the open.", evidence: 'documented' }],
  },
  foot_battery: {
    id: 'foot_battery', name: 'Foot Artillery Section', category: 'artillery', side: 'british', discipline: 'regular',
    formations: ['deployed', 'limbered'], defaultFormation: 'limbered', fireModes: ['independent', 'hold'], defaultFireMode: 'independent',
    melee: 'gunner', artillery: 'br_9pdr', men: 18, officers: 1, ammoPerMan: 0, draught: 'horse',
    experience: 0.7, drill: 0.82, marksmanship: 1.0, baseConfidence: 78,
    walk: 1.4, run: 2.6, charge: 2.6, mobility: 'mounted', terrainFamiliarity: 0.15, concealment: 1.0, rallyRate: 0.95,
    uniform: { coat: c('#2a3350'), trousers: c('#5a5c62'), headgear: c('#1a1a1c'), skin, horse: c('#4a3828') },
    icon: '✱', description: 'Two 9-pounders on the ridge.', notes: [{ text: "A two-gun section is a game scale.", evidence: 'interpretation' }],
  },
  grand_battery: {
    id: 'grand_battery', name: 'Grand Battery Section', category: 'artillery', side: 'french', discipline: 'regular',
    formations: ['deployed', 'limbered'], defaultFormation: 'limbered', fireModes: ['independent', 'hold'], defaultFireMode: 'independent',
    melee: 'gunner', artillery: 'fr_12pdr', men: 18, officers: 1, ammoPerMan: 0, draught: 'horse',
    experience: 0.7, drill: 0.82, marksmanship: 1.0, baseConfidence: 78,
    walk: 1.4, run: 2.6, charge: 2.6, mobility: 'mounted', terrainFamiliarity: 0.15, concealment: 1.0, rallyRate: 0.95,
    uniform: { coat: c('#26345a'), trousers: c('#5a5c62'), headgear: c('#1a1a1c'), skin, horse: c('#4a3828') },
    icon: '✱', description: 'Two 12-pounders of the grand battery.', notes: [{ text: "A two-gun section is a game scale.", evidence: 'interpretation' }],
  },
  british_hq: {
    id: 'british_hq', name: 'Brigade Headquarters', category: 'hq', side: 'british', discipline: 'regular', standard: '#c8102e',
    formations: ['column', 'extended'], defaultFormation: 'column', fireModes: ['hold', 'independent'], defaultFireMode: 'hold',
    firearm: 'cav_carbine', melee: 'sword_pistol', men: 10, officers: 3, ammoPerMan: 20,
    experience: 0.8, drill: 0.8, marksmanship: 0.7, baseConfidence: 86,
    walk: 2.0, run: 4.5, charge: 8, mobility: 'mounted', terrainFamiliarity: 0.2, concealment: 1.0, rallyRate: 1.2,
    uniform: { coat: c('#a5282c'), trousers: c('#70737a'), headgear: c('#141416'), skin, horse: c('#2e221a') },
    icon: '★', description: 'The brigade commander and staff. Musket cartridges can be drawn here.', notes: [],
  },
  french_hq: {
    id: 'french_hq', name: 'Division Headquarters', category: 'hq', side: 'french', discipline: 'regular', standard: '#2b3f7a',
    formations: ['column', 'extended'], defaultFormation: 'column', fireModes: ['hold', 'independent'], defaultFireMode: 'hold',
    firearm: 'cav_carbine', melee: 'sword_pistol', men: 10, officers: 3, ammoPerMan: 20,
    experience: 0.8, drill: 0.8, marksmanship: 0.7, baseConfidence: 86,
    walk: 2.0, run: 4.5, charge: 8, mobility: 'mounted', terrainFamiliarity: 0.2, concealment: 1.0, rallyRate: 1.2,
    uniform: { coat: c('#26345a'), trousers: c('#70737a'), headgear: c('#141416'), skin, horse: c('#2e221a') },
    icon: '★', description: 'The commander and his staff. Cartridges can be drawn here.', notes: [],
  },
  baggage_train: {
    id: 'baggage_train', name: 'Ammunition Train', category: 'infantry', side: 'british', discipline: 'regular', baggage: true,
    formations: ['column'], defaultFormation: 'column', fireModes: ['hold'], defaultFireMode: 'hold',
    melee: 'gunner', men: 20, officers: 1, ammoPerMan: 0, experience: 0.4, drill: 0.5, marksmanship: 0.5, baseConfidence: 60,
    walk: 1.4, run: 1.8, charge: 1.8, mobility: 'foot', terrainFamiliarity: 0.2, concealment: 1.0, rallyRate: 0.8,
    uniform: { coat: c('#5b5f69'), trousers: c('#76777a'), headgear: c('#1c1c1e'), skin, horse: c('#4a3a2a') },
    icon: '▪', description: 'Drivers and pack animals.', notes: [],
  },
};

export const FIRE_MODE_NAMES: Record<FireMode, string> = {
  volley: 'Volleys', independent: 'Independent fire', atWill: 'Fire at will', hold: 'Hold fire',
};

/** whether soldier number `i` of a unit of this type is shown with a drawn sword (stable per soldier) */
export function carriesSword(def: UnitTypeDef, i: number): boolean {
  if (!def.swordFrac) return false;
  const h = Math.sin(i * 91.7 + 13.1) * 43758.5453;
  return h - Math.floor(h) < def.swordFrac;
}
export const FORMATION_NAMES: Record<FormationType, string> = {
  line: 'Line', column: 'Column', square: 'Square', extended: 'Extended order', skirmish: 'Skirmish order',
  mass: 'Loose mass', deployed: 'Deployed', limbered: 'Limbered',
};
