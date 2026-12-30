// How the men hold themselves and their weapons. Each pose says where the weapon is, where each hand goes and how
// the body stands; FIG_VS puts the hands there by bending shoulder and elbow, and blends from one pose to the next.
// Axes: the man faces +z, y is up, and his RIGHT hand is at −x. Heights are for a man standing at 1× (shoulder 1.43 m,
// longest reach 0.555 m); a kneeling pose is given before the body drops.
type V3 = [number, number, number];

export const POSE = {
  STAND: 0, WALK: 1, RUN: 2, AIM: 3, KNEEL: 4, KNEEL_AIM: 5, DEAD: 6, RIDE: 7, MELEE: 8, RIDE_CHARGE: 9, READY: 10,
  CHARGE: 12, LOAD: 13, KNEEL_LOAD: 14, EASY: 15, RIDE_CUT: 16,
};
/** the other end of a repeated movement: thrust, cut, hand to the pouch, ramrod drawn up */
export const POSE_ALT: Record<number, number> = { [POSE.MELEE]: 17, [POSE.LOAD]: 18, [POSE.KNEEL_LOAD]: 19, [POSE.RIDE_CUT]: 20 };
export const POSES = 21, POSE_ROWS = 9;

/** what is in his hands. `horse` (0) is for animals and guns, which do not use the table */
export type Hold = 'rifle' | 'musket' | 'jezail' | 'sword' | 'sabre' | 'lance' | 'crew' | 'bearer' | 'staff' | 'staffLow' | 'shell';

export interface Pose {
  /** the weapon's grip, the way it points, and the way its upper side (sights, back of a blade) faces */
  at: V3; dir: V3; up: V3;
  /** where along the weapon each hand holds it, or a place in the air for a free hand */
  rh: number | V3; lh: number | V3;
  /** which way the elbows point */
  re?: V3; le?: V3;
  /** the shoulders turned to the right (left shoulder forward), a lean forward from the hips, the body lowered */
  twist?: number; lean?: number; drop?: number;
  /** left hip, left knee, right hip, right knee (a negative hip is a leg forward), and how far they swing in step */
  legs?: [number, number, number, number]; swing?: number;
  /** swing of a free arm; head laid over to the right, and bent forward */
  arm?: number; roll?: number; nod?: number;
  /** a shield on the left arm: 0 hanging at his side, facing out, 1 held up before him, facing the enemy */
  front?: number;
}

const SIDE_L: V3 = [0.29, 0.9, 0.03], SIDE_R: V3 = [-0.29, 0.9, 0.03], REINS: V3 = [0.06, 1.08, 0.3];
const KNEEL: Partial<Pose> = { drop: 0.42, legs: [-1.62, 1.62, 0.2, 1.35] };
const RIDING: Partial<Pose> = { legs: [-0.95, 1.0, -0.95, 1.0] };
const AIM_LEGS: [number, number, number, number] = [-0.24, 0.08, 0.24, 0.03];

