// Soldier figures: low-poly 3D men with headgear and kit per unit type (pith helmets, Afghan regulars'
// beehive caps, turbans, pagris, Gurkha Kilmarnock caps), faces and beards, belts and pouches, and the
// weapon each man carries. Part ids drive the animation in FIG_VS (see meshes.ts PART).
import { MeshBuilder } from './gl';
import { figBox, figTube, figBall, figPath, PART, type Ring } from './meshes';
import type { UnitTypeDef } from '../data/units';
import { FIREARMS } from '../data/weapons';
import type { Hold } from './poses';

export type Hat = 'pith' | 'beehive' | 'turban' | 'pagri' | 'kilmarnock' | 'shako' | 'bicorne' | 'helmet';
const HATS: Record<string, Hat> = { british_hq: 'bicorne', french_hq: 'bicorne', cuirassiers: 'helmet' };
export const hatOf = (def: UnitTypeDef): Hat => HATS[def.id] ?? 'shako';
const bearded = (_def: UnitTypeDef) => false;
/** whose belts and kit he wears: British valise equipment in whitened buff, brown leather for the Indian regiments,
 *  black for the Gurkhas (a rifle regiment); null for the Afghans and levies, who keep plain belts */
interface Kit { belt: number; pouch: number; braces: boolean; }
const kitOf = (def: UnitTypeDef, kind: FigureKind): Kit | null => {
  if (kind === 'officer' || kind === 'bearer') return { belt: PART.LEATHER, pouch: PART.LEATHER, braces: false };
  if (def.id === 'kgl_light' || def.id === 'rifles_95') return { belt: PART.BLACK, pouch: PART.BLACK, braces: false };
  if (hatOf(def) === 'pagri') return { belt: PART.LEATHER, pouch: PART.LEATHER, braces: false };
  return { belt: PART.BUFF, pouch: PART.BLACK, braces: def.category === 'infantry' };
};
const kilted = (_def: UnitTypeDef) => false;
const longShirt = (def: UnitTypeDef) => def.side === 'french' && def.discipline === 'irregular';

// ---------------------------------------------------------------------------------------------
// detailed 3D figures
// ---------------------------------------------------------------------------------------------
/** rifle: whatever firearm (or lance) the unit carries; sword: tulwar and shield; sabre: a trooper with his sword
 *  drawn; crew: gunners, drivers and bearers, empty-handed; staff: the gunner
 *  with sponge and rammer (staffLow: at a mountain gun); shell: a gunner carrying one; bearer: the man with the standard */
export type FigureKind = 'rifle' | 'officer' | 'sword' | 'sabre' | 'crew' | 'bearer' | 'staff' | 'staffLow' | 'shell';
const gunner = (k: FigureKind) => k === 'crew' || k === 'staff' || k === 'staffLow' || k === 'shell';
/** how this figure holds what he carries (the table in poses.ts) */
export function holdOf(def: UnitTypeDef, kind: FigureKind): Hold {
  if (gunner(kind) || kind === 'bearer' || kind === 'sword') return kind as Hold;
  if (kind === 'officer' || kind === 'sabre') return 'sabre';
  if (def.lance) return 'lance';
  if (!def.firearm || FIREARMS[def.firearm]?.loading !== 'muzzle') return 'rifle';
  return def.discipline === 'irregular' ? 'jezail' : 'musket';
}
const H = PART.HEAD;
const O: [number, number, number] = [0, 0, 0], HIP = 0.9, SHO = 1.43;

