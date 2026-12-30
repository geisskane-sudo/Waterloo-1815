// La Haye Sainte, 18 June 1815: about one figure to a man. The five hours of the real fight (about 1.30 to 6.30) are
// drawn together into some forty minutes, the reinforcements and the last assault coming in at the same points of it.
import type { ScenarioDef, UnitSpawn } from './types';
import type { Side } from '../data/units';
import { buildFarmMap, ENTRIES, YARD, ORCHARD, GARDEN, SANDPIT } from './farmMap';

const N = Math.PI, S = 0, WEST = -Math.PI / 2;
const off = (...names: [string, string][]) => names.map(([rank, name], i) => ({ rank, name, role: i === 0 ? 'commander' as const : 'subaltern' as const }));
/** minutes the farm must hold out: until the Prussians draw off Napoleon's reserves */
export const HOLD_MIN = 40;

function british(): UnitSpawn[] {
  const L2 = '2nd Light Battalion, King’s German Legion';
  const lb = (n: string, men: number, x: number, z: number, facing: number, objective: string, extra: Partial<UnitSpawn> = {}): UnitSpawn =>
    ({ type: 'kgl_light', name: `${n} Company, 2nd Light Battalion KGL`, short: `${n} Coy, 2nd Light`, designation: L2, fictional: false, men, x, z, facing, aiRole: 'hold', objective, occupy: objective === 'farm', ...extra });
  return [
    lb('1st', 62, -58, 176, S, 'orchard'), lb('2nd', 62, -28, 176, S, 'orchard'), lb('3rd', 62, -44, 120, S, 'orchard'),
    lb('4th', 64, -44, 10, S, 'farm', { officers: off(['Major', 'Baring'], ['Lieutenant', 'Graeme'], ['Lieutenant', 'Carey']) }), lb('5th', 64, -22, -4, Math.PI / 2, 'farm'),
    lb('6th', 62, -40, -66, WEST, 'farm', { occupy: true }),
    { type: 'rifles_95', name: '95th Rifles, 1st company', short: '95th I', designation: '1st Battalion, 95th Rifles', fictional: false, men: 65, x: SANDPIT.x - 8, z: SANDPIT.z + 6, facing: S, aiRole: 'hold' },
    { type: 'rifles_95', name: '95th Rifles, 2nd company', short: '95th II', designation: '1st Battalion, 95th Rifles', fictional: false, men: 65, x: SANDPIT.x + 14, z: SANDPIT.z - 4, facing: S, aiRole: 'hold' },
    { type: 'kgl_line', name: '5th Line Battalion KGL, right wing', short: '5th Line (right)', designation: 'Ompteda’s brigade, on the ridge', fictional: false, men: 170, x: -190, z: -290, facing: S, aiRole: 'hold' },
    { type: 'kgl_line', name: '5th Line Battalion KGL, left wing', short: '5th Line (left)', designation: 'Ompteda’s brigade, on the ridge', fictional: false, men: 170, x: -95, z: -290, facing: S, aiRole: 'hold' },
    { type: 'foot_battery', name: 'Section of 9-pounders', short: '9-pounders', designation: 'Foot artillery on the ridge', fictional: true, x: -40, z: -268, facing: S, aiRole: 'battery' },
    { type: 'british_hq', name: 'Colonel Ompteda', short: 'Ompteda', designation: 'Headquarters, 2nd Brigade, King’s German Legion', fictional: false, x: -130, z: -345, facing: S, aiRole: 'hq', officers: off(['Colonel', 'Ompteda'], ['Captain', 'the brigade-major'], ['Lieutenant', 'the ADC']) },
    // sent down from the ridge as the day goes on
    { type: 'kgl_light', name: '1st Light Battalion KGL, two companies', short: '1st Light', designation: 'Sent into the garden', fictional: false, men: 170, x: -45, z: -235, facing: S, aiRole: 'hold', objective: 'farm', arriveT: 7 * 60, arriveAt: GARDEN },
    { type: 'kgl_line', name: 'Light company, 5th Line Battalion KGL', short: 'Wurmb’s company', designation: 'Sent into the farm: muskets, not rifles', fictional: false, men: 90, x: -30, z: -235, facing: S, aiRole: 'hold', objective: 'farm', officers: off(['Captain', 'von Wurmb']), arriveT: 14 * 60, arriveAt: YARD },
    { type: 'nassau_light', name: 'Nassau light troops', short: 'Nassauers', designation: 'Sent into the farm: muskets, not rifles', fictional: false, men: 150, x: -60, z: -235, facing: S, aiRole: 'hold', objective: 'farm', arriveT: 20 * 60, arriveAt: YARD },
  ];
}