const rifle = (): Record<number, Pose> => {
  // order arms: butt on the ground by the right foot, barrel to the rear, right hand near the upper band
  const stand: Pose = { at: [-0.3, 0.29, 0.12], dir: [0, 1, 0], up: [0, 0, -1], rh: 0.61, lh: SIDE_L };
  // butt in the right shoulder, right hand at the small of the stock, left hand under the fore-end, cheek to the stock
  const aim: Pose = { at: [-0.1, 1.53, 0.3], dir: [0, 0, 1], up: [0, 1, 0], rh: 0, lh: 0.25, re: [-0.9, -0.45, -0.1], le: [0.15, -1, 0], twist: 0.7, lean: 0.04, legs: AIM_LEGS, drop: 0.025, roll: 0.24, nod: 0.2 };
  const load: Pose = { at: [-0.12, 1.1, 0.16], dir: [0.3, 0.42, 0.86], up: [0, 0.9, -0.44], rh: [-0.1, 1.18, 0.27], lh: 0.25, twist: 0.35, nod: 0.3, legs: [-0.12, 0.05, 0.14, 0.03] };
  const pouch: Pose = { ...load, rh: [-0.14, 1.0, 0.22] };
  const guard: Pose = { at: [-0.15, 1.08, 0.08], dir: [0.08, 0.25, 0.96], up: [0, 0.96, -0.25], rh: 0, lh: 0.28, twist: 0.5, lean: 0.06, drop: 0.06, legs: [-0.4, 0.45, 0.4, 0.25] };
  const thrust: Pose = { at: [-0.1, 1.24, 0.3], dir: [0.03, 0.03, 1], up: [0, 1, 0], rh: 0, lh: 0.2, twist: 0.2, lean: 0.24, drop: 0.09, legs: [-0.62, 0.62, 0.5, 0.12] };
  const ride: Pose = { at: [-0.18, 1.18, 0.27], dir: [-0.1, 0.97, 0.2], up: [0, 0.2, -0.97], rh: 0, lh: REINS, ...RIDING };
  return {
    [POSE.STAND]: stand,
    // both hands folded over the upright rifle
    [POSE.EASY]: { at: [-0.04, 0.29, 0.25], dir: [0, 1, 0], up: [0, 0, -1], rh: 0.8, lh: 0.87, nod: 0.06, legs: [-0.06, 0.04, 0.08, 0.12] },
    // the slope, on the right shoulder
    [POSE.WALK]: { at: [-0.2, 1.27, 0.16], dir: [0, 0.83, -0.56], up: [0, 0.56, 0.83], rh: -0.1, lh: SIDE_L, arm: 0.2, swing: 0.45, lean: 0.03 },
    // at the trail
    [POSE.RUN]: { at: [-0.31, 0.92, -0.1], dir: [0.04, 0.12, 0.99], up: [0, 0.99, -0.12], rh: 0.18, lh: [0.27, 1.1, 0.22], arm: 0.26, swing: 0.8, lean: 0.16 },
    [POSE.CHARGE]: { at: [-0.15, 1.06, 0.06], dir: [0.08, 0.16, 0.98], up: [0, 0.98, -0.16], rh: 0, lh: 0.28, twist: 0.5, lean: 0.2, swing: 0.85 },
    [POSE.READY]: { at: [-0.16, 1.08, 0.16], dir: [0.35, 0.8, 0.45], up: [0, 0.5, -0.87], rh: 0, lh: 0.28, twist: 0.25, legs: [-0.1, 0.04, 0.12, 0.03] },
    [POSE.AIM]: aim, [POSE.KNEEL_AIM]: { ...aim, ...KNEEL, lean: 0.08 },
    [POSE.KNEEL]: { at: [-0.16, 1.1, 0.14], dir: [0.25, 0.75, 0.6], up: [0, 0.62, -0.78], rh: 0, lh: 0.28, twist: 0.3, ...KNEEL },
    [POSE.LOAD]: load, 18: pouch, [POSE.KNEEL_LOAD]: { ...load, ...KNEEL }, 19: { ...pouch, ...KNEEL },
    [POSE.MELEE]: guard, 17: thrust,
    [POSE.DEAD]: { at: [-0.46, 1.1, -0.11], dir: [0.2, 0.97, 0], up: [1, 0, 0], rh: [-0.46, 1.1, -0.06], lh: [0.55, 1.7, -0.06], re: [-1, 0, 0], le: [1, 0, 0], legs: [-0.12, 0.3, 0.06, 0.1], roll: 0.25 },
    [POSE.RIDE]: ride, [POSE.RIDE_CHARGE]: ride, [POSE.RIDE_CUT]: ride, 20: ride,
  };
};