function addHat(mb: MeshBuilder, hat: Hat, round = false) {
  // (the rows are drawn at kw of their width and kh of their height, to sit in proportion to the head)
  const stack = (list: [number, number, number][], y0: number, kw = 1, kh = 1) => {
    const rows = list.map(([w, h, d]) => [w * kw, h * kh, d * kw]), part = hat === 'beehive' ? PART.FLEECE : PART.TURBAN, dz = 0;
    let y = y0;
    if (round) {
      const rings: Ring[] = [[y0, rows[0][0] / 2, rows[0][2] / 2]];
      for (const [w, h, d] of rows) { rings.push([y + h / 2, w / 2, d / 2]); y += h; }
      const last = rings[rings.length - 1];
      rings.push([y, last[1] * 0.6, last[2] * 0.6]);
      figTube(mb, part, [0, 0, 0], [0, 0, dz], rings, 12);
      return y;
    }
    for (const [w, h, d] of rows) { figBox(mb, part, [0, 0, 0], 0, y + h / 2, dz, w, h, d); y += h; }
    return y;
  };
  if (hat === 'shako') {
    // a felt shako: a tall cap a little wider at the crown, a leather peak, a brass plate and a short plume
    if (round) figTube(mb, H, O, O, [[1.715, 0.108, 0.124], [1.74, 0.11, 0.126], [1.9, 0.12, 0.135], [1.925, 0.121, 0.136], [1.93, 0.06, 0.07]], 14);
    else { figBox(mb, H, O, 0, 1.78, 0, 0.215, 0.12, 0.245); figBox(mb, H, O, 0, 1.88, 0, 0.235, 0.09, 0.265); }
    figBox(mb, PART.BLACK, O, 0, 1.725, 0.15, 0.16, 0.014, 0.07);
    figBox(mb, PART.BELT, O, 0, 1.83, 0.133, 0.07, 0.07, 0.014);
    figBox(mb, PART.CANVAS, O, 0, 1.965, 0.11, 0.035, 0.09, 0.035);
  } else if (hat === 'bicorne') {
    figBox(mb, H, O, 0, 1.79, 0, 0.5, 0.1, 0.13); figBox(mb, H, O, 0, 1.87, 0, 0.26, 0.09, 0.11);
  } else if (hat === 'helmet') {
    // a steel helmet with a brass comb and a black horsehair mane down the back
    if (round) figTube(mb, H, O, O, [[1.71, 0.11, 0.128], [1.78, 0.112, 0.13], [1.85, 0.09, 0.106], [1.89, 0.045, 0.055], [1.9, 0.01, 0.01]], 14);
    else figBox(mb, H, O, 0, 1.79, 0, 0.22, 0.15, 0.25);
    figBox(mb, PART.BELT, O, 0, 1.92, -0.01, 0.03, 0.08, 0.24); figBox(mb, PART.BLACK, O, 0, 1.78, -0.17, 0.06, 0.34, 0.05);
  } else if (hat === 'pith') {
    // Foreign Service helmet: a close dome, a brim that slopes down (longer behind), a folded puggaree, a small button
    if (round) {
      figTube(mb, H, [0, 0, 0], [0, 0, 0], [[1.7, 0.136, 0.176, 0, -0.012], [1.71, 0.138, 0.178, 0, -0.012], [1.755, 0.11, 0.13, 0, -0.004], [1.805, 0.107, 0.126], [1.85, 0.094, 0.111], [1.885, 0.07, 0.083], [1.905, 0.036, 0.043], [1.91, 0.01, 0.01]], 16);
      figTube(mb, PART.CANVAS, [0, 0, 0], [0, 0, -0.003], [[1.752, 0.114, 0.134], [1.772, 0.117, 0.137], [1.792, 0.112, 0.132]], 16);
      figBall(mb, H, [0, 0, 0], [0, 1.915, 0], 0.016, 0.014, 0.016, 6, 4);
    } else {
      figBox(mb, H, [0, 0, 0], 0, 1.735, -0.01, 0.27, 0.02, 0.34);
      for (const [y, w, h, d] of [[1.78, 0.225, 0.07, 0.265], [1.84, 0.205, 0.05, 0.24], [1.885, 0.15, 0.04, 0.175]]) figBox(mb, H, [0, 0, 0], 0, y, 0, w, h, d);
      figBox(mb, PART.CANVAS, [0, 0, 0], 0, 1.765, 0, 0.232, 0.03, 0.272);
    }
  } else if (hat === 'beehive') {
    // Afghan regulars' tall rounded 'beehive' cap with a brass badge
    stack([[0.27, 0.05, 0.28], [0.27, 0.05, 0.28], [0.26, 0.05, 0.27], [0.245, 0.05, 0.255], [0.215, 0.045, 0.225], [0.175, 0.04, 0.185], [0.12, 0.035, 0.13], [0.06, 0.03, 0.07]], 1.735, 0.88, 0.85);
    figBox(mb, PART.BELT, [0, 0, 0], 0, 1.815, 0.121, 0.055, 0.055, 0.02);
  } else if (hat === 'turban') {
    // wound turban (lungi) with a loose end hanging down the back
    stack([[0.29, 0.05, 0.3], [0.33, 0.05, 0.33], [0.345, 0.05, 0.34], [0.31, 0.045, 0.31], [0.24, 0.04, 0.24]], 1.735, 0.87, 0.85);
    figBox(mb, PART.TURBAN, [0, 0, 0], 0.05, 1.62, -0.135, 0.07, 0.3, 0.025);
  } else if (hat === 'pagri') {
    // tall Sikh / Punjabi pagri, peaked at the front, with a fan
    stack([[0.27, 0.06, 0.29], [0.285, 0.06, 0.3], [0.28, 0.06, 0.29], [0.25, 0.06, 0.26], [0.2, 0.05, 0.21]], 1.725, 0.95, 0.58);
    figBox(mb, PART.TURBAN, [0, 0, 0], 0, 1.895, 0.04, 0.03, 0.05, 0.09);
  } else {
    // Gurkha Kilmarnock (pillbox) cap with a dark band, worn slightly forward
    if (round) {
      figTube(mb, PART.DARK, [0, 0, 0], [0, 0, 0], [[1.735, 0.108, 0.122], [1.775, 0.107, 0.121]], 12);
      figTube(mb, PART.FLEECE, [0, 0, 0], [0.015, 0, 0.01], [[1.77, 0.105, 0.119], [1.83, 0.1, 0.114], [1.85, 0.08, 0.092]], 12);
      figBall(mb, H, [0, 0, 0], [0.015, 1.858, 0.01], 0.018, 0.014, 0.018, 6, 4);
    } else {
      figBox(mb, PART.DARK, [0, 0, 0], 0, 1.765, 0.0, 0.225, 0.035, 0.245);
      figBox(mb, H, [0, 0, 0], 0.015, 1.815, 0.01, 0.21, 0.07, 0.23);
    }
  }
}

/** the weapon in his hands, modelled about its own grip: +z to the muzzle or point, +y its upper side. A swordsman's
 *  shield is on his left forearm, his matchlock slung; officers and troopers wear a scabbard */