function french(): UnitSpawn[] {
  const line = (reg: string, bn: string, k: number, x: number, z: number): UnitSpawn => ({ type: 'french_line', name: `${reg} Line, ${bn} Battalion, ${['1st', '2nd'][k]} division`, short: `${reg} ${bn}/${k + 1}`, designation: 'Charlet’s brigade, Quiot’s division', fictional: false, x, z, facing: N, aiRole: 'attack', colours: bn === '1st' && k === 0 });
  const volt = (reg: string, bn: string, x: number, z: number): UnitSpawn => ({ type: 'voltigeurs', name: `${reg} Line, ${bn} Battalion, voltigeurs`, short: `${reg} volt. ${bn}`, designation: 'Charlet’s brigade, Quiot’s division', fictional: false, x, z, facing: N, aiRole: 'attack' });
  const out: UnitSpawn[] = [];
  [['54th', '1st', -215], ['54th', '2nd', -130], ['55th', '1st', -45], ['55th', '2nd', 70]].forEach(([reg, bn, x]) => {
    out.push(volt(reg as string, bn as string, x as number, 300));
    for (const k of [0, 1]) out.push(line(reg as string, bn as string, k, x as number, 345 + k * 32));
  });
  out.push(
    { type: 'cuirassiers', name: '1st Cuirassiers, a squadron', short: '1st Cuirassiers', designation: 'Dubois’s brigade', fictional: false, x: -300, z: 380, facing: N, aiRole: 'cavalry' },
    { type: 'cuirassiers', name: '4th Cuirassiers, a squadron', short: '4th Cuirassiers', designation: 'Dubois’s brigade', fictional: false, x: -370, z: 395, facing: N, aiRole: 'cavalry' },
    { type: 'grand_battery', name: 'Grand battery, right section', short: '12-pounders I', designation: 'I Corps reserve artillery', fictional: true, x: 150, z: 392, facing: N, aiRole: 'battery' },
    { type: 'grand_battery', name: 'Grand battery, left section', short: '12-pounders II', designation: 'I Corps reserve artillery', fictional: true, x: 205, z: 392, facing: N, aiRole: 'battery' },
    { type: 'french_hq', name: 'General Quiot', short: 'Quiot', designation: 'Headquarters, 1st Division, I Corps', fictional: false, x: 20, z: 415, facing: N, aiRole: 'hq', officers: off(['General', 'Quiot'], ['Captain', 'the aide'], ['Lieutenant', 'the orderly officer']) },
  );
  // the last assault: the 13th Light and the sappers
  const T = 21 * 60;
  for (const [bn, x] of [['1st', -170], ['2nd', -70], ['3rd', 60]] as [string, number][]) for (const k of [0, 1, 2])
    out.push({ type: 'french_light', name: `13th Light, ${bn} Battalion, ${['1st', '2nd', '3rd'][k]} division`, short: `13th ${bn}/${k + 1}`, designation: '13th Light, Donzelot’s division', fictional: false, x, z: 350 + k * 32, facing: N, aiRole: 'attack', colours: bn === '1st' && k === 0, arriveT: T });
  out.push({ type: 'sappers', name: 'Sappers, 1st Engineers', short: 'Sappers', designation: 'A company of the 2nd Battalion, 1st Engineers', fictional: false, x: 12, z: 340, facing: N, aiRole: 'attack', officers: off(['Lieutenant', 'Vieux']), arriveT: T });
  return out;
}

export function haieSainte(playerSide: Side = 'british'): ScenarioDef {
  return {
    id: 'haieSainte', title: 'La Haye Sainte', subtitle: 'Waterloo, 18 June 1815',
    briefing: {
      british: [
        'The farm of La Haye Sainte stands on the Brussels road, in front of the centre of Wellington’s line. While it holds, the French cannot come at the centre in the open. Major Baring has six companies of riflemen, fewer than 400 men, to keep it.',
        'Three companies are in the orchard, two in the buildings and one in the garden. The great barn’s west door was burnt for firewood last night: that doorway is open. The main gate on the road and the west gate are shut.',
        'Each man has sixty rounds. No more rifle ammunition will come, so do not waste it at long range. Help will come down from the ridge, but the later companies carry muskets.',
        `Hold the farm for ${HOLD_MIN} minutes and the Prussians will have drawn off Napoleon’s reserves.`,
      ],
      french: [
        'The farm of La Haye Sainte bars the Brussels road in front of the enemy’s centre. Take it, and guns and infantry can be brought up within musket shot of Wellington’s line.',
        'Charlet’s brigade goes in first: four battalions, about 2,000 men. Clear the orchard, then the buildings. The barn doorway on the west side is open. The main gate and the west gate must be broken in, by men set to work on them; sappers do it fastest.',
        'The Germans are good shots but have only sixty rounds a man. Wear them down before you storm the walls. The 13th Light and a company of sappers will come up later for a last assault.',
        `Take the orchard and the farm within ${HOLD_MIN} minutes, before the Prussians are on us.`,
      ],
    },
    fictionalElements: [
      'Five hours are drawn together into forty minutes, so men fire about twice as fast as they really could.', 'The guns on both sides, and the French officers not named in the sources.',
      'French infantry are handled in two-company blocks.', 'The lengths of walls and the shape of the ground are estimates; the great barn’s doorway is shown as a gap beside the barn.',
    ],
    buildMap: buildFarmMap,
    forces: { british, french },
    objectives: () => [
      { id: 'farm', name: 'La Haye Sainte', x: YARD.x, z: YARD.z, radius: 27, owner: 'british', description: 'The walled farmyard.' },
      { id: 'orchard', name: 'The Orchard', x: ORCHARD.x, z: ORCHARD.z, radius: 48, owner: 'british', description: 'The hedged orchard south of the farm.' },
    ],
    deployZones: () => ({
      british: [{ x0: -78, z0: -94, x1: -5, z1: 200 }, { x0: 12, z0: -110, x1: 90, z1: -45 }, { x0: -300, z0: -420, x1: 250, z1: -200 }],
      french: [{ x0: -420, z0: 280, x1: 320, z1: 440 }],
    }),
    victory: { attacker: 'french', lossLimit: { british: 0.8, french: 0.6 }, breakFraction: { british: 0.9, french: 0.75 }, holdToWinS: 60, holdUntilS: HOLD_MIN * 60 },
    tempo: 2.2,
    storm: { yard: YARD, entries: ENTRIES },
    endText: {
      attackerHolds: 'La Haye Sainte has fallen. The way to Wellington’s centre is open.',
      attackerBroken: 'The French can do no more: the farm has held.',
      heldOut: 'The Prussian guns are heard to the east, and the French reserves march away. La Haye Sainte has held.',
    },
    wind: { x: -0.5, z: -0.3 },
    playerSide,
  };
}