/** muzzle-loaders: loaded with the butt on the ground, the ramrod worked from above */
const musket = (): Record<number, Pose> => {
  const p = rifle();
  const load: Pose = { at: [0.02, 0.29, 0.3], dir: [0, 1, -0.05], up: [0, 0, 1], rh: [0, 1.3, 0.28], lh: 0.75, nod: 0.25 };
  const low: Pose = { at: [-0.08, 0.71, 0.36], dir: [0, 0.99, -0.1], up: [0, 0.1, 1], rh: [-0.08, 1.68, 0.27], lh: 0.45, twist: 0.2, ...KNEEL };
  return { ...p, [POSE.LOAD]: load, 18: { ...load, rh: [-0.03, 1.72, 0.26] }, [POSE.KNEEL_LOAD]: low, 19: { ...low, rh: [-0.1, 1.83, 0.26] } };
};

/** tribesmen: the long gun carried over the shoulder, or cradled across the body */
const jezail = (): Record<number, Pose> => ({
  ...musket(),
// butt forward in the hand, the long barrel lying back over the shoulder, flatter than a soldier's slope
  [POSE.WALK]: { at: [-0.215, 1.28, 0.33], dir: [0.02, 0.62, -0.78], up: [0, 0.78, 0.62], rh: -0.06, lh: SIDE_L, arm: 0.2, swing: 0.45, lean: 0.05 },
  // at a run, in both hands across the body
  [POSE.RUN]: { at: [-0.2, 1.05, 0.2], dir: [0.62, 0.72, 0.3], up: [-0.6, 0.65, -0.3], rh: 0, lh: 0.4, arm: 0, swing: 0.8, lean: 0.16 },
  [POSE.EASY]: { at: [-0.17, 1.02, 0.17], dir: [0.72, 0.62, 0.1], up: [-0.5, 0.65, -0.4], rh: 0, lh: 0.42, legs: [-0.06, 0.04, 0.08, 0.14] },
});

/** a sword: an officer's or trooper's sabre, or a tulwar with the shield on the left arm */
const blade = (shield: boolean): Record<number, Pose> => {
  const L: V3 = shield ? [0.31, 1.02, 0.2] : SIDE_L, guardL: V3 = shield ? [0.1, 1.24, 0.36] : [0.3, 1.15, 0.12], le: V3 = shield ? [1, -0.5, -0.2] : [0.5, -0.6, -0.5];
  // carried upright before the right shoulder, clear of the arm, edge to the front
  const stand: Pose = { at: [-0.35, 1.02, 0.24], dir: [-0.06, 0.99, 0.1], up: [0, 0.1, -0.99], rh: 0, lh: L, le, re: [-0.5, -0.5, -0.7], front: 0.35 };
  // held low, the point forward and down
  const low: Pose = { ...stand, at: [-0.33, 0.93, 0.18], dir: [-0.06, -0.3, 0.95], up: [0, 0.95, 0.3] };
  const raised: Pose = { at: [-0.4, 1.78, 0.06], dir: [0.1, 0.85, -0.5], up: [0, -0.5, -0.85], rh: 0, lh: guardL, le, front: 1, re: [-1, 0, -0.2], twist: -0.25, drop: 0.05, legs: [-0.35, 0.35, 0.38, 0.2] };
  const cut: Pose = { ...raised, at: [-0.06, 1.12, 0.44], dir: [0.3, -0.15, 0.94], up: [-0.3, 0.93, 0.2], twist: -0.55, lean: 0.26, drop: 0.09, legs: [0.4, 0.15, -0.55, 0.55] };
  const ride: Pose = { ...stand, at: [-0.33, 1.12, 0.26], front: 0.1, lh: REINS, le: undefined, ...RIDING };
  const up: Pose = { ...raised, front: 0.25, lh: REINS, le: undefined, twist: -0.1, drop: 0, ...RIDING };
  return {
    [POSE.STAND]: stand,
    // both hands on the hilt, point down before him (a swordsman with a shield keeps his arm in it)
    [POSE.EASY]: shield ? { ...low, legs: [-0.05, 0.03, 0.09, 0.14] } : { at: [0, 1.04, 0.25], dir: [0, -1, 0.04], up: [0, 0, 1], rh: 0, lh: -0.05, legs: [-0.05, 0.03, 0.06, 0.04] },
    [POSE.WALK]: { ...(shield ? low : stand), arm: shield ? 0.05 : 0.2, swing: 0.45, lean: 0.03 },
    [POSE.RUN]: { ...stand, at: [-0.34, 1.12, 0.28], dir: [-0.1, 0.78, 0.62], up: [0, 0.62, -0.78], lh: shield ? [0.2, 1.15, 0.32] : [0.27, 1.1, 0.22], front: 0.8, arm: shield ? 0.06 : 0.26, swing: 0.8, lean: 0.16 },
    [POSE.CHARGE]: { ...raised, legs: [0, 0, 0, 0], drop: 0, swing: 0.85, lean: 0.2 },
    [POSE.READY]: stand,
    // pointing out the mark to his men
    [POSE.AIM]: { ...stand, at: [-0.3, 1.66, 0.36], dir: [0, 0.3, 0.95], up: [0, 0.95, -0.3], twist: -0.25, legs: AIM_LEGS },
    [POSE.KNEEL]: { ...stand, ...KNEEL }, [POSE.KNEEL_AIM]: { ...stand, ...KNEEL }, [POSE.LOAD]: stand, 18: stand,
    [POSE.KNEEL_LOAD]: { ...stand, ...KNEEL }, 19: { ...stand, ...KNEEL },
    [POSE.MELEE]: raised, 17: cut,
    [POSE.DEAD]: { ...rifle()[POSE.DEAD], at: [-0.5, 1.2, -0.11] },
    [POSE.RIDE]: ride, [POSE.RIDE_CHARGE]: { ...up, at: [-0.3, 1.5, 0.44], dir: [0, 0.12, 0.99], up: [0, 0.99, -0.12], lean: 0.2 },
    [POSE.RIDE_CUT]: up, 20: { ...up, at: [-0.46, 1.14, 0.34], dir: [-0.35, -0.4, 0.84], up: [-0.2, 0.9, 0.35], lean: 0.15 },
  };
};