function addArms(mb: MeshBuilder, def: UnitTypeDef, kind: FigureKind, lod: Lod) {
  const Q = Math.PI / 2, P = PART, near = lod === 0, far = lod === 2;
  if (kind === 'crew') return;
  if (kind === 'staff' || kind === 'staffLow') {
    // a staff with the sponge at one end and the rammer head at the other
    if (far) { figBox(mb, P.WOOD, O, 0, 0, 0, 0.04, 0.04, 2.2, 0, false); return; }
    if (near) { figTube(mb, P.WOOD, O, O, [[-1.02, 0.017, 0.017], [0.86, 0.017, 0.017]], 7, Q); figTube(mb, P.GREY, O, O, [[0.84, 0.03, 0.03], [0.87, 0.045, 0.045], [1.08, 0.045, 0.045], [1.1, 0.03, 0.03]], 9, Q); figTube(mb, P.WOOD, O, O, [[-1.12, 0.045, 0.045], [-1.02, 0.045, 0.045]], 9, Q); }
    else { figBox(mb, P.WOOD, O, 0, 0, -0.1, 0.035, 0.035, 1.95); figBox(mb, P.GREY, O, 0, 0, 0.97, 0.08, 0.08, 0.24); }
    return;
  }
  if (kind === 'shell') {
    if (near) figTube(mb, P.IRON, O, O, [[-0.12, 0.036, 0.036], [0.05, 0.038, 0.038], [0.1, 0.028, 0.028], [0.14, 0.008, 0.008]], 9, Q); else figBox(mb, P.IRON, O, 0, 0, 0, 0.075, 0.075, 0.26);
    return;
  }
  if (kind === 'sword') {
    // the round hide shield, facing out from the forearm
    if (near) { figBall(mb, P.SHIELD, O, [0.335, 1.0, 0], 0.045, 0.24, 0.24, 14, 8); for (const [y, z] of [[1.07, 0.07], [1.07, -0.07], [0.93, 0.07], [0.93, -0.07]]) figBall(mb, P.BOSS, O, [0.37, y, z], 0.014, 0.025, 0.025, 6, 4); }
    else { figBox(mb, P.SHIELD, O, 0.335, 1.0, 0, 0.05, 0.46, 0.32); if (!far) { figBox(mb, P.SHIELD, O, 0.335, 1.0, 0, 0.05, 0.32, 0.46); figBox(mb, P.BOSS, O, 0.365, 1.0, 0, 0.02, 0.12, 0.12); } }
    if (!far) figBox(mb, P.DARK, O, 0.09, 1.1, -0.2, 0.05, 0.96, 0.05, 0.06);
    if (far) { figBox(mb, P.STEEL, O, 0, 0.03, 0.4, 0.03, 0.06, 0.75, 0, false); return; }
    // a tulwar: the blade sweeps up towards its back (owner), disc pommel and short cross-guard
    figBox(mb, P.GRIP, O, 0, 0, 0, 0.035, 0.035, 0.12);
    if (near) figBall(mb, P.IRON, O, [0, 0, -0.07], 0.034, 0.034, 0.012, 8, 4); else figBox(mb, P.IRON, O, 0, 0, -0.07, 0.06, 0.06, 0.015);
    figBox(mb, P.IRON, O, 0, 0, 0.065, 0.025, 0.13, 0.018);
const n = near ? 9 : 4, l = 0.74 / n;
    for (let i = 0, y = 0, z = 0.07; i < n; i++) { const a = 0.72 * ((i + 0.5) / n) ** 1.4, dy = Math.sin(a) * l, dz = Math.cos(a) * l; figBox(mb, P.STEEL, O, 0, y + dy / 2, z + dz / 2, 0.009, i === n - 1 ? 0.024 : 0.04 - 0.008 * i / n, l * 1.12, -a); y += dy; z += dz; }
    return;
  }
  if (kind === 'officer' || kind === 'sabre' || kind === 'bearer') {
    if (far) { figBox(mb, P.STEEL, O, 0, 0, 0.42, 0.03, 0.04, 0.8, 0, false); return; }
    figBox(mb, P.GRIP, O, 0, 0, 0, 0.032, 0.034, 0.12);
    // the knuckle guard and a slightly curved blade
    figBox(mb, P.IRON, O, 0, -0.045, 0, 0.016, 0.012, 0.13); figBox(mb, P.IRON, O, 0, -0.012, 0.068, 0.07, 0.085, 0.014);
    for (const [y, z, l, a] of [[0, 0.24, 0.34, -0.02], [0.012, 0.55, 0.3, -0.07], [0.036, 0.78, 0.2, -0.14]]) figBox(mb, P.STEEL, O, 0, y, z, 0.01, 0.03, l, a);
    figBox(mb, P.BLACK, O, 0.255, 0.66, -0.09, 0.022, 0.045, 0.75, 0.95); // scabbard at the left hip
    if (kind !== 'sabre') figBox(mb, P.LEATHER, O, -0.24, 0.86, 0.06, 0.05, 0.13, 0.1); // holster at the right
    else figBox(mb, P.LEATHER, O, -0.08, 1.1, -0.19, 0.05, 0.92, 0.06, 0.08); // carbine slung
    return;
  }
  if (def.lance) {
    // ash pole, steel head, red-and-white pennon
    if (near) figTube(mb, P.WOOD, O, O, [[-0.95, 0.017, 0.017], [0.2, 0.018, 0.018], [1.75, 0.013, 0.013]], 7, Q);
    else figBox(mb, P.WOOD, O, 0, 0, 0.4, 0.035, 0.035, 2.7, 0, !far);
    if (!far) figBox(mb, P.STEEL, O, 0, 0, 1.84, 0.028, 0.028, 0.18);
    figBox(mb, P.PENNON, O, 0, 0.055, 1.55, 0.01, 0.09, 0.3); figBox(mb, P.PENNON, O, 0, -0.05, 1.55, 0.01, 0.09, 0.3);
    return;
  }
  // a firearm. Butt plate 0.29 m behind the grip; the jezail is long in the barrel, with a deep curved butt
  const jez = holdOf(def, 'rifle') === 'jezail', carbine = def.category === 'cavalry', B = jez ? 1.16 : carbine ? 0.62 : 0.93, W = B - (jez ? 0.12 : 0.16);
  const bayonet = def.discipline === 'regular' && def.category === 'infantry';
  if (far) { const l = 0.29 + (bayonet ? 1.4 : B); figBox(mb, P.WOOD, O, 0, -0.01, l / 2 - 0.29, 0.045, 0.055, l, 0, false); return; }
  if (near) {
    // (laid along +z a ring's dz is downwards)
    figTube(mb, P.WOOD, O, O, jez
      ? [[-0.29, 0.02, 0.075, 0, 0.085], [-0.22, 0.021, 0.05, 0, 0.06], [-0.12, 0.018, 0.026, 0, 0.03], [0.0, 0.018, 0.022, 0, 0.008], [0.1, 0.022, 0.03, 0, 0.008], [0.5, 0.018, 0.022, 0, 0.01], [W, 0.014, 0.016, 0, 0.008]]
      : [[-0.29, 0.021, 0.062, 0, 0.055], [-0.2, 0.022, 0.054, 0, 0.044], [-0.08, 0.02, 0.032, 0, 0.02], [0.0, 0.019, 0.024, 0, 0.008], [0.08, 0.023, 0.034, 0, 0.006], [0.2, 0.022, 0.028, 0, 0.01], [W, 0.016, 0.018, 0, 0.008]], 8, Q);
    figTube(mb, P.IRON, O, [0, 0.022, 0], [[0.06, 0.015, 0.015], [0.3, 0.013, 0.013], [B, 0.0095, 0.0095]], 7, Q);
    figTube(mb, P.IRON, O, O, [[-0.297, 0.021, 0.062, 0, 0.055], [-0.288, 0.0215, 0.0625, 0, 0.055]], 8, Q); // butt plate
    figBox(mb, P.IRON, O, 0.0, -0.042, 0.035, 0.01, 0.006, 0.09); figBox(mb, P.IRON, O, 0, -0.03, 0.03, 0.006, 0.025, 0.008); // trigger and guard
    figBox(mb, P.IRON, O, -0.022, 0.012, 0.1, 0.012, 0.04, 0.09); // lock or breech block, on the right
    figBox(mb, P.IRON, O, 0, 0.044, 0.24, 0.014, 0.014, 0.03); figBox(mb, P.IRON, O, 0, 0.037, B - 0.02, 0.005, 0.012, 0.014); // sights
    for (const z of jez ? [0.35, 0.55, 0.75, 0.95] : carbine ? [0.4] : [0.36, 0.62]) figTube(mb, P.IRON, O, [0, 0.006, 0], [[z, 0.022, 0.032], [z + 0.018, 0.021, 0.031]], 8, Q);
    // sling
    figBox(mb, P.GRIP, O, 0, -0.045, 0.22, 0.004, 0.006, 0.42, 0.03);
  } else {
    figBox(mb, P.WOOD, O, 0, -0.045, -0.19, 0.045, 0.11, 0.2); figBox(mb, P.WOOD, O, 0, -0.008, W / 2 - 0.05, 0.045, 0.055, W + 0.1);
    figBox(mb, P.IRON, O, 0, 0.022, B / 2 + 0.03, 0.026, 0.026, B - 0.06);
  }
  figBox(mb, P.ROD, O, 0, -0.018, B * 0.55, 0.008, 0.008, B * 0.8);
  if (bayonet) { figBox(mb, P.IRON, O, -0.014, 0.022, B, 0.03, 0.03, 0.05); figBox(mb, P.STEEL, O, -0.022, 0.018, B + 0.27, 0.012, 0.02, 0.5); }
}

