// Formation layouts: slot offsets in the unit's local frame (lx right, lz forward; front rank at lz=0).
import type { FormationType, Category } from '../data/units';

export interface Slot { lx: number; lz: number; yaw: number; }

export interface FormationProps {
  /** multiplier on incoming-fire casualty chance (target density / depth) */
  exposure: number;
  /** fraction of men able to bring fire to bear to the front */
  fireFraction: number;
  /** firing arc half-angle (radians) */
  arc: number;
  /** movement speed multiplier */
  speed: number;
  /** vulnerability to cavalry impact (front) */
  cavVuln: number;
  /** can deliver controlled volleys */
  volley: boolean;
  /** cohesion recovery multiplier */
  cohesion: number;
}

/**
 * A square against a rush (owner, 2026-12-23: it broke far more often than a line). Inside `range` the face
 * attacked is joined by the oblique fire of the flank faces (`fireFraction` of the whole company, else 0.3), and in
 * close combat the all-round wall of bayonets is harder to break into than a line (interpretation).
 */
export const SQUARE_CLOSE = { range: 250, fireFraction: 0.6, defence: 1.5, steady: 6 };

/**
 * Drill counts (owner, 2026-12-23: the British lost nearly every computer-played battle; aim for them to win about
 * 60%). All scaled by `drillEdge`: full for British-drilled troops, nothing for Afghan regulars or tribesmen.
 * `volley`: extra hit chance for volleys and fire into a charge; `fire`: for other fire; `shock`: morale shock per
 * man hit; `melee`: defence in close combat (attack gets half); `rush`: a charge on formed, halted men is that much
 * likelier to falter (interpretation; sizes set by computer-played battles).
 */
export const DRILL = { volley: 1.2, fire: 0.5, shock: 1.2, melee: 0.5, rush: 0.25 };
export const drillEdge = (u: { def: { drill: number } }) => Math.max(0, Math.min(1, (u.def.drill - 0.6) / 0.25));

export const FORMATION_PROPS: Record<FormationType, FormationProps> = {
  line:     { exposure: 1.0,  fireFraction: 1.0,  arc: 1.2,  speed: 0.85, cavVuln: 0.3,  volley: true,  cohesion: 1.0 },
  column:   { exposure: 1.15, fireFraction: 0.18, arc: 1.0,  speed: 1.0,  cavVuln: 0.4,  volley: true,  cohesion: 1.1 },
  square:   { exposure: 1.45, fireFraction: 0.3,  arc: Math.PI, speed: 0.3, cavVuln: 0.05, volley: true, cohesion: 1.2 },
  extended: { exposure: 0.6,  fireFraction: 0.95, arc: 1.3,  speed: 0.95, cavVuln: 0.55, volley: true,  cohesion: 0.7 },
  skirmish: { exposure: 0.38, fireFraction: 1.0,  arc: 2.0,  speed: 1.0,  cavVuln: 0.7,  volley: false, cohesion: 0.5 },
  mass:     { exposure: 1.2,  fireFraction: 0.45, arc: 1.6,  speed: 0.95, cavVuln: 0.6,  volley: false, cohesion: 0.6 },
  deployed: { exposure: 0.8,  fireFraction: 1.0,  arc: 0.9,  speed: 0,    cavVuln: 0.7,  volley: false, cohesion: 1.0 },
  limbered: { exposure: 1.1,  fireFraction: 0,    arc: 0,    speed: 1.0,  cavVuln: 0.8,  volley: false, cohesion: 1.0 },
};

/** men spread through houses, walls and orchards: hard to hit, fire in all directions, horse cannot get at them */
export const OCCUPY_PROPS: FormationProps = { exposure: 0.95, fireFraction: 0.8, arc: 2.6, speed: 0.6, cavVuln: 0.15, volley: false, cohesion: 0.8 };

function hash(i: number) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

export function defaultFiles(f: FormationType, n: number, cat: Category): number {
  switch (f) {
    case 'line': return Math.max(4, Math.ceil(n / 2));
    case 'extended': return Math.max(4, Math.ceil(n / 2));
    case 'skirmish': return Math.max(4, Math.ceil(n / 2));
    case 'column': return cat === 'cavalry' ? 4 : cat === 'hq' ? 3 : 6;
    default: return 0;
  }
}