const lance = (): Record<number, Pose> => {
  const b = blade(false);
  // upright, its butt in the bucket at the stirrup; levelled under the arm for the charge
  const ride: Pose = { at: [-0.3, 1.16, 0.24], dir: [0, 1, -0.03], up: [0, 0.03, 1], rh: 0, lh: REINS, ...RIDING };
  const level: Pose = { at: [-0.3, 1.1, 0.12], dir: [0.03, -0.03, 1], up: [0, 1, 0], rh: 0, lh: REINS, lean: 0.2, re: [-0.5, 0.1, -1], ...RIDING };
  const foot: Pose = { ...ride, at: [-0.31, 1.02, 0.14], lh: SIDE_L, legs: [0, 0, 0, 0] };
  return {
    ...b, [POSE.STAND]: foot, [POSE.EASY]: foot, [POSE.READY]: foot, [POSE.WALK]: { ...foot, arm: 0.2, swing: 0.45 }, [POSE.RUN]: { ...foot, arm: 0.26, swing: 0.8 },
    [POSE.RIDE]: ride, [POSE.RIDE_CHARGE]: level, [POSE.RIDE_CUT]: { ...level, at: [-0.3, 1.2, 0] }, 20: { ...level, at: [-0.26, 1.24, 0.42] },
  };
};