/** level of detail: 0 close to (rounded, ~4,700–5,800 triangles), 1 middle distance (boxes, ~456), 2 far off and in the
 *  shadow map (~80) */
export type Lod = 0 | 1 | 2;
export function buildFigure(def: UnitTypeDef, kind: FigureKind, lod: Lod = 1): MeshBuilder {
  return lod === 0 ? buildNear(def, kind) : lod === 2 ? buildFar(def, kind) : buildMid(def, kind);
}


/** a far-off man: the fewest boxes that keep his outline, colours and movement (hidden ends of boxes left out) */
function buildFar(def: UnitTypeDef, kind: FigureKind): MeshBuilder {
  const mb = new MeshBuilder(10), long = longShirt(def), hat = hatOf(def);
  for (const [part, x] of [[PART.LLEG, -0.11], [PART.RLEG, 0.11]] as const) figBox(mb, part, [x, HIP, 0], x, 0.45, 0.01, 0.15, 0.9, 0.18, 0, false);
  figBox(mb, PART.BODY, O, 0, long ? 1.03 : 1.17, 0, 0.45, long ? 0.98 : 0.72, 0.27);
  const kit = kitOf(def, kind);
  if (kilted(def)) figBox(mb, PART.KILT, O, 0, 0.7, 0, 0.47, 0.3, 0.31, 0, false);
  if (kit) figBox(mb, kit.belt, O, 0, 0.95, 0, 0.47, 0.07, 0.29, 0, false);
  figBox(mb, PART.SKIN, O, 0, 1.64, 0, 0.2, 0.24, 0.23, 0, false);
  const [w, h] = hat === 'pith' ? [0.25, 0.17] : hat === 'turban' ? [0.29, 0.2] : hat === 'kilmarnock' ? [0.22, 0.1] : [0.24, 0.24];
  figBox(mb, H, O, 0, 1.745 + h / 2, 0, w, h, w + 0.03);
  for (const x of [-0.25, 0.25]) figBox(mb, PART.ARMS, [x, SHO, 0], x, 1.155, 0, 0.11, 0.6, 0.12, 0, false);
  addArms(mb, def, kind, 2);
  return mb;
}

/** the tunic's rings, and its half-width and half-depth at a height (the belts are laid on it) */
const TUNIC: Ring[] = [[0.9, 0.21, 0.135], [0.98, 0.205, 0.132], [1.12, 0.212, 0.135], [1.28, 0.228, 0.145], [1.39, 0.232, 0.138], [1.45, 0.205, 0.122], [1.495, 0.145, 0.1], [1.535, 0.082, 0.083]];
function girthAt(y: number): [number, number] {
  let i = 0; while (i < TUNIC.length - 2 && TUNIC[i + 1][0] < y) i++;
  const a = TUNIC[i], b = TUNIC[i + 1], k = Math.max(0, Math.min(1, (y - a[0]) / (b[0] - a[0])));
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
/** a strap over one shoulder and down to the other hip, front and back, lying on the tunic */
function strap(mb: MeshBuilder, part: number, side: number, w: number, lift = 0.008) {
  const N = 20, base = mb.count;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2, x = Math.cos(a), z = Math.sin(a), y = 1.2 + 0.25 * x * side;
    for (const e of [-1, 1]) {
      const yy = y + e * w / 2, [rx, rz] = girthAt(yy), nl = Math.hypot(x * rz, z * rx);
      mb.vertex(x * (rx + lift), yy, z * (rz + lift), x * rz / nl, 0, z * rx / nl, part, 0, 0, 0);
    }
  }
  for (let i = 0; i < N; i++) { const b = base + i * 2; mb.tri(b, b + 1, b + 2); mb.tri(b + 2, b + 1, b + 3); }
}