export function spacing(f: FormationType, cat: Category) {
  const cav = cat === 'cavalry' || cat === 'hq';
  switch (f) {
    // cavalry in line knee to knee: about 1 m a horse in period drill, 1.1 m here at figure scale (was 1.7)
    case 'line': return cav ? { sx: 1.1, sz: 3.6 } : { sx: 0.85, sz: 1.3 };
    case 'column': return cav ? { sx: 1.8, sz: 3.4 } : { sx: 0.9, sz: 1.2 };
    case 'extended': return cav ? { sx: 4.5, sz: 5 } : { sx: 2.6, sz: 2.6 };
    case 'skirmish': return { sx: 3.6, sz: 6 };
    case 'square': return { sx: 0.9, sz: 1.1 };
    case 'mass': return cav ? { sx: 2.4, sz: 3.2 } : { sx: 1.5, sz: 1.5 };
    default: return { sx: 1, sz: 1 };
  }
}

/** compute slots for n men. files only used for line-like formations. */
export function layout(f: FormationType, n: number, files: number, cat: Category, out: Slot[] = []): Slot[] {
  out.length = 0;
  if (n <= 0) return out;
  const { sx, sz } = spacing(f, cat);
  if (f === 'line' || f === 'extended' || f === 'column' || f === 'skirmish') {
    const fl = Math.max(1, Math.min(n, files || defaultFiles(f, n, cat)));
    const ranks = Math.ceil(n / fl);
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / fl), c = i % fl;
      const inRank = r === ranks - 1 ? n - r * fl : fl;
      let lx = (c - (inRank - 1) / 2) * sx, lz = -r * sz;
      if (f === 'skirmish') { lx += (hash(i) - 0.5) * 2.2 + (r % 2) * sx * 0.5; lz += (hash(i + 99) - 0.5) * 3; }
      if (f === 'extended') { lx += (hash(i) - 0.5) * 0.6; lz += (hash(i + 7) - 0.5) * 0.6; }
      out.push({ lx, lz, yaw: 0 });
    }
    return out;
  }
  if (f === 'square') {
    const perFace = Math.ceil(n / 4);
    const ranks = perFace >= 24 ? 3 : 2;
    const len = Math.ceil(perFace / ranks);
    const half = (len * sx) / 2 + ranks * sz;
    for (let i = 0; i < n; i++) {
      const face = i % 4, k = Math.floor(i / 4);
      const r = k % ranks, c = Math.floor(k / ranks);
      const along = (c - (len - 1) / 2) * sx, depth = half - r * sz;
      const yaw = face * Math.PI / 2; // 0 front, 1 right, 2 rear, 3 left
      // rotate (along, depth) by face
      const ca = Math.cos(yaw), sa = Math.sin(yaw);
      const lx = along * ca + depth * sa, lz = -along * sa + depth * ca;
      out.push({ lx, lz: lz - half, yaw });
    }
    return out;
  }
  // loose mass: elongated sunflower
  const R = Math.sqrt(n) * sx * 0.62;
  for (let i = 0; i < n; i++) {
    const r = R * Math.sqrt((i + 0.5) / n), a = i * 2.39996;
    out.push({ lx: Math.cos(a) * r * 1.5 + (hash(i) - 0.5) * sx * 0.6, lz: Math.sin(a) * r * 0.75 - R * 0.75, yaw: 0 });
  }
  return out;
}

/** frontage in metres for a given files count */
export function frontage(f: FormationType, files: number, cat: Category) { return files * spacing(f, cat).sx; }
export function filesForWidth(f: FormationType, width: number, n: number, cat: Category) {
  const sp = spacing(f, cat).sx;
  const minF = f === 'skirmish' ? Math.ceil(n / 3) : Math.ceil(n / 6);
  return Math.max(minF, Math.min(n, Math.round(width / sp) + 1));
}
export const isLineLike = (f: FormationType) => f === 'line' || f === 'extended' || f === 'skirmish';