/** gunners, drivers and bearers: nothing in their hands */
const crew = (): Record<number, Pose> => {
  const none = { at: [0, 0, 0] as V3, dir: [0, 0, 1] as V3, up: [0, 1, 0] as V3 };
  const stand: Pose = { ...none, rh: SIDE_R, lh: SIDE_L };
  const fists: Pose = { ...none, rh: [-0.2, 1.25, 0.25], lh: [0.14, 1.3, 0.36], twist: 0.4, legs: [-0.35, 0.35, 0.38, 0.2] };
  const serve: Pose = { ...none, rh: [-0.13, 1.12, 0.36], lh: [0.13, 1.12, 0.36], lean: 0.1 };
  const all: Record<number, Pose> = {};
  for (let i = 0; i < POSES; i++) all[i] = stand;
  return {
    ...all, [POSE.EASY]: { ...stand, rh: [-0.05, 1.03, 0.2], lh: [0.03, 1.04, 0.22] },
    [POSE.WALK]: { ...stand, arm: 0.2, swing: 0.45, lean: 0.03 }, [POSE.RUN]: { ...stand, rh: [-0.27, 1.1, 0.2], lh: [0.27, 1.1, 0.2], arm: 0.26, swing: 0.8, lean: 0.16 },
    [POSE.CHARGE]: { ...fists, legs: [0, 0, 0, 0], swing: 0.85 }, [POSE.KNEEL]: { ...stand, ...KNEEL }, [POSE.KNEEL_LOAD]: { ...stand, ...KNEEL }, 19: { ...stand, ...KNEEL },
    [POSE.LOAD]: serve, 18: { ...serve, rh: [-0.13, 1.3, 0.42], lh: [0.13, 1.3, 0.42] },
    // 11: a load carried between two or four men, at arm's length
    11: { ...none, rh: [-0.19, 0.98, 0.3], lh: [0.19, 0.98, 0.3], swing: 0.4, arm: 0, lean: 0.12 },
    // 20: at one end of a litter, a pole in each hand (gunners and bearers never cut from the saddle, so the row is free)
    20: { ...none, rh: [-0.29, 0.89, 0], lh: [0.29, 0.89, 0], swing: 0.4, arm: 0, lean: 0.05 },
    // serving the gun: bent over the breech to lay it; the lanyard pulled; hands over the ears
    [POSE.READY]: { ...none, rh: [-0.12, 1.02, 0.5], lh: [0.12, 1.06, 0.5], lean: 0.6, nod: -0.25, legs: [-0.3, 0.3, 0.25, 0.1], drop: 0.04 },
    [POSE.AIM]: { ...none, rh: [-0.62, 1.2, -0.12], lh: [0.24, 1.0, 0.16], twist: -0.5, lean: -0.05, legs: [-0.3, 0.1, 0.35, 0.05], drop: 0.03 },
    [POSE.KNEEL_AIM]: { ...none, rh: [-0.13, 1.6, 0.04], lh: [0.13, 1.6, 0.04], re: [-1, -0.1, 0.1], le: [1, -0.1, 0.1], lean: 0.15, nod: 0.3 },
    [POSE.MELEE]: fists, 17: { ...fists, rh: [-0.05, 1.35, 0.42], twist: -0.3 },
    [POSE.RIDE]: { ...stand, rh: [-0.05, 1.06, 0.3], lh: REINS, ...RIDING }, [POSE.RIDE_CHARGE]: { ...stand, rh: [-0.05, 1.06, 0.3], lh: REINS, ...RIDING }, [POSE.RIDE_CUT]: { ...stand, lh: REINS, ...RIDING },
    [POSE.DEAD]: { ...rifle()[POSE.DEAD], ...none },
  };
};

/** the rammer, at the right of the muzzle and facing across it, so the bore runs along his right hand: the staff goes in
 *  and out (low: at a mountain gun, on one knee) */