/** a belt of width w up the chest at x, over the shoulder and down the back, lying on the tunic */
function brace(mb: MeshBuilder, part: number, x: number, w: number, lift: number) {
  const ys = [0.95, 1.05, 1.15, 1.25, 1.35, 1.43, 1.49], path = [...ys.map(y => [y, 1]), ...ys.slice().reverse().map(y => [y, -1])], base = mb.count;
  for (const [y, f] of path) for (const e of [-1, 1]) {
    const [rx, rz] = girthAt(y), xx = Math.min(Math.abs(x) + e * w / 2, rx * 0.97) * Math.sign(x), z = rz * Math.sqrt(1 - (xx / rx) ** 2) + lift, up = y > 1.4 ? 0.7 : 0;
    const nx = xx / (rx * rx), nz = z / (rz * rz), l = Math.hypot(nx, nz, up * 8) || 1;
    mb.vertex(xx, y + (y > 1.45 ? lift : 0), z * f, nx / l, up * 8 / l, nz * f / l, part, 0, 0, 0);
  }
  for (let i = 0; i < path.length - 1; i++) { const b = base + i * 2; for (const [p, q, r] of [[b, b + 1, b + 2], [b + 2, b + 1, b + 3]]) x > 0 ? mb.tri(p, q, r) : mb.tri(p, r, q); }
}

/** belts and kit of the British and Indian regulars. Each strap has a rim of shadow, so it reads against khaki */
function britishKit(mb: MeshBuilder, kit: Kit, kind: FigureKind, foot: boolean) {
  const { belt, pouch } = kit;
  // collar edge, buttoned front, pocket flaps
  figBox(mb, PART.SHADE, O, 0, 1.25, 0.139, 0.012, 0.5, 0.012);
  for (const y of [1.08, 1.17, 1.26, 1.35, 1.43]) figBall(mb, PART.METAL, O, [0.014, y, girthAt(y)[1] + 0.004], 0.009, 0.009, 0.006, 6, 4);
  // waist belt with its plate
  figTube(mb, PART.SHADE, O, O, [[0.915, 0.215, 0.143], [0.99, 0.213, 0.141]], 16);
  figTube(mb, belt, O, O, [[0.925, 0.221, 0.149], [0.98, 0.219, 0.147]], 16);
  figBox(mb, PART.METAL, O, 0, 0.952, 0.152, 0.055, 0.05, 0.012);
  if (kit.braces) for (const x of [-0.105, 0.105]) { brace(mb, PART.SHADE, x, 0.056, 0.006); brace(mb, belt, x, 0.046, 0.012); }
  else { const sd = kind === 'officer' || kind === 'bearer' ? -1 : 1; strap(mb, PART.SHADE, sd, 0.075, 0.006); strap(mb, belt, sd, 0.055, 0.012); }
  if (kind === 'officer' || kind === 'bearer' || gunner(kind)) return;
  // ball pouches either side of the plate, with their flaps
  for (const x of [-0.105, 0.105]) { figBox(mb, pouch, O, x, 0.945, 0.158, 0.1, 0.095, 0.06); figBox(mb, pouch, O, x, 0.988, 0.161, 0.108, 0.02, 0.07); figBox(mb, PART.METAL, O, x, 0.955, 0.19, 0.012, 0.018, 0.008); }
  if (!foot) return;
  // haversack on the left hip and its canvas sling; wooden water bottle on the right; rolled greatcoat and mess tin behind
  if (kit.braces) { strap(mb, PART.SHADE, -1, 0.044, 0.014); strap(mb, PART.CANVAS, -1, 0.03, 0.018); }
  figBox(mb, PART.CANVAS, O, 0.245, 0.83, -0.02, 0.06, 0.2, 0.21); figBox(mb, PART.SHADE, O, 0.279, 0.875, -0.02, 0.006, 0.012, 0.21);
  figBall(mb, PART.LEATHER, O, [-0.24, 0.85, -0.06], 0.04, 0.08, 0.075, 8, 5);
  figBall(mb, PART.GREY, O, [0, 1.33, -0.2], 0.2, 0.062, 0.062, 10, 8);
  for (const x of [-0.1, 0.1]) figTube(mb, belt, O, [x, 1.33, -0.2], [[-0.066, 0.012, 0.03], [-0.03, 0.012, 0.062], [0.03, 0.012, 0.062], [0.066, 0.012, 0.03]], 8);
  if (kit.braces) figTube(mb, PART.BLACK, O, [0, 1.16, -0.175], [[0, 0.085, 0.045], [0.09, 0.085, 0.045]], 10);
}

