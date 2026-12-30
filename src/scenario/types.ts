import type { Conditions } from '../sim/conditions';
import type { FormationType, Side } from '../data/units';
import type { FireMode } from '../data/weapons';
import type { Terrain } from '../terrain/terrain';

/** Behavioural role for AI-controlled units (both sides). */
export type AIRole = 'hold' | 'flank' | 'snipe' | 'cavalry' | 'battery' | 'attack' | 'hq' | 'player' | 'baggage' | 'escort' | 'relief';

export interface OfficerSpec { rank: string; name: string; role: 'commander' | 'subaltern';
  /** a campaign officer's reputation (campaign/leaders.ts): steady, dashing, cautious, popular, veteran, shaken */
  trait?: string; }

export interface UnitSpawn {
  type: string;
  name: string;
  short: string;
  /** historical-style designation shown in the panel */
  designation: string;
  /** true when the designation/identity is invented for this scenario */
  fictional: boolean;
  men?: number;
  x: number; z: number; facing: number;
  formation?: FormationType;
  fireMode?: FireMode;
  aiRole?: AIRole;
  /** objective id this unit is responsible for (hold) or should take (attack) */
  objective?: string;
  officers?: OfficerSpec[];
  artillery?: string;
  firearm?: string;
  ammoPerMan?: number;
  /** share of the full load of shells left in the limbers (default all) */
  shellShare?: number;
  experience?: number;
  /** move the spawn to the highest ground within this radius */
  seekHigh?: number;
  /** scenario part: the besieged garrison, the relieving column, the rearguard (`sim/operations.ts`) */
  opTag?: 'garrison' | 'relief' | 'rearguard' | 'outpost' | 'guns' | 'asleep';
  /** start in the walls (an outpost in a fort or village) */
  occupy?: boolean;
  /** campaign: the unit's identity in the column, carried into the result (`campaign/results.ts`) */
  cid?: string;
  /** campaign: state carried in from the march (morale 0–100, fatigue 0–100; colours false = lost earlier) */
  confidence?: number;
  fatigue?: number;
  /** thirst at the start, 0–100 (hot weather only) */
  thirst?: number;
  colours?: boolean;
  /** comes onto the field this long (s) after the battle begins, where it is placed; `arriveAt`: where the computer sends it */
  arriveT?: number;
  arriveAt?: { x: number; z: number };
}

/** a scenario with its own aim instead of objectives held (`sim/operations.ts`, owner 2026-12-08) */
export interface OperationDef {
  kind: 'convoy' | 'relief' | 'rearguard' | 'guns' | 'wounded' | 'raid';
  /** where the baggage leaves the field (and, in a rearguard, the troops once it is clear) */
  exit?: { x: number; z: number; r: number; name: string };
  /** the besieged post (relief): reached by a formed body of the relief column, it is relieved */
  post?: { x: number; z: number; r: number; name: string };
  /** raid: picquets that must be overrun for the raid to succeed */
  picquets?: number;
  /** share of the baggage (drivers and animals) that must get away (default 0.6) */
  need?: number;
  /** rearguard: where the scattered outposts gather before the withdrawal (a mark only: the player may go at any time) */
  staging?: { x: number; z: number; r: number; name: string };
  /** share of the wounded that must get away (default 2/3) */
  woundedNeed?: number;
  /** rearguard: bands of tribesmen that come in on the column's flanks, ahead of it and behind it as it withdraws */
  harass?: number;
  /** the bands themselves, in the order they come (default: `addHarassers` in sim/tribes.ts) */
  bands?: { type: string; role: AIRole; name: string; short: string; officer: string }[];
  /** rearguard: share of the fighting men there at the start who must get away (default: half of those on their feet
   *  when the baggage is clear) */
  fightNeed?: number;
  /** a rearguard that begins as a line of battle: the units tagged 'outpost' are the line. The AI's line stands this
   *  long (s), or until it has lost a sixth, before it falls back on the staging point and the baggage goes */
  stand?: number;
  /** Afghan guns that start in position fire from where they stand, and go forward only when nothing is left in range */
  gunsStand?: boolean;
}

export interface ObjectiveDef { id: string; name: string; x: number; z: number; radius: number; owner: Side; description: string; }

export interface Landmark { name: string; x: number; z: number; }

/** axis-aligned deployment rectangle */
export interface Zone { x0: number; z0: number; x1: number; z1: number; }