const staff = (low: boolean): Record<number, Pose> => {
  const c = crew(), upright: Pose = { at: [-0.36, 1.14, 0.16], dir: [0, 1, 0], up: [0, 0, -1], rh: 0, lh: SIDE_L }, h = low ? 1.06 : 0.99, z = 0.47;
  const bent: Partial<Pose> = low ? { ...KNEEL, lean: 0.25, nod: 0.1 } : { lean: 0.4, nod: 0.05, drop: 0.02 };
  const out: Pose = { at: [0.98, h, z], dir: [-1, 0, 0], up: [0, 1, 0], rh: 1.0, lh: 0.62, ...bent, legs: low ? KNEEL.legs : [-0.1, 0.1, 0.2, 0.05], twist: -0.15 };
  const home: Pose = { ...out, at: [-0.42, h, z], rh: -0.12, lh: -0.56, twist: -0.05 };
  for (const k of Object.keys(c)) c[+k] = { ...c[+k], ...upright, lh: c[+k].lh };
  return { ...c, [POSE.EASY]: { ...upright, lh: [-0.2, 1.2, 0.2] }, [POSE.WALK]: { ...upright, arm: 0.2, swing: 0.45 }, [POSE.RUN]: { ...upright, swing: 0.8, lean: 0.12 }, [POSE.LOAD]: out, 18: home, [POSE.DEAD]: { ...rifle()[POSE.DEAD] } };
};
/** a shell, or a cartridge in its bag, carried in both hands and held to the muzzle or breech */
const shell = (): Record<number, Pose> => {
  const c = crew(), carry: Partial<Pose> = { at: [0, 1.12, 0.3], dir: [0, 1, 0], up: [0, 0, 1], rh: [-0.09, 1.08, 0.31], lh: [0.09, 1.08, 0.31], twist: 0 };
  for (const k of Object.keys(c)) if (+k !== POSE.DEAD) c[+k] = { ...c[+k], ...carry, arm: 0 };
  c[POSE.LOAD] = { ...c[POSE.LOAD], at: [0.02, 1.02, 0.42], dir: [1, 0, 0], up: [0, 1, 0], rh: [-0.09, 1.02, 0.42], lh: [0.09, 1.02, 0.42], lean: 0.3 }; c[18] = { ...c[POSE.LOAD], at: [0.02, 1.0, 0.5], rh: [-0.09, 1.02, 0.52], lh: [0.09, 1.02, 0.52], lean: 0.45 };
  return c;
};

/** the standard bearer: his left hand on the pole, planted beside him; a sword in the right */
const bearer = (): Record<number, Pose> => {
  const b = blade(false), pole: V3 = [0.31, 1.18, 0.02];
  for (const k of Object.keys(b)) if (+k !== POSE.DEAD) b[+k] = { ...b[+k], lh: pole, le: [0.8, -0.6, -0.3], arm: 0, twist: 0 };
  b[POSE.EASY] = { ...b[POSE.STAND] };
  return b;
};

export const POSE_TABLES: Record<Hold, Record<number, Pose>> = {
  rifle: rifle(), musket: musket(), jezail: jezail(), sword: blade(true), sabre: blade(false), lance: lance(), crew: crew(), bearer: bearer(), staff: staff(false), staffLow: staff(true), shell: shell(),
};

const packed = new Map<Hold, Float32Array>();
/** a table as FIG_VS reads it: POSES × POSE_ROWS vec4s */
export function poseData(hold: Hold): Float32Array {
  let d = packed.get(hold);
  if (d) return d;
  d = new Float32Array(POSES * POSE_ROWS * 4);
  const t = POSE_TABLES[hold], unit = (v: V3) => { const l = Math.hypot(...v) || 1; return v.map(q => q / l); };
  for (let i = 0; i < POSES; i++) {
    const p = t[i] ?? t[POSE.STAND], free = (h: number | V3): h is V3 => typeof h !== 'number';
    const legs = p.legs ?? [0, 0, 0, 0];
    d.set([
      ...p.at, free(p.rh) ? 0 : p.rh, ...unit(p.dir), free(p.lh) ? p.front ?? 0 : p.lh, ...unit(p.up), p.drop ?? 0,
      ...(free(p.rh) ? p.rh : [0, 0, 0]), free(p.rh) ? 1 : 0, ...(free(p.lh) ? p.lh : [0, 0, 0]), free(p.lh) ? 1 : 0,
      ...unit(p.re ?? [-0.6, -0.6, -0.5]), p.twist ?? 0, ...unit(p.le ?? [0.6, -0.6, -0.5]), p.lean ?? 0,
      ...legs, p.roll ?? 0, p.nod ?? 0, p.swing ?? 0, p.arm ?? 0,
    ], i * POSE_ROWS * 4);
  }
  packed.set(hold, d);
  return d;
}