/** the head: an oval pushed in at the eyes and temples and out at brow, cheekbones, lips and chin */
function buildHead(mb: MeshBuilder) {
  const rows: Ring[] = [[1.522, 0.026, 0.024, 0, 0.05], [1.532, 0.042, 0.044, 0, 0.042], [1.55, 0.057, 0.066, 0, 0.03], [1.57, 0.067, 0.081, 0, 0.018], [1.588, 0.0735, 0.0885, 0, 0.0125], [1.605, 0.078, 0.0935, 0, 0.0085], [1.625, 0.082, 0.098, 0, 0.005], [1.645, 0.085, 0.101, 0, 0.003], [1.662, 0.0865, 0.103, 0, 0.001], [1.678, 0.0875, 0.1045], [1.695, 0.0885, 0.1065], [1.72, 0.0885, 0.107], [1.76, 0.083, 0.1], [1.8, 0.06, 0.075], [1.82, 0.02, 0.03]];
  const seg = 24, base = mb.count, bump = (v: number, c: number, w: number) => Math.exp(-(((v - c) / w) ** 2));
  const at = (j: number, i: number): [number, number, number] => {
    const [y, rx, rz, , dz = 0] = rows[j], th = i / seg * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
    let x = c * rx, z = s * rz + dz; const f = Math.max(0, s), ax = Math.abs(x);
    z += f * (-0.0125 * bump(y, 1.664, 0.012) * bump(ax, 0.035, 0.017) + 0.0045 * bump(y, 1.692, 0.01) * bump(ax, 0.03, 0.03)
      + 0.005 * bump(y, 1.638, 0.014) * bump(ax, 0.05, 0.016) - 0.005 * bump(y, 1.605, 0.016) * bump(ax, 0.052, 0.014)
      + 0.005 * bump(y, 1.59, 0.013) * bump(ax, 0, 0.022) + 0.006 * bump(y, 1.546, 0.013) * bump(ax, 0, 0.02));
    x *= 1 + 0.05 * bump(y, 1.638, 0.02) * bump(s, 0.55, 0.3) - 0.04 * bump(y, 1.7, 0.03) * bump(s, 0.55, 0.3);
    return [x, y, z];
  };
  for (let j = 0; j < rows.length; j++) for (let i = 0; i < seg; i++) {
    const p = at(j, i), a = at(j, (i + 1) % seg), b = at(j, (i + seg - 1) % seg), u = at(Math.min(j + 1, rows.length - 1), i), d = at(Math.max(j - 1, 0), i);
    const e = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], g = [u[0] - d[0], u[1] - d[1], u[2] - d[2]];
    const n = [g[1] * e[2] - g[2] * e[1], g[2] * e[0] - g[0] * e[2], g[0] * e[1] - g[1] * e[0]], l = Math.hypot(...n) || 1;
    mb.vertex(...p, n[0] / l, n[1] / l, n[2] / l, PART.SKIN, 0, 0, 0);
  }
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < seg; i++) {
    const k = (i + 1) % seg, a = base + j * seg + i, b = base + j * seg + k;
    mb.tri(a, a + seg, b); mb.tri(b, a + seg, b + seg);
  }
}