/** the middle of a side's deployment ground, each zone weighing by its size: a picquet's little zone or a bridgehead
 *  must not drag it off the main body (2026-12-22: on the Kharkai ridge a band came in 91 m from the camp) */
export function zonesCentre(zs: Zone[]) {
  let x = 0, z = 0, w = 0;
  for (const q of zs) { const a = Math.max(1, (q.x1 - q.x0) * (q.z1 - q.z0)); x += a * (q.x0 + q.x1) / 2; z += a * (q.z0 + q.z1) / 2; w += a; }
  return { x: x / Math.max(1, w), z: z / Math.max(1, w) };
}

export interface MapResult {
  terrain: Terrain;
  landmarks: Record<string, Landmark>;
  /** height function for scenery beyond the playable area */
  backdrop?: (x: number, z: number) => number;
  /** how far the backdrop is drawn from the middle of the field, m (left out: just past the edges, for maps shut in by mountains) */
  far?: number;
  /** a river running on beyond the east and west edges: its middle and half its width by x */
  riverOn?: { z: (x: number) => number; half: (x: number) => number };
  /** a masonry bridge running north–south: middle, half length, roadway height (render/bridge.ts) */
  bridge?: { x: number; z: number; half: number; deck: number };
}

export interface VictoryRules {
  /** the side that must take all objectives; the other wins only by breaking it (no time limits: owner, 2026-12-23) */
  attacker: Side;
  /** fraction of starting strength lost (killed/wounded) at which a side gives up at once */
  lossLimit: Record<Side, number>;
  /**
   * fraction of starting strength that must be lost or running (not routed and still alive = steady) before
   * the side breaks; it must stay that bad for COLLAPSE_S seconds (objectives.ts)
   */
  breakFraction: Record<Side, number>;
  holdToWinS: number;
  /** the defender wins if he has not lost by this time (s) */
  holdUntilS?: number;
}

export interface ScenarioDef {
  id: string;
  title: string;
  subtitle: string;
  briefing: Record<Side, string[]>;
  fictionalElements: string[];
  buildMap: () => MapResult;
  forces: Record<Side, (m: MapResult) => UnitSpawn[]>;
  objectives: (m: MapResult) => ObjectiveDef[];
  /** hours of a long fight drawn together: men get through their cartridges this many times faster than a man can load */
  tempo?: number;
  /** a walled place to be stormed: its yard and the ways in (ai/storm.ts) */
  storm?: { yard: { x: number; z: number }; entries: { name: string; x: number; z: number; nx: number; nz: number; gate?: string }[] };
  deployZones: (m: MapResult) => Record<Side, Zone[]>;
  victory: VictoryRules;
  wind: { x: number; z: number };
  /** time of day and weather (`sim/conditions.ts`); a clear day if absent */
  conditions?: Conditions;
  /** how hot a clear day is here in the season: 1 hot, 2 fierce (offered in the briefing) */
  heat?: 1 | 2;
  playerSide: Side;
  /** the AI commander's temper, chosen when the briefing is shown (default steady) */
  aiTemper?: AITemper;
  /** skip the deployment phase (units start where the scenario places them) */
  noDeployment?: boolean;
  /** Afghan men per British man at the start (default 3, owner 2026-12-08); tribal levies are enlarged and more
   *  lashkars added to reach it. Not applied to a custom skirmish, whose forces the player chose. */
  afghanRatio?: number;
  customForces?: boolean;
  /** convoy escort, relief of a post or rearguard instead of a set battle */
  op?: OperationDef;
  /** reserve small-arms ammunition per side at the start (rounds); default: a share of what the units carry */
  reserve?: Partial<Record<Side, number>>;
  /** tribal bands waiting in the hills (`sim/tribes.ts`); default: 1–2 by the Afghan numbers */
  tribalBands?: number;
  /** a campaign battle: the end screen hands the result back to the march (`campaign/handoff.ts`) */
  campaign?: boolean;
  /** scenario-specific flavour for the end-of-battle text */
  endText?: Partial<Record<'attackerHolds' | 'defenderBroken' | 'attackerBroken' | 'heldOut', string>>;
}

export type AITemper = 'cautious' | 'steady' | 'reckless';

export const SIDE_NAMES: Record<Side, string> = { british: 'Allied', french: 'French' };
export const otherSide = (s: Side): Side => (s === 'british' ? 'french' : 'british');