/** a man seen close to: rounded limbs, body, head and headgear over the same joints as the box figure */
function buildNear(def: UnitTypeDef, kind: FigureKind): MeshBuilder {
  const mb = new MeshBuilder(10), Q = Math.PI / 2, long = longShirt(def), tribal = def.side === 'french' && def.discipline === 'irregular';
  // legs: loose cotton trousers for the tribesmen, closer cloth and a gathered ankle for the rest
  const kit = kitOf(def, kind), kilt = kilted(def);
  for (const [part, x] of [[PART.LLEG, -0.1], [PART.RLEG, 0.1]] as const) {
    const pv: [number, number, number] = [x < 0 ? -0.11 : 0.11, HIP, 0], k = tribal ? 1.18 : 1;
    if (kilt) {
      // bare knees, hose and white gaiters under the kilt
      figTube(mb, PART.KNEE, pv, [x, 0, 0], [[0.36, 0.058, 0.064, 0, -0.008], [0.44, 0.052, 0.058], [0.5, 0.058, 0.064, 0, 0.006], [0.58, 0.064, 0.07], [0.85, 0.09, 0.1]], 10);
      figTube(mb, part, pv, [x, 0, 0], [[0.2, 0.052, 0.06], [0.3, 0.068, 0.078, 0, -0.012], [0.385, 0.066, 0.073, 0, -0.008], [0.41, 0.064, 0.071, 0, -0.006]], 10);
      figTube(mb, PART.GAITER, pv, [x, 0, 0.004], [[0.06, 0.058, 0.07], [0.12, 0.054, 0.062], [0.22, 0.06, 0.068]], 10);
    } else figTube(mb, part, pv, [x, 0, 0], [[0.09, 0.05, 0.058], [0.16, 0.056 * k, 0.064 * k], [0.3, 0.068 * k, 0.078 * k, 0, -0.012], [0.42, 0.064 * k, 0.072 * k], [0.5, 0.066 * k, 0.074 * k, 0, 0.004], [0.58, 0.072 * k, 0.08 * k], [0.74, 0.086, 0.098], [0.95, 0.1, 0.115]], 10);
    // puttees wound from ankle to below the knee
    if (kit && !kilt) figTube(mb, PART.PUTTEE, pv, [x, 0, 0], [[0.085, 0.057, 0.064], [0.16, 0.061, 0.069], [0.3, 0.073, 0.083, 0, -0.012], [0.4, 0.07, 0.078, 0, -0.004], [0.42, 0.066, 0.074]], 10);
    figTube(mb, PART.BOOT, pv, [x, 0, 0], [[0, 0.055, 0.13, 0, 0.045], [0.035, 0.057, 0.132, 0, 0.045], [0.07, 0.052, 0.095, 0, 0.02], [0.13, 0.052, 0.06]], 10);
  }
  figTube(mb, PART.BODY, O, O, TUNIC, 14);
  // the skirt of the tunic, or the long shirt to the knee
  figTube(mb, PART.BODY, O, O, kilt ? [[0.84, 0.225, 0.156], [0.86, 0.224, 0.155], [0.95, 0.21, 0.138]] : long ? [[0.53, 0.25, 0.185], [0.56, 0.248, 0.183], [0.75, 0.228, 0.16], [0.95, 0.208, 0.136]] : [[0.75, 0.232, 0.165], [0.78, 0.23, 0.162], [0.95, 0.208, 0.136]], 14);
  if (kilt) {
    figTube(mb, PART.KILT, O, O, [[0.55, 0.245, 0.185], [0.57, 0.244, 0.184], [0.78, 0.222, 0.158], [0.9, 0.205, 0.135]], 16);
    figTube(mb, PART.CANVAS, O, [0, 0, 0.165], [[0.6, 0.02, 0.016, 0, 0.02], [0.66, 0.04, 0.022, 0, 0.012], [0.77, 0.042, 0.02], [0.8, 0.03, 0.014]], 8); // sporran
  }
  if (kit) britishKit(mb, kit, kind, def.category === 'infantry');
  else {
    figTube(mb, PART.BELT, O, O, [[0.93, 0.216, 0.143], [0.985, 0.214, 0.141]], 14);
    figBox(mb, PART.METAL, O, 0, 0.957, 0.146, 0.05, 0.045, 0.012);
    strap(mb, PART.BELT, 1, 0.055);
    if (kind !== 'officer' && !gunner(kind) && kind !== 'bearer') {
      for (const x of [-0.11, 0.11]) { figBox(mb, PART.BELT, O, x, 0.965, 0.15, 0.1, 0.09, 0.06); figBox(mb, PART.BELT, O, x, 1.0, 0.153, 0.108, 0.03, 0.068); }
      figBox(mb, PART.BELT, O, 0.24, 0.84, -0.02, 0.06, 0.18, 0.2);
      if (!tribal) { strap(mb, PART.BELT, -1, 0.04); figBall(mb, PART.DARK, O, [-0.24, 0.85, -0.06], 0.04, 0.085, 0.075, 8, 5); } // water bottle
    }
  }
  // neck and collar; the head with its brow, sockets, cheekbones and chin; nose, eyes under their lids, ears
  figTube(mb, PART.SKIN, O, O, [[1.48, 0.058, 0.062], [1.58, 0.052, 0.058, 0, -0.006]], 10);
  figTube(mb, PART.BODY, O, O, [[1.5, 0.08, 0.082], [1.545, 0.07, 0.074]], 12);
  buildHead(mb);
  const nose: [number, number, number, number][] = [[1.685, 0.0075, 0.093, 0.006], [1.66, 0.0085, 0.103, 0.009], [1.635, 0.011, 0.111, 0.013], [1.618, 0.0165, 0.109, 0.017], [1.606, 0.013, 0.1, 0.012]];
  figTube(mb, PART.SKIN, O, O, nose.map(([y, w, z, d]): Ring => [y, w, d, 0, z]).reverse(), 8);
  for (const x of [-0.034, 0.034]) {
    figBall(mb, PART.CANVAS, O, [x, 1.667, 0.0845], 0.0135, 0.0075, 0.0095, 8, 5);
    figBall(mb, PART.DARK, O, [x * 0.97, 1.667, 0.0905], 0.0062, 0.0062, 0.005, 6, 4);
    figPath(mb, PART.SKIN, O, [[x - 0.017, 1.671, 0.083, 0.004], [x, 1.6765, 0.0925, 0.0055], [x + 0.017, 1.671, 0.083, 0.004]], 5); // the upper lid
    figPath(mb, PART.HAIR, O, [[x * 0.45, 1.69, 0.1, 0.004], [x, 1.6965, 0.1005, 0.0055], [x * 1.6, 1.689, 0.087, 0.0025]], 5); // eyebrow
  }
  for (const x of [-1, 1]) figPath(mb, PART.SKIN, O, [[x * 0.088, 1.622, 0.008, 0.007], [x * 0.097, 1.64, -0.004, 0.011], [x * 0.1, 1.668, -0.012, 0.013], [x * 0.093, 1.682, -0.002, 0.008]], 6);
  // hair at the nape; moustache; full beard where worn
  figTube(mb, PART.HAIR, O, O, [[1.6, 0.068, 0.06, 0, -0.042], [1.66, 0.09, 0.08, 0, -0.034], [1.75, 0.094, 0.09, 0, -0.024]], 10);
  for (const x of [-0.021, 0.021]) figBall(mb, PART.HAIR, O, [x, 1.594, 0.106], 0.026, 0.009, 0.011, 6, 4);
  if (bearded(def)) figTube(mb, PART.HAIR, O, O, [[1.44, 0.014, 0.012, 0, 0.1], [1.48, 0.048, 0.034, 0, 0.088], [1.53, 0.074, 0.056, 0, 0.066], [1.575, 0.087, 0.078, 0, 0.034], [1.62, 0.09, 0.05, 0, 0.022]], 10);
  addHat(mb, hatOf(def), true);
  // arms: the sleeve set into the shoulder, fuller at the upper arm and below the elbow, narrowing to cuff and wrist;
  // the hand closed round what it holds
  for (const x of [-0.25, 0.25]) {
    const pv: [number, number, number] = [x, SHO, 0], k = tribal ? 1.14 : 1, i = x < 0 ? 1 : -1;
    figTube(mb, PART.ARMS, pv, [x, 0, 0], [[0.912, 0.036 * k, 0.04 * k], [0.918, 0.041 * k, 0.045 * k], [0.95, 0.041 * k, 0.045 * k], [0.957, 0.037 * k, 0.041 * k], [1.0, 0.041 * k, 0.045 * k], [1.07, 0.048 * k, 0.053 * k, 0, 0.003], [1.115, 0.046 * k, 0.053 * k, 0, -0.002],
      [1.15, 0.045 * k, 0.054 * k, 0, -0.006], [1.19, 0.048 * k, 0.055 * k, 0, -0.002], [1.27, 0.055 * k, 0.064 * k, 0, 0.002], [1.345, 0.059, 0.071], [1.405, 0.06, 0.075, 0.007 * i], [1.45, 0.054, 0.071, 0.022 * i], [1.48, 0.044, 0.06, 0.045 * i], [1.498, 0.03, 0.044, 0.07 * i], [1.505, 0.01, 0.01, 0.095 * i]], 12);
    figTube(mb, PART.SKIN, pv, [x, 0, 0], [[0.89, 0.021, 0.029], [0.925, 0.023, 0.03]], 8); // wrist
    figBall(mb, PART.SKIN, pv, [x - 0.014 * i, 0.872, 0.002], 0.019, 0.04, 0.041, 9, 6); // the palm and back of the hand
    for (let f = 0; f < 4; f++) {
      const z = 0.031 - f * 0.0205, r = f === 3 ? 0.0082 : 0.0098, q = f === 0 || f === 3 ? 0.9 : 1;
      figPath(mb, PART.SKIN, pv, [[x - 0.018 * i, 0.855, z, r], [x - 0.013 * i, 0.855 - 0.021 * q, z, r * 1.05], [x + 0.008 * i, 0.855 - 0.028 * q, z, r], [x + 0.026 * i, 0.855 - 0.012 * q, z, r * 0.95], [x + 0.022 * i, 0.868, z, r * 0.7]], 6);
    }
    figPath(mb, PART.SKIN, pv, [[x - 0.012 * i, 0.893, 0.028, 0.013], [x + 0.004 * i, 0.876, 0.046, 0.0115], [x + 0.024 * i, 0.862, 0.044, 0.009]], 6); // thumb
  }
  addArms(mb, def, kind, 0);
  return mb;
}

function buildMid(def: UnitTypeDef, kind: FigureKind): MeshBuilder {
  const mb = new MeshBuilder(10);
  const hipY = 0.9;
  const kit = kitOf(def, kind), kilt = kilted(def), belt = kit?.belt ?? PART.BELT, pouch = kit?.pouch ?? PART.BELT;
  // legs with boots/sandals moving with them
  for (const [part, x] of [[PART.LLEG, -0.11], [PART.RLEG, 0.11]] as [number, number][]) {
    // thigh and shin as separate boxes so the leg can bend at the knee (y 0.5, KNEE_Y in the shader)
    figBox(mb, kilt ? PART.KNEE : part, [x, hipY, 0], x, 0.705, 0, 0.14, 0.41, 0.17);
    figBox(mb, kit && !kilt ? PART.PUTTEE : part, [x, hipY, 0], x, 0.295, 0, 0.14, 0.41, 0.17);
    figBox(mb, kilt ? PART.GAITER : kit ? PART.PUTTEE : part, [x, hipY, 0], x, 0.14, 0.01, 0.15, 0.1, 0.18);
  }
  figBox(mb, PART.BOOT, [-0.11, hipY, 0], -0.11, 0.05, 0.04, 0.15, 0.1, 0.26);
  figBox(mb, PART.BOOT, [0.11, hipY, 0], 0.11, 0.05, 0.04, 0.15, 0.1, 0.26);
  // body: tunic with collar; long shirt (kameez) to the knee for tribesmen
  figBox(mb, PART.BODY, [0, 0, 0], 0, 1.2, 0, 0.44, 0.62, 0.26);
  figBox(mb, PART.BODY, [0, 0, 0], 0, 1.5, 0, 0.3, 0.06, 0.24);
  if (longShirt(def)) figBox(mb, PART.BODY, [0, 0, 0], 0, 0.72, 0, 0.46, 0.36, 0.28);
  else figBox(mb, PART.BODY, [0, 0, 0], 0, 0.86, 0, 0.46, 0.1, 0.28);
  if (kilt) figBox(mb, PART.KILT, [0, 0, 0], 0, 0.69, 0, 0.47, 0.28, 0.32);
  figBox(mb, belt, [0, 0, 0], 0, 0.93, 0, 0.47, 0.07, 0.29);
  if (kind !== 'officer' && !gunner(kind) && kind !== 'bearer') {
    // cross belt, ammunition pouches at the front, haversack on the left hip
    if (kit?.braces) for (const x of [-0.11, 0.11]) figBox(mb, belt, [0, 0, 0], x, 1.22, 0, 0.055, 0.63, 0.285);
    else figBox(mb, belt, [0, 0, 0], 0.02, 1.22, 0, 0.07, 0.6, 0.285);
    if (kit && def.category === 'infantry') figBox(mb, PART.GREY, [0, 0, 0], 0, 1.33, -0.2, 0.38, 0.12, 0.12);
    figBox(mb, pouch, [0, 0, 0], -0.12, 0.99, 0.15, 0.11, 0.09, 0.06);
    figBox(mb, pouch, [0, 0, 0], 0.12, 0.99, 0.15, 0.11, 0.09, 0.06);
    figBox(mb, kit ? PART.CANVAS : PART.BELT, [0, 0, 0], 0.26, 0.88, -0.02, 0.06, 0.16, 0.18);
  } else {
    figBox(mb, belt, [0, 0, 0], -0.02, 1.22, 0.135, 0.06, 0.6, 0.02);
  }
  // head: face with eyes and nose, ears; beard where worn
  figBox(mb, PART.SKIN, [0, 0, 0], 0, 1.64, 0, 0.2, 0.23, 0.22);
  figBox(mb, PART.SKIN, [0, 0, 0], 0, 1.62, 0.12, 0.03, 0.05, 0.03);
  figBox(mb, PART.DARK, [0, 0, 0], -0.05, 1.67, 0.112, 0.035, 0.02, 0.01);
  figBox(mb, PART.DARK, [0, 0, 0], 0.05, 1.67, 0.112, 0.035, 0.02, 0.01);
  figBox(mb, PART.SKIN, [0, 0, 0], -0.11, 1.64, 0, 0.03, 0.06, 0.05);
  figBox(mb, PART.SKIN, [0, 0, 0], 0.11, 1.64, 0, 0.03, 0.06, 0.05);
  if (bearded(def)) figBox(mb, PART.HAIR, [0, 0, 0], 0, 1.555, 0.07, 0.19, 0.1, 0.1);
  else figBox(mb, PART.HAIR, [0, 0, 0], 0, 1.6, 0.112, 0.08, 0.015, 0.01); // moustache
  addHat(mb, hatOf(def));
  // arms with cuffs and hands
  for (const x of [-0.25, 0.25]) {
    // upper arm and forearm apart, so the elbow can bend
    figBox(mb, PART.ARMS, [x, SHO, 0], x, 1.31, 0, 0.12, 0.33, 0.13);
    figBox(mb, PART.ARMS, [x, SHO, 0], x, 1.035, 0, 0.1, 0.22, 0.11);
    figBox(mb, PART.SKIN, [x, SHO, 0], x, 0.875, 0.01, 0.07, 0.09, 0.08);
  }
  addArms(mb, def, kind, 1);
  return mb;
}
