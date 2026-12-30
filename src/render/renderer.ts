// Renderer: draws terrain, props, soldiers (instanced & animated), particles and overlays.
// Reads simulation state; never modifies it.
import { SEEN_CELL } from '../sim/sight';
import { SUPPLY_RADIUS } from '../sim/supply';
import { createProgram, uniforms, MeshBuilder, uploadMesh, InstanceData, drawInstanced, type GPUMesh } from './gl';
import * as S from './shaders';
import * as M from './meshes';
import { buildBridge } from './bridge';
import type { World } from '../sim/world';
import type { Party } from '../sim/rear';
import { manCoverFrom } from '../sim/combat';
import { layout } from '../sim/formation';
import type { Unit, Soldier } from '../sim/unit';
import { LEAF_LAYERS, LEAF_SIZE, buildTree, leafTexture } from './foliage';
import { MULES, TEAM } from '../sim/unit';
import type { RTSCamera } from './camera';
import { Effects } from './effects';
import { darkness } from '../sim/conditions';
import { smoothstep, clamp, strideOf } from '../core/math';
import { Ground, HIGH_WALL, bareInWinter } from '../terrain/terrain';
import { carriesSword, UNIT_TYPES, type UnitTypeDef } from '../data/units';
import { buildFigure, holdOf, type FigureKind } from './figures';
import { clothTexture, CLOTH_SIZE } from './cloth';
import { Thrown } from './thrown';
import { buildCrops, buildTuft, cropTexture, CROP_ATTR, CROP_INST, CROP_N, CROP_SIZE, type CropPlot } from './crops';
import { POSE, poseData, type Hold } from './poses';
import { ARTILLERY, FIREARMS } from '../data/weapons';
import { angleDiff, lerp, mat4, lookAt, ortho, multiply, invert } from '../core/math';
import { fbm } from '../core/rng';
import ukFlagUrl from '../../assets/flag_british_tex.webp';
import frenchFlagUrl from '../../assets/flag_french_tex.webp';
import dustUrl from '../../assets/ground_dust.webp';
import gravelUrl from '../../assets/ground_gravel.webp';
import plasterUrl from '../../assets/wall_plaster.webp';
import rockUrl from '../../assets/rock_face.webp';

export interface Overlay {
  selected: Set<Unit>;
  hovered: Unit | null;
  targeted: Unit | null;
  preview: { x: number; z: number }[];
  previewValid: boolean;
  /** draw fire lines for every visible unit (not just the selection) */
  fireLines: boolean;
  /** draw sight lines from the selected units to this point (green while in view, red once blocked) */
  sight?: { x: number; z: number; h: number } | null;
  /** draw range rings (effective and maximum) round the selected units: while an order is being considered */
  ranges?: boolean;
  /** where the men of the selected infantry would stand if they occupied cover (order-bar preview) */
  spots?: { x: number; z: number }[];
  /** places just pointed at by an order, and when (performance.now): a ring runs out from each */
  pings?: { x: number; z: number; t: number }[];
  /** marking a spot for the guns: the pointer's ground position */
  aimSpot?: { x: number; z: number } | null;
}

const FIG_ATTR = [{ loc: 0, size: 3 }, { loc: 1, size: 3 }, { loc: 2, size: 1 }, { loc: 3, size: 3 }];
const FIG_INST = [{ loc: 4, size: 3 }, { loc: 5, size: 1 }, { loc: 6, size: 3 }, { loc: 7, size: 3 }, { loc: 8, size: 3 }, { loc: 9, size: 3 }, { loc: 10, size: 4 }, { loc: 11, size: 4 }];
/** floats per figure instance */
const FIG_N = 24;
/** a figure at its three levels of detail (0 close to, 1 middle, 2 far), each with this frame's men; `shadow` holds
 *  those who throw a shadow on the ground in view, always drawn with the plainest mesh */
interface FigSet { hold: Hold | null; mesh: GPUMesh[]; data: InstanceData[]; /** what it casts on the wide shadow map, and on the sharp one */ shadow: InstanceData; close: InstanceData;
  /** tribesmen's own clothes */ loose: boolean; /** a scout's report: drawn as a grey shape, after the rest */ ghost?: boolean; /** half-width and half-length of the dark patch beneath */ foot: [number, number] | null; }
/** in place of the last pose: a man thrown by a shell (see FIG_VS) */
const THROWN = 21;
/** a crew's pose at one end of a litter (poses.ts) */
const LITTER = 20;
type Dress = Pick<ManLook, 'coat' | 'trousers' | 'head' | 'skin' | 'seed'>;
const MOVING = (p: number) => p === POSE.WALK || p === POSE.RUN || p === POSE.CHARGE;
/** a man's own colours and size, worked out once */
interface ManLook { off: boolean; coat: number[]; trousers: number[]; head: number[]; skin: number[]; horse: number[]; size: number; seed: number;
  /** the pose he is in, the one he is coming from, when he began to change, and what he is about to do */
  pose: number; from: number; since: number; next: number; nextT: number; aim: number; shotT: number; duckT: number; }
const PROP_ATTR = [{ loc: 0, size: 3 }, { loc: 1, size: 3 }, { loc: 2, size: 3 }];
const TERRAIN_ATTR = [{ loc: 0, size: 3 }, { loc: 1, size: 3 }, { loc: 2, size: 3 }, { loc: 3, size: 1 }];
const LEAF_ATTR = [...PROP_ATTR, { loc: 3, size: 4 }];
const PROP_INST = [{ loc: 4, size: 3 }, { loc: 5, size: 1 }, { loc: 6, size: 3 }, { loc: 7, size: 3 }];

// ochre dirt, warm scree, umber rock, pale track, fallow fields, mud-brick, river gravel, olive scrub
const GROUND_COL: [number, number, number][] = [
  // (Brabant in June: grass, trodden earth, paved road, farmyard, rye and green crops)
  [0.42, 0.47, 0.26], [0.5, 0.46, 0.33], [0.5, 0.45, 0.36], [0.6, 0.56, 0.49],
  [0.5, 0.5, 0.31], [0.56, 0.5, 0.4], [0.62, 0.55, 0.43], [0.39, 0.46, 0.25],
  [0.42, 0.45, 0.42], [0.6, 0.56, 0.44], [0.37, 0.46, 0.24],
  [0.62, 0.55, 0.34], [0.4, 0.33, 0.24], [0.45, 0.5, 0.5], [0.45, 0.48, 0.28], [0.36, 0.4, 0.25],
  [0.3, 0.36, 0.2], [0.5, 0.47, 0.34], [0.45, 0.44, 0.28], [0.62, 0.56, 0.4],
  // green crops
  [0.4, 0.5, 0.24],
];

/** the look: a low late-afternoon sun from the west-south-west, warm light, cool shade, dusty haze */
export const SUN = (() => { const v = [-0.74, 0.58, 0.34]; const l = Math.hypot(...v); return v.map(x => x / l) as [number, number, number]; })();
type Look = { sunCol: number[]; skyCol: number[]; gndCol: number[]; fogSun: number[]; fogAway: number[]; fogDen: number; hazeY: number; zen: number[]; overcast: number; cloud: number };
const DAY_LOOK: Look = {
  sunCol: [0.98, 0.84, 0.66], skyCol: [0.52, 0.56, 0.66], gndCol: [0.4, 0.35, 0.29],
  fogSun: [0.95, 0.8, 0.6], fogAway: [0.62, 0.67, 0.76], fogDen: 0.00034, hazeY: 45, zen: [0.42, 0.55, 0.72], overcast: 0, cloud: 1,
};
/** the other lights (time of day and weather, `sim/conditions.ts`, 2026-12-14): a moonlit night, a red dusk, a cold dawn */
const NIGHT_LOOK: Look = {
  sunCol: [0.15, 0.18, 0.26], skyCol: [0.07, 0.085, 0.12], gndCol: [0.03, 0.03, 0.035],
  fogSun: [0.1, 0.11, 0.15], fogAway: [0.06, 0.07, 0.1], fogDen: 0.0006, hazeY: 45, zen: [0.02, 0.03, 0.06], overcast: 0, cloud: 0.15,
};
const DUSK_LOOK: Look = {
  sunCol: [0.9, 0.48, 0.26], skyCol: [0.32, 0.29, 0.36], gndCol: [0.2, 0.15, 0.12],
  fogSun: [0.88, 0.5, 0.3], fogAway: [0.34, 0.33, 0.44], fogDen: 0.00045, hazeY: 45, zen: [0.2, 0.24, 0.42], overcast: 0, cloud: 0.75,
};
const DAWN_LOOK: Look = {
  sunCol: [0.85, 0.6, 0.5], skyCol: [0.3, 0.32, 0.42], gndCol: [0.18, 0.16, 0.15],
  fogSun: [0.82, 0.62, 0.56], fogAway: [0.36, 0.4, 0.52], fogDen: 0.00055, hazeY: 60, zen: [0.24, 0.3, 0.5], overcast: 0, cloud: 0.8,
};
const mixLook = (a: Look, b: Look, k: number): Look => {
  const m = (x: number[], y: number[]) => x.map((v, i) => v + (y[i] - v) * k);
  return { sunCol: m(a.sunCol, b.sunCol), skyCol: m(a.skyCol, b.skyCol), gndCol: m(a.gndCol, b.gndCol), fogSun: m(a.fogSun, b.fogSun), fogAway: m(a.fogAway, b.fogAway),
    fogDen: a.fogDen + (b.fogDen - a.fogDen) * k, hazeY: a.hazeY + (b.hazeY - a.hazeY) * k, zen: m(a.zen, b.zen), overcast: a.overcast + (b.overcast - a.overcast) * k, cloud: a.cloud + (b.cloud - a.cloud) * k };
};
/** the look for these conditions now */
function lookFor(w: World): Look {
  const d = darkness(w);
  let L = w.cond.light === 'night' ? NIGHT_LOOK : w.cond.light === 'dusk' ? DUSK_LOOK
    : w.cond.light === 'dawn' ? (d > 0.4 ? mixLook(DAWN_LOOK, NIGHT_LOOK, (d - 0.4) / 0.4 * 0.7) : mixLook(DAY_LOOK, DAWN_LOOK, d / 0.4)) : DAY_LOOK;
  if (w.cond.weather !== 'clear') {
    // overcast: the sun hidden, a flat grey light, thick air
    const lum = (c: number[]) => (c[0] + c[1] + c[2]) / 3;
    const grey = (c: number[], k: number, b = 0) => c.map(v => v + (lum(c) * (1 + b) - v) * k);
    const snow = w.cond.weather === 'snow';
    const g = lum(L.fogAway) * (snow ? 1.25 : 1.05);
    L = { ...L, sunCol: L.sunCol.map(v => v * 0.35), skyCol: grey(L.skyCol, 0.8, 0.35), gndCol: grey(L.gndCol, 0.5, snow ? 0.8 : 0.1),
      fogSun: [g, g, g * 1.03], fogAway: [g * 0.97, g, g * 1.04], fogDen: L.fogDen * (snow ? 2.8 : 2.2), overcast: 0.85, cloud: L.cloud };
  }
  return L;
}
let LOOK: Look = DAY_LOOK;
const SHADOW_SIZE = 2048;
type U = Record<string, WebGLUniformLocation | null>;
const LIT_UNIFORMS = ['uFlare', 'uVP', 'uSun', 'uCam', 'uSunCol', 'uSkyCol', 'uGndCol', 'uFogSun', 'uFogAway', 'uFogDen', 'uHazeY', 'uLightVP', 'uLightNear', 'uShadow', 'uTexel', 'uShadowOn'];

// cloth of the tribesmen: undyed cotton, dusty fawn, brown, grey, indigo, faded green
const TRIBAL_CLOTH = [[0.84, 0.8, 0.7], [0.72, 0.64, 0.5], [0.5, 0.4, 0.29], [0.52, 0.5, 0.47], [0.27, 0.32, 0.42], [0.42, 0.44, 0.33]];
const TRIBAL_TURBAN = [[0.92, 0.89, 0.81], [0.85, 0.8, 0.68], [0.6, 0.52, 0.4], [0.28, 0.32, 0.42], [0.45, 0.43, 0.41], [0.2, 0.18, 0.17]];
const HORSE_COATS = [[0.36, 0.22, 0.13], [0.45, 0.27, 0.15], [0.28, 0.17, 0.1], [0.12, 0.1, 0.09], [0.36, 0.22, 0.13], [0.62, 0.6, 0.56]];

/** a gun team's lengths, each from the one before: from pair to pair, wheel horses to the limber's axle, limber to the gun's */
const links = (pairs: number) => [...Array(pairs - 1).fill(2.9), 2.55, 2.95];
/** the marks of a purpose on the ground, by kind */
const TASK_RGB = { take: [1, 0.85, 0.35], hold: [0.5, 0.8, 1], support: [0.5, 1, 0.6], harass: [1, 0.6, 0.35] } as const;
const gunBehind = (u: Unit) => links(u.side === 'british' ? 3 : 2).reduce((a, b) => a + b, 0);

/** the mountain gun's drill: the loads in file, how high each sits on the mule and is carried, and for each part when
 *  the men start for it, lift it, set it down and are back at their posts (as shares of the drill) */
const MULE_LOADS = ['barrel', 'carriage', 'boxes'] as const, MULE_HALT = -8.5;
const LOAD_UP = { barrel: 0.78, carriage: 0.98 }, CARRY_UP = { barrel: 0.26, carriage: 0.42 };
const LIFT: Record<'barrel' | 'carriage', [number, number, number, number]> = { carriage: [0.12, 0.3, 0.5, 0.56], barrel: [0.32, 0.5, 0.7, 0.8] };
const muleSeed = (me: { seed: number }, i: number) => { const f = (me.seed + 0.017) * (13.7 + i * 7.3); return 0.02 + (f - Math.floor(f)) * 0.96; };

/** trees, rocks, houses and so on: every one on the map (data), and those in the present view (seen) */
interface Prop { mesh: GPUMesh; data: InstanceData; det?: 'plaster' | 'rock'; seen?: InstanceData; r?: number; h?: number }
/** trees of one kind: three levels of detail (foliage.ts), and those to be drawn at each */
interface Grove { /** how much taller on screen this kind must be before it is drawn in leaf (pines stand by the thousand) */ late: number; mesh: GPUMesh[]; data: InstanceData; seen: InstanceData[] }
/** how much of the screen's area gun smoke may cover, counting every puff laid over another */
const SMOKE_SCREENS = 9;

export class Renderer {
  gl: WebGL2RenderingContext;
  effects: Effects;
  private progTerrain: WebGLProgram; private uT: Record<string, WebGLUniformLocation | null>;
  private progWater: WebGLProgram; private uW: Record<string, WebGLUniformLocation | null>;
  private progProp: WebGLProgram; private uP: Record<string, WebGLUniformLocation | null>;
  private clothTex: WebGLTexture;
  private progFig: WebGLProgram; private uF: Record<string, WebGLUniformLocation | null>;
  private progPoint: WebGLProgram; private uPt: Record<string, WebGLUniformLocation | null>;
  private progLine: WebGLProgram; private uL: Record<string, WebGLUniformLocation | null>;
  private terrainMesh!: GPUMesh;
  private backdropMesh: GPUMesh | null = null;
  private props: Prop[] = [];
  private groves: Grove[] = [];
  private progLeaf: WebGLProgram; private uLf: U; private depthLeaf: WebGLProgram; private dLf: U;
  private leafTex!: WebGLTexture;
  private clock = 0; // real seconds, for the wind
  /** photographic detail for props: mud plaster for houses and walls, rock for boulders */
  private detTex: Partial<Record<'plaster' | 'rock', { tex: WebGLTexture; mean: number[]; scale: number; gain: number }>> = {};
  private flagMesh!: GPUMesh; private flagData = new InstanceData(10, 8);
  // standards: poles (prop shader) and textured, waving cloth (flag shader), gathered with the figures
  private poleMesh!: GPUMesh; private poleData = new InstanceData(10, 16);
  private clothMesh!: GPUMesh; private clothData = new InstanceData(12, 16);
  private progFlag!: WebGLProgram; private uFl!: Record<string, WebGLUniformLocation | null>;
  private flagTex: WebGLTexture | null = null;
  private waterMesh: GPUMesh | null = null; private waterData = new InstanceData(10, 1);
  /** standing water on flooded field plots (owner: they did not read as flooded) */
  private floodMesh: GPUMesh | null = null;
  /** soldier figures per unit type and weapon (built on first use) */
  private figs = new Map<string, FigSet>();
  private dHorse!: FigSet; private dMount!: FigSet; private dMule!: FigSet; private dLoads!: Record<M.MuleLoad, FigSet>; private dParts!: Record<'barrel' | 'carriage', FigSet>; private dLimber!: FigSet; private dLitter!: FigSet; private dTraces!: FigSet; private dGuns!: Record<M.GunModel, FigSet>;
  private looks = new WeakMap<Soldier, ManLook>();
  private pointVAO: WebGLVertexArrayObject; private pointBuf: WebGLBuffer;
  private lineVAO: WebGLVertexArrayObject; private lineBuf: WebGLBuffer;
  private lines: number[] = [];
  private ovPoints = new Float32Array(8 * 4096);
  private progSky: WebGLProgram; private uS: U;
  private progPost: WebGLProgram; private uPo: U;
  private depthTerrain: WebGLProgram; private dT: U;
  private depthProp: WebGLProgram; private dP: U;
  private depthFig: WebGLProgram; private dF: U;
  private shadowFB: WebGLFramebuffer | null = null; private shadowTex: WebGLTexture | null = null;
  private lightVP = mat4(); /** the sharper map close to the camera, and whether it is in use */ private nearVP = mat4(); private nearOn = false; private invVP = mat4();
  private sceneFB: WebGLFramebuffer | null = null; private sceneMS: WebGLFramebuffer | null = null;
  private sceneTex: WebGLTexture | null = null; private msColor: WebGLRenderbuffer | null = null; private msDepth: WebGLRenderbuffer | null = null;
  private resolveDepth: WebGLRenderbuffer | null = null;
  private fbW = 0; private fbH = 0; private samples = 0;
  private emptyVAO: WebGLVertexArrayObject;
  /** set false to fall back to direct rendering (no shadows / grade) */
  painterly = true;
  /** 'high': shadows + lighting + grade; 'medium': no shadow map; 'low': direct rendering at 1× resolution */
  quality: 'high' | 'medium' | 'low' = 'high';
  /** drawn a little coarser while the machine cannot keep up, and sharp again when it can (called twice a second) */
  sharp = 1;
  private slow = 0; private quick = 0; private drops = 0;
  adapt(fps: number) {
    this.slow = fps < 40 ? this.slow + 1 : 0; this.quick = fps > 56 ? this.quick + 1 : 0;
    if (this.slow >= 4 && this.sharp > 0.7) { this.sharp = this.sharp > 0.9 ? 0.85 : 0.7; this.slow = 0; this.drops++; }
    else if (this.quick >= 20 * this.drops && this.sharp < 1) { this.sharp = this.sharp < 0.8 ? 0.85 : 1; this.quick = 0; }
  }
  setQuality(q: 'high' | 'medium' | 'low') { this.quality = q; this.painterly = q !== 'low'; }
  stats = { soldiers: 0, particles: 0, drawCalls: 0, figTris: 0, propTris: 0, smoke: 0, figLod: [0, 0, 0] };

  constructor(public canvas: HTMLCanvasElement, private world: World) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.effects = new Effects(world.terrain, world.scenario.wind);
    this.progTerrain = createProgram(gl, S.TERRAIN_VS, S.TERRAIN_FS);
    this.uT = uniforms(gl, this.progTerrain, [...LIT_UNIFORMS, 'uBounds', 'uLower', 'uDust', 'uGravel', 'uMask', 'uDustMean', 'uGravelMean', 'uTex', 'uRock', 'uRockMean', 'uRockOn', 'uSeen', 'uSeenK']);
    this.progProp = createProgram(gl, S.PROP_VS, S.PROP_FS);
    this.progWater = createProgram(gl, S.WATER_VS, S.WATER_FS); this.uW = uniforms(gl, this.progWater, [...LIT_UNIFORMS, 'uTime']);
    this.progLeaf = createProgram(gl, S.LEAF_VS, S.LEAF_FS); this.uLf = uniforms(gl, this.progLeaf, [...LIT_UNIFORMS, 'uWind', 'uEye', 'uNear', 'uLeaf', 'uCover']);
    this.depthLeaf = createProgram(gl, S.LEAF_VS, S.LEAF_DEPTH_FS); this.dLf = uniforms(gl, this.depthLeaf, ['uVP', 'uWind', 'uEye', 'uNear', 'uLeaf']);
    this.uP = uniforms(gl, this.progProp, [...LIT_UNIFORMS, 'uAlpha', 'uDet', 'uDetMean', 'uDetOn', 'uDetScale', 'uDetGain']);
    this.progFig = createProgram(gl, S.FIG_VS, S.FIG_FS);
    this.uF = uniforms(gl, this.progFig, [...LIT_UNIFORMS, 'uHold', 'uLoose', 'uPose[0]', 'uCloth', 'uDetail', 'uGhost']);
    this.clothTex = this.initCloth();
    this.progPoint = createProgram(gl, S.POINT_VS, S.POINT_FS);
    this.uPt = uniforms(gl, this.progPoint, [...LIT_UNIFORMS, 'uScale']);
    this.progLine = createProgram(gl, S.LINE_VS, S.LINE_FS);
    this.uL = uniforms(gl, this.progLine, ['uVP']);
    this.progSky = createProgram(gl, S.SKY_VS, S.SKY_FS);
    this.uS = uniforms(gl, this.progSky, [...LIT_UNIFORMS, 'uInvVP', 'uZen', 'uOvercast', 'uCloud']);
    this.progPost = createProgram(gl, S.POST_VS, S.POST_FS);
    this.uPo = uniforms(gl, this.progPost, ['uTex', 'uRes']);
    this.depthTerrain = createProgram(gl, S.TERRAIN_VS, S.DEPTH_FS); this.dT = uniforms(gl, this.depthTerrain, ['uVP', 'uLower']);
    this.depthProp = createProgram(gl, S.PROP_VS, S.DEPTH_FS); this.dP = uniforms(gl, this.depthProp, ['uVP']);
    this.depthFig = createProgram(gl, S.FIG_VS, S.DEPTH_FS); this.dF = uniforms(gl, this.depthFig, ['uVP', 'uHold', 'uPose[0]']);
    this.emptyVAO = gl.createVertexArray()!;
    this.initShadowMap(); this.initPatches();
    this.buildTerrain();
    this.buildProps();
    this.dHorse = this.figSet([M.buildHorseNear(false), M.buildHorse(false)]); this.dMount = this.figSet([M.buildHorseNear(false, true), M.buildHorse(false)]);
    const mule = (l: M.MuleLoad) => this.figSet([M.buildHorseNear(l), M.buildHorse(l)]), part = (o: 'barrel' | 'carriage') => this.figSet([M.buildGun('7pdr', true, o), M.buildGun('7pdr', false, o)]);
    this.dMule = mule('pack'); this.dLoads = { pack: this.dMule, saddle: mule('saddle'), barrel: mule('barrel'), carriage: mule('carriage'), boxes: mule('boxes') };
    this.dParts = { barrel: part('barrel'), carriage: part('carriage') };
    this.dLitter = this.figSet([M.buildLitter(), M.buildLitter(false)], null, null);
    this.dLimber = this.figSet([M.buildLimber(), M.buildLimber(false)]); this.dTraces = this.figSet([M.buildTraces(), M.buildTraces()], null, null);
    const gun = (m: M.GunModel) => this.figSet([M.buildGun(m), M.buildGun(m, false)]);
    this.dGuns = { '9pdr': gun('9pdr'), '7pdr': gun('7pdr'), armstrong: gun('armstrong'), smoothbore: gun('smoothbore') };
    // points
    this.pointVAO = gl.createVertexArray()!; this.pointBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.pointVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
    // lines
    this.lineVAO = gl.createVertexArray()!; this.lineBuf = gl.createBuffer()!;
    gl.bindVertexArray(this.lineVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindVertexArray(null);
  }

  private get snowing() { return this.world.cond.weather === 'snow'; }
  /** a thin, patchy fall lying on gentle ground (steep faces and the lee of rocks stay dark) */
  private snowCover(x: number, z: number, ay: number): number {
    const patch = 0.5 + 0.25 * Math.sin(x * 0.031 + Math.sin(z * 0.017) * 2) + 0.25 * Math.sin(z * 0.043 - x * 0.012);
    const flat = Math.min(1, Math.max(0, (ay - 0.8) * 6));
    return Math.min(0.92, flat * (0.62 + 0.35 * patch));
  }
  private buildTerrain() {
    const t = this.world.terrain, gl = this.gl;
    const mb = new MeshBuilder(10);
    const { nx, nz, res } = t;
    const H = t.under.size ? t.heights.slice() : t.heights;
    for (const [i, h] of t.under) H[i] = h; // under a bridge the ground is drawn, not the roadway
    const hAt = (i: number, j: number) => H[Math.max(0, Math.min(nz - 1, j)) * nx + Math.max(0, Math.min(nx - 1, i))];
    const cols = new Float32Array(nx * nz * 3);
    const verts: number[] = [];
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const x = t.minX + i * res, z = t.minZ + j * res, idx = j * nx + i;
        const y = H[idx];
        // normals from a wider stencil blended with the local one: softer, less faceted shading
        const hx = (hAt(i + 1, j) - hAt(i - 1, j)) * 0.5 + (hAt(i + 2, j) - hAt(i - 2, j)) * 0.25;
        const hz = (hAt(i, j + 1) - hAt(i, j - 1)) * 0.5 + (hAt(i, j + 2) - hAt(i, j - 2)) * 0.25;
        let ax = -hx, ay = 2 * res, az = -hz; const l = Math.hypot(ax, ay, az); ax /= l; ay /= l; az /= l;
        let [r, g, b] = GROUND_COL[t.ground[idx]];
        const gt = t.ground[idx];
        if (gt === Ground.Dirt || gt === Ground.Scree || gt === Ground.Cliff) {
          // natural ground: continuous gradation dirt → scree → rock with (smoothed) slope
          let sl = 0;
          for (const [di, dj] of [[0, 0], [-2, 0], [2, 0], [0, -2], [0, 2]]) {
            const ii = Math.max(1, Math.min(nx - 2, i + di)), jj = Math.max(1, Math.min(nz - 2, j + dj));
            sl += Math.hypot(hAt(ii + 1, jj) - hAt(ii - 1, jj), hAt(ii, jj + 1) - hAt(ii, jj - 1)) / (2 * res);
          }
          sl /= 5;
          const k1 = Math.min(1, Math.max(0, (sl - 0.15) / 0.4)), k2 = Math.min(1, Math.max(0, (sl - 0.55) / 0.5));
          const D = GROUND_COL[Ground.Dirt], Sc = GROUND_COL[Ground.Scree], C = GROUND_COL[Ground.Cliff];
          r = lerp(lerp(D[0], Sc[0], k1), C[0], k2); g = lerp(lerp(D[1], Sc[1], k1), C[1], k2); b = lerp(lerp(D[2], Sc[2], k1), C[2], k2);
        }
        // large-scale warm/cool variation, like broad brush washes
        const wash = fbm(x / 150, z / 150, 991, 3);
        r *= 1 + wash * 0.1; g *= 1 + wash * 0.04; b *= 1 - wash * 0.06;
        // rock strata on steep faces: alternating warm and cool bands
        const steep = Math.max(0, Math.min(1, (0.85 - ay) * 2.2));
        if (steep > 0) {
          const band = Math.sin(y * 0.33 + fbm(x / 60, z / 60, 17, 2) * 4);
          const k = steep * 0.09;
          r *= 1 + band * k * 1.2; g *= 1 + band * k * 0.6; b *= 1 - band * k * 0.2;
        }
        // cavity darkening: concave ground (gullies, foot of slopes) is darker
        let avg = 0;
        for (const [di, dj] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, 2], [-2, 2], [2, -2]]) avg += hAt(i + di, j + dj);
        avg /= 8;
        const cav = Math.max(0.72, Math.min(1.08, 1 - (avg - y) * 0.03));
        r *= cav; g *= cav; b *= cav;
        // altitude: cooler violet-grey high up, snow on the highest gentle slopes (winter 1878–79)
        const alt = Math.min(1, Math.max(0, (y - 140) / 200));
        r = lerp(r, 0.6, alt * 0.35); g = lerp(g, 0.56, alt * 0.35); b = lerp(b, 0.58, alt * 0.35);
        let snow = Math.min(1, Math.max(0, (y - 285) / 40)) * Math.max(0, ay - 0.55) * 2.2;
        if (this.snowing) snow = Math.max(snow, this.snowCover(x, z, ay));
        r = lerp(r, 0.93, Math.min(1, snow)); g = lerp(g, 0.94, Math.min(1, snow)); b = lerp(b, 0.97, Math.min(1, snow));
        // baked sun shadow by ray-marching the heightfield toward the sun
        let shade = 1;
        const hl = Math.hypot(SUN[0], SUN[2]);
        const stepH = 8, rise = (SUN[1] / hl) * stepH;
        const bd0 = this.world.map.backdrop;
        for (let k = 1; k < 110; k++) {
          const px = x + (SUN[0] / hl) * stepH * k, pz = z + (SUN[2] / hl) * stepH * k;
          const gh = t.inBounds(px, pz) ? t.heightAt(px, pz) : bd0 ? bd0(px, pz) : -1e9;
          if (gh > y + rise * k + 0.5) { shade = 0; break; }
        }
        cols[idx * 3] = r; cols[idx * 3 + 1] = g; cols[idx * 3 + 2] = b;
        verts.push(x, y, z, ax, ay, az, shade);
      }
    // soften colour edges between ground types (two separable box-blur passes, radius 2 cells)
    const tmp = new Float32Array(cols.length);
    for (let pass = 0; pass < 2; pass++) {
      const src = pass === 0 ? cols : tmp, dst = pass === 0 ? tmp : cols;
      for (let j = 0; j < nz; j++)
        for (let i = 0; i < nx; i++)
          for (let c = 0; c < 3; c++) {
            let sum = 0, n = 0;
            for (let k = -2; k <= 2; k++) {
              const ii = pass === 0 ? i + k : i, jj = pass === 0 ? j : j + k;
              if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
              sum += src[(jj * nx + ii) * 3 + c]; n++;
            }
            dst[(j * nx + i) * 3 + c] = sum / n;
          }
    }
    // keep the track and village crisp: re-sharpen where the ground type is a man-made surface
    for (let idx = 0; idx < nx * nz; idx++) {
      const g = t.ground[idx];
      if (g === Ground.Ploughed || g === Ground.Flooded || g === Ground.Crop) {
        // plots keep crisp edges so the patchwork reads from the air: standing crops pale straw,
        // ploughland dark earth, flooded plots catch the sky
        const k = g === Ground.Crop ? 0.75 : this.snowing ? 0.18 : 0.5, [r, gg, b] = GROUND_COL[g];
        cols[idx * 3] = lerp(cols[idx * 3], r, k); cols[idx * 3 + 1] = lerp(cols[idx * 3 + 1], gg, k); cols[idx * 3 + 2] = lerp(cols[idx * 3 + 2], b, k);
      }
      if (g === Ground.Track || g === Ground.Village) { const [r, gg, b] = GROUND_COL[g]; cols[idx * 3] = lerp(cols[idx * 3], r, 0.6); cols[idx * 3 + 1] = lerp(cols[idx * 3 + 1], gg, 0.6); cols[idx * 3 + 2] = lerp(cols[idx * 3 + 2], b, 0.6); }
    }
    // green plots (owner, 2026-11-18: 'mixtures of green'): each its own shade, with faint rows; fallow plots
    // a little paler or darker so the patchwork reads from the air
    const GREENS = [[0.42, 0.56, 0.24], [0.5, 0.6, 0.28], [0.36, 0.5, 0.21], [0.55, 0.63, 0.33], [0.46, 0.58, 0.3], [0.4, 0.52, 0.27]];
    t.plots.forEach((pl, k) => {
      if (pl.type !== Ground.Green && pl.type !== Ground.Field) return;
      if (this.snowing) return; // the fallow lies under the same snow as the ground about it
      const h = Math.abs(Math.sin(k * 12.9898 + pl.x * 0.013) * 43758.5453) % 1;
      const base = pl.type === Ground.Green ? GREENS[Math.floor(h * GREENS.length)] : GROUND_COL[Ground.Field].map(v => v * (0.92 + h * 0.16));
      const c = Math.cos(pl.yaw), sn = Math.sin(pl.yaw), cu = pl.x * c - pl.z * sn, cv = pl.x * sn + pl.z * c;
      const R = Math.hypot(pl.w, pl.d) / 2;
      const i0 = Math.max(0, Math.floor((pl.x - R - t.minX) / res)), i1 = Math.min(nx - 1, Math.ceil((pl.x + R - t.minX) / res));
      const j0 = Math.max(0, Math.floor((pl.z - R - t.minZ) / res)), j1 = Math.min(nz - 1, Math.ceil((pl.z + R - t.minZ) / res));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const idx = j * nx + i; if (t.ground[idx] !== pl.type) continue;
        const x = t.minX + i * res, z = t.minZ + j * res, u = x * c - z * sn, v = x * sn + z * c;
        if (Math.abs(u - cu) > pl.w / 2 || Math.abs(v - cv) > pl.d / 2) continue;
        const row = pl.type === Ground.Green ? 1 + 0.07 * Math.sin(v * 1.6) : 1;
        const k2 = 0.75;
        cols[idx * 3] = lerp(cols[idx * 3], base[0] * row, k2); cols[idx * 3 + 1] = lerp(cols[idx * 3 + 1], base[1] * row, k2); cols[idx * 3 + 2] = lerp(cols[idx * 3 + 2], base[2] * row, k2);
      }
    });
    // green river banks: the low ground beside the water
    if (t.waterLevel > -1e8) for (let idx = 0; idx < nx * nz; idx++) {
      const g = t.ground[idx]; if (g === Ground.Water || g === Ground.Ford || g === Ground.Village || g === Ground.Track || g === Ground.Gravel) continue;
      const hh = t.heights[idx] - t.waterLevel; if (hh > 4) continue;
      const k3 = Math.max(0, Math.min(1, (4 - hh) / 3)) * 0.55;
      cols[idx * 3] = lerp(cols[idx * 3], 0.44, k3); cols[idx * 3 + 1] = lerp(cols[idx * 3 + 1], 0.55, k3); cols[idx * 3 + 2] = lerp(cols[idx * 3 + 2], 0.28, k3);
    }
    for (let idx = 0; idx < nx * nz; idx++) {
      const o = idx * 7;
      mb.vertex(verts[o], verts[o + 1], verts[o + 2], verts[o + 3], verts[o + 4], verts[o + 5], cols[idx * 3], cols[idx * 3 + 1], cols[idx * 3 + 2], verts[o + 6]);
    }
    const T = 32;
    for (let tj = 0; tj < nz - 1; tj += T) for (let ti = 0; ti < nx - 1; ti += T) {
      const at = mb.idx.length, i1 = Math.min(ti + T, nx - 1), j1 = Math.min(tj + T, nz - 1);
      let lo = Infinity, hi = -Infinity;
      for (let j = tj; j < j1; j++) for (let i = ti; i < i1; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
        mb.tri(a, c, b); mb.tri(b, c, d);
      }
      for (let j = tj; j <= j1; j++) for (let i = ti; i <= i1; i++) { const y = verts[(j * nx + i) * 7 + 1]; lo = Math.min(lo, y); hi = Math.max(hi, y); }
      this.tiles.push({ at, n: mb.idx.length - at, x: t.minX + (ti + i1) / 2 * res, y: (lo + hi) / 2, z: t.minZ + (tj + j1) / 2 * res, r: Math.hypot((i1 - ti) * res, (j1 - tj) * res, hi - lo) / 2 });
    }
    this.terrainMesh = uploadMesh(gl, mb, TERRAIN_ATTR);
    // backdrop beyond the playable area
    const bd = this.world.map.backdrop;
    if (bd) {
      const B = new MeshBuilder(10);
      const hl2 = Math.hypot(SUN[0], SUN[2]);
      // cells of 24 m near the field, growing with distance out to the horizon (2026-12-22)
      const step = 24, far = this.world.map.far ?? 0;
      const axis = (half: number, near: number) => {
        const p: number[] = []; let v = 0, st = step;
        while (v < Math.max(near, far)) { v += st; if (v > near) st *= 1.09; p.push(v); }
        // a line just outside the field's edge and one a little within, so the two grounds meet without a slot between them
        const q0 = p.filter(q => q < half - 16 || q > half + 8); q0.push(half - 10, half + 0.4); q0.sort((a, b) => a - b);
        return [...q0.slice().reverse().map(q => -q), 0, ...q0];
      };
      const XS = axis(t.width / 2, far ? t.width / 2 + 500 : t.width * 1.2), ZS = axis(t.depth / 2, far ? t.depth / 2 + 500 : t.depth * 1.3);
      const bx = XS.length - 1, bz = ZS.length - 1;
      const ex = t.width / 2 - 6, ez = t.depth / 2 - 6, cl = (v: number, m: number) => Math.max(-m, Math.min(m, v));
      // it meets the field's edge at the field's own height and in its colours, and parts from them with distance
      const H = (px: number, pz: number) => {
        if (t.inBounds(px, pz)) return t.heightAt(px, pz) - 2.5;
        const qx = cl(px, ex), qz = cl(pz, ez), k = 1 - smoothstep(0, 160, Math.hypot(px - qx, pz - qz)), h0 = bd(px, pz);
        const h = k > 0 ? h0 + (t.heightAt(qx, qz) - bd(qx, qz)) * k : h0;
        // the river's low ground beyond the edges (its water is laid with the river's own, below)
        const rv = this.world.map.riverOn; if (!rv || Math.abs(px) < ex) return h;
        const w = rv.half(px), low = smoothstep(w + 120, w + 26, Math.abs(pz - rv.z(px)));
        return h + (Math.min(h, t.waterLevel - 0.2) - h) * low;
      };
      const edgeCol = (px: number, pz: number, spread: number) => {
        const qx = cl(px, ex), qz = cl(pz, ez), c = [0, 0, 0]; let n = 0;
        for (let u = -4; u <= 4; u++) {
          const xx = cl(Math.abs(px) > ex && Math.abs(px) - ex > Math.abs(pz) - ez ? qx : qx + u * spread, ex), zz = cl(Math.abs(px) > ex && Math.abs(px) - ex > Math.abs(pz) - ez ? qz + u * spread : qz, ez);
          const q = t.idxAt(xx, zz) * 3; for (let m = 0; m < 3; m++) c[m] += cols[q + m]; n++;
        }
        return c.map(v => v / n);
      };
      // heights once over the grid; the shadows are read off it
      const Y = new Float32Array((bx + 1) * (bz + 1));
      for (let j = 0; j <= bz; j++) for (let i = 0; i <= bx; i++) Y[j * (bx + 1) + i] = H(XS[i], ZS[j]);
      const cell = (A: number[], v: number) => { let lo = 0, hi = A.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (A[m] <= v) lo = m; else hi = m - 1; } return lo; };
      const G = (px: number, pz: number) => {
        const i = cell(XS, px), j = cell(ZS, pz), u = Math.min(1, Math.max(0, (px - XS[i]) / (XS[i + 1] - XS[i]))), v = Math.min(1, Math.max(0, (pz - ZS[j]) / (ZS[j + 1] - ZS[j]))), o = j * (bx + 1) + i;
        return (Y[o] * (1 - u) + Y[o + 1] * u) * (1 - v) + (Y[o + bx + 1] * (1 - u) + Y[o + bx + 2] * u) * v;
      };
      for (let j = 0; j <= bz; j++)
        for (let i = 0; i <= bx; i++) {
          const x = XS[i], z = ZS[j];
          const y = Y[j * (bx + 1) + i];
          const e = Math.max(4, Math.min(20, Math.hypot(x, z) / 150));
          const hx = (H(x + e, z) - H(x - e, z)) * 4 / e, hz = (H(x, z + e) - H(x, z - e)) * 4 / e;
          let ax = -hx, ay = 8, az = -hz; const l = Math.hypot(ax, ay, az); ax /= l; ay /= l; az /= l;
          const alt = Math.min(1, Math.max(0, (y - 140) / 200));
          let snow = Math.min(1, Math.max(0, (y - 285) / 40)) * Math.max(0, ay - 0.5) * 2;
          if (this.snowing) snow = Math.max(snow, this.snowCover(x, z, ay) + 0.15);
          // dust on the flat, rock on the slopes, with patches of scrub and old fields on the open plain
          const kr = 1 - smoothstep(0.8, 0.97, ay), patch = far ? smoothstep(0.02, 0.3, fbm(x / 260, z / 260, 771, 4)) * (1 - kr) * 0.45 : 0;
          const flat = far ? GROUND_COL[Ground.Dirt] : [0.74, 0.62, 0.45], rock = [0.6, 0.51, 0.44], gn = GROUND_COL[Ground.Scrub];
          const base = [0, 1, 2].map(m => lerp(lerp(flat[m], gn[m], patch), rock[m], kr));
          let r = lerp(base[0], 0.6, alt * 0.4), g = lerp(base[1], 0.56, alt * 0.4), b = lerp(base[2], 0.58, alt * 0.4);
          r = lerp(r, 0.93, Math.min(1, snow)); g = lerp(g, 0.94, Math.min(1, snow)); b = lerp(b, 0.97, Math.min(1, snow));
          const dOut = Math.hypot(x - cl(x, ex), z - cl(z, ez)), ke = 1 - smoothstep(20, 380, dOut);
          if (ke > 0) { const c = edgeCol(x, z, 6 + dOut * 0.15); r = lerp(r, c[0], ke); g = lerp(g, c[1], ke); b = lerp(b, c[2], ke); }
          let sh = 1;
          const rise2 = (SUN[1] / hl2) * 24;
          for (let k = 1; k < 40; k++) { if (G(x + SUN[0] / hl2 * 24 * k, z + SUN[2] / hl2 * 24 * k) > y + rise2 * k + 1) { sh = 0; break; } }
          B.vertex(x, y, z, ax, ay, az, r, g, b, sh);
        }
      for (let j = 0; j < bz; j++)
        for (let i = 0; i < bx; i++) {
          // skip cells wholly inside the battlefield: the real terrain covers them, and the coarse
          // backdrop would otherwise poke through hollows as pale patches
          const x0 = XS[i], z0 = ZS[j];
          if (t.inBounds(x0 - step, z0 - step) && t.inBounds(x0 + 2 * step, z0 + 2 * step)) continue;
          const a = j * (bx + 1) + i, b = a + 1, c = a + bx + 1, d = c + 1;
          B.tri(a, c, b); B.tri(b, c, d);
        }
      this.backdropMesh = uploadMesh(gl, B, TERRAIN_ATTR);
    }
  }

  private boxProps!: { house: InstanceData; roof: InstanceData; wall: InstanceData; sangar: InstanceData; rubble: InstanceData };
  private boxVer = -1;
  /** walls, houses, sangars and rubble heaps: refilled whenever a structure is breached or brought down */
  private fillBoxes() {
    const t = this.world.terrain, P = this.boxProps;
    this.boxVer = t.version;
    for (const d of Object.values(P)) d.reset();
    const put = (d: InstanceData, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, r = 1, g = 1, b = 1) => {
      const o = d.push(), a = d.arr;
      a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = yaw; a[o + 4] = sx; a[o + 5] = sy; a[o + 6] = sz; a[o + 7] = r; a[o + 8] = g; a[o + 9] = b;
    };
    for (const b of t.boxes) {
      // seat the box on the lowest ground under its footprint
      let y = Infinity;
      for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) y = Math.min(y, t.heightAt(b.x + ox * b.w / 2 * Math.cos(b.yaw), b.z + oz * b.d / 2));
      const v = 0.92 + ((b.x * 7 + b.z * 13) % 10) / 100;
      if (b.kind === 'house' || b.kind === 'tower') {
        // whitewashed walls under a pitched tile roof along the longer side
        put(P.house, b.x, y - 0.3, b.z, b.yaw, b.w, b.h + 0.3, b.d, 1.2 * v, 1.42 * v, 1.75 * v);
        const along = b.w >= b.d; put(P.roof, b.x, y + b.h, b.z, b.yaw + (along ? 0 : Math.PI / 2), (along ? b.w : b.d) + 0.7, b.roof ?? 2.5, (along ? b.d : b.w) + 0.9, v, v, v);
      }
      else if (b.gate) put(P.wall, b.x, y - 0.1, b.z, b.yaw, b.w, b.h, 0.25, 0.5, 0.42, 0.36);
      else if (b.brick && b.kind === 'wall') put(P.wall, b.x, y - 0.3, b.z, b.yaw, b.w, b.h + 0.3, b.d, 0.93, 0.87, 0.92);
      else if (b.kind === 'wall') put(P.wall, b.x, y - 0.3, b.z, b.yaw, b.w, b.h + 0.3, b.d, 1.18 * v, 1.38 * v, 1.68 * v);
      else if (b.kind === 'rubble') {
        // a heap of broken mud brick: lumps strewn over the footprint, highest in the middle
        const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
        const n = Math.max(6, Math.min(60, Math.round(b.w * b.d / 1.2)));
        let seed = Math.abs(Math.round(b.x * 13.7 + b.z * 7.3)) + 1;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        for (let i = 0; i < n; i++) {
          const lx = (rnd() - 0.5) * b.w, lz = (rnd() - 0.5) * b.d;
          const x = b.x + lx * c + lz * s, z = b.z - lx * s + lz * c;
          const mid = 1 - Math.max(Math.abs(lx) / (b.w / 2), Math.abs(lz) / (b.d / 2)) * 0.6;
          const sz = (1.0 + rnd() * 1.1) * Math.max(0.9, b.h * 1.5) * mid;
          const sh = 0.85 + rnd() * 0.15;
          put(P.rubble, x, t.heightAt(x, z) - sz * 0.25, z, rnd() * 6.28, sz * 1.3, sz * 0.75, sz * 1.1, 1.08 * sh, 0.95 * sh, 0.78 * sh);
        }
      }
      else if (b.kind === 'abatis') {
        // felled pines dragged across the way, branches outward: long dark trunks and green-brown heaps of boughs
        const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
        let seed = Math.abs(Math.round(b.x * 11.3 + b.z * 5.9)) + 7;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        for (let lx = -b.w / 2 + 2; lx <= b.w / 2 - 1; lx += 2.6) {
          const lz = (rnd() - 0.5) * b.d * 0.5, x = b.x + lx * c + lz * s, z = b.z - lx * s + lz * c;
          const yaw = b.yaw + (rnd() - 0.5) * 0.9;
          put(P.rubble, x, t.heightAt(x, z) - 0.1, z, yaw, 6 + rnd() * 3, 0.55, 0.55, 0.42, 0.3, 0.2);
          const bx = x + (rnd() - 0.5) * 2, bz = z + (rnd() - 0.5) * 2;
          put(P.rubble, bx, t.heightAt(bx, bz) - 0.3, bz, rnd() * 6.28, 3 + rnd() * 1.5, 1.4 + rnd() * 0.5, 2.6 + rnd(), 0.3, 0.38 + rnd() * 0.06, 0.22);
        }
      }
      else put(P.sangar, b.x, y - 0.2, b.z, b.yaw, b.w, b.h + 0.2, b.d, 1, 1, 1);
    }
  }

  private buildProps() {
    const t = this.world.terrain, gl = this.gl;
    const mk = (mb: MeshBuilder) => ({ mesh: uploadMesh(gl, mb, PROP_ATTR, PROP_INST), data: new InstanceData(10, 64) });
    const house = mk(M.buildHouse()), roofs = mk(M.buildRoof()), wall = mk(M.buildWall()), sangar = mk(M.buildSangar()), rubble = mk(M.buildRock()), scrub = mk(M.buildScrubClump());
    const put = (d: InstanceData, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, r = 1, g = 1, b = 1) => {
      const o = d.push(), a = d.arr;
      a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = yaw; a[o + 4] = sx; a[o + 5] = sy; a[o + 6] = sz; a[o + 7] = r; a[o + 8] = g; a[o + 9] = b;
    };
    this.boxProps = { house: house.data, roof: roofs.data, wall: wall.data, sangar: sangar.data, rubble: rubble.data };
    this.fillBoxes();
    // rocks in four shapes (rounded, angular, slab, split), each tinted a little, set into the ground
    const hsh = (x: number, z: number, k: number) => { const v = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); };
    const rockSets = [0, 1, 2, 3].map(k => mk(M.buildRockShape(k)));
    for (const r of t.rocks) {
      const k = Math.floor(hsh(r.x, r.z, 1) * 4) % 4, tint = 0.88 + hsh(r.x, r.z, 2) * 0.22, warm = hsh(r.x, r.z, 4) * 0.06;
      const sq = 0.8 + hsh(r.x, r.z, 5) * 0.4;
      put(rockSets[k].data, r.x, t.heightAt(r.x, r.z) - r.s * (k === 2 ? 0.06 : 0.15), r.z, r.yaw, r.s * sq, r.s * (k === 3 ? 0.95 : 0.8), r.s / sq, tint + warm, tint, tint - warm);
    }
    // trees by kind (terrain/flora.ts); each one its own shade
    const species: M.TreeSpecies[] = ['chinar', 'walnut', 'mulberry', 'poplar', 'willow', 'fruit', 'tamarisk', 'pine', 'oak', 'olive'];
    const grove = (sp: M.TreeSpecies, bare = false): Grove => {
      const mesh = ([0, 1, 2] as const).slice(bare ? 2 : 0).map(l => uploadMesh(gl, buildTree(sp, l, bare), LEAF_ATTR, PROP_INST));
      const g = { late: sp === 'pine' ? 2 : 1, mesh, data: new InstanceData(10, 64), seen: mesh.map(() => new InstanceData(10, 64)) }; this.groves.push(g); return g;
    };
    this.initLeaves();
    const kinds = new Set<string>(t.trees.map(tr => tr.kind === 'pine' ? 'pine' : tr.sp ?? '')), treeSets = new Map(species.filter(sp => kinds.has(sp) || sp === 'mulberry').map(sp => [sp, grove(sp)]));
    // in snow the broad-leaved trees stand bare (winter)
    const bareSets = new Map<M.TreeSpecies, Grove>();
    const setFor = (sp: M.TreeSpecies, tr: (typeof t.trees)[number]) => {
      if (!this.snowing || !bareInWinter(tr)) return treeSets.get(sp)!;
      if (!bareSets.has(sp)) bareSets.set(sp, grove(sp, true));
      return bareSets.get(sp)!;
    };
    for (const tr of t.trees) {
      const y = t.heightAt(tr.x, tr.z), v = 0.9 + hsh(tr.x, tr.z, 6) * 0.2, yaw = hsh(tr.x, tr.z, 7) * 6.28;
      if (tr.kind === 'scrub') { put(scrub.data, tr.x, y - 0.1, tr.z, yaw, tr.r * 0.75, tr.h, tr.r * 0.75, v, v, v * 0.95); continue; }
      const sp = (tr.kind === 'pine' ? 'pine' : species.includes(tr.sp as M.TreeSpecies) ? tr.sp : 'mulberry') as M.TreeSpecies;
      // a mulberry in a row of poplars has the poplar's footprint: draw it lower and rounder
      const row = sp === 'mulberry' && tr.h > 4 * tr.r, rr = row ? tr.r * 1.8 : tr.r, hh = row ? tr.h * 0.6 : tr.h;
      put(setFor(sp, tr).data, tr.x, y - (sp === 'pine' ? 0.3 : 0.1), tr.z, yaw, rr * 2.2, hh, rr * 2.2, v, v * (0.97 + hsh(tr.x, tr.z, 8) * 0.06), v);
    }
    // a camp's baggage: heaps of felt-wrapped loads, and stacked boxes
    const bale = mk(M.buildRock()), crate = mk(M.buildWall([0.5, 0.38, 0.24]));
    const FELT = [[0.95, 0.72, 0.5], [0.72, 0.62, 0.55], [1.15, 1.0, 0.75], [0.8, 0.5, 0.42]];
    for (const q of t.stores) for (let k = 0; k < 7; k++) {
      const top = k > 4, a = hsh(q.x, q.z, 20 + k), b = hsh(q.x, q.z, 40 + k), u = (top ? (k - 5.5) * 1.4 : (k - 2) * 1.35) + a * 0.3, v = (b - 0.5) * (top ? 0.3 : 1.1);
      const x = q.x + u * Math.cos(q.yaw) + v * Math.sin(q.yaw), z = q.z - u * Math.sin(q.yaw) + v * Math.cos(q.yaw), y = t.heightAt(x, z) + (top ? 0.62 : 0), c = FELT[Math.floor(a * 4) % 4];
      if (q.kind === 'boxes') put(crate.data, x, y - 0.03, z, q.yaw + (b - 0.5) * 0.3, 1.15, 0.65, 0.7, 0.85 + a * 0.3, 0.85 + a * 0.3, 0.85 + a * 0.25);
      else put(bale.data, x, y - 0.08, z, q.yaw + (b - 0.5), 1.25, 1.15, 0.95, c[0], c[1], c[2]);
    }
    // tents of a camp (campaign maps): canvas, each a little off-white
    const tentSets = [mk(M.buildTent(0)), mk(M.buildTent(1))];
    for (const tn of t.tents) {
      const v = 0.92 + hsh(tn.x, tn.z, 9) * 0.1;
      if (tn.kind === 1) put(tentSets[1].data, tn.x, t.heightAt(tn.x, tn.z) - 0.05, tn.z, tn.yaw, 4.2, 3.3, 4.2, v, v, v * 0.97);
      else put(tentSets[0].data, tn.x, t.heightAt(tn.x, tn.z) - 0.05, tn.z, tn.yaw, 4.4, 2.4, 3.2, v, v, v * 0.97);
    }
    const br = this.world.map.bridge, spans: { mesh: GPUMesh; data: InstanceData }[] = [];
    if (br) { const s = mk(buildBridge(br, t.waterLevel)); put(s.data, 0, 0, 0, 0, 1, 1, 1); spans.push(s); }
    this.props = [...spans, ...tentSets, bale, crate, { ...house, det: 'plaster' }, roofs, { ...wall, det: 'plaster' }, { ...sangar, det: 'rock' }, ...rockSets.map(r => ({ ...r, det: 'rock' as const })),
      scrub, { ...rubble, det: 'plaster' }];
    this.initCrops();
    // vineyards (Kandahar): rows of vines on mud ridges about 1.8 m high, 3 m apart
    const cropPlots = t.plots.filter(p => p.type === Ground.Vineyard);
    if (cropPlots.length) {
      const mb = new MeshBuilder(9);
      const inset = t.res * 0.55 + 0.4;
      for (const pl of cropPlots) {
        const H = 1.8, topA = [0.36, 0.45, 0.2], topB = [0.34, 0.3, 0.2], sideLo = [0.32, 0.27, 0.18], sideHi = [0.38, 0.46, 0.22];
        const c = Math.cos(pl.yaw), s = Math.sin(pl.yaw);
        const cu = pl.x * c - pl.z * s, cv = pl.x * s + pl.z * c;
        const hu = pl.w / 2 - inset, hv = pl.d / 2 - inset;
        if (hu < 2 || hv < 2) continue;
        const W = (u: number, v: number) => [u * c + v * s, -u * s + v * c];
        const nu = Math.max(1, Math.ceil(hu * 2 / 4));
        const nv = Math.max(1, Math.round(hv * 2 / 3));
        const tint = 0.94 + ((Math.abs(Math.round(pl.x * 3 + pl.z * 7)) % 10) / 100);
        // top: one strip per row, alternating tones, with a little per-vertex variation for texture
        for (let k = 0; k < nv; k++) {
          const v0 = cv - hv + (k / nv) * hv * 2, v1 = cv - hv + ((k + 1) / nv) * hv * 2;
          const col = k % 2 ? topA : topB, dip = k % 2 === 0 ? 0.9 : 0;
          const base = mb.count;
          for (let i = 0; i <= nu; i++) {
            const u = cu - hu + (i / nu) * hu * 2;
            for (const v of [v0, v1]) {
              const [x, z] = W(u, v);
              const n = Math.sin(x * 1.7 + z * 2.3) * 0.04;
              mb.vertex(x, t.heightAt(x, z) + H - dip, z, 0, 1, 0, (col[0] + n) * tint, (col[1] + n) * tint, col[2] * tint);
            }
          }
          for (let i = 0; i < nu; i++) { const a0 = base + i * 2; mb.tri(a0, a0 + 1, a0 + 2); mb.tri(a0 + 1, a0 + 3, a0 + 2); }
        }
        // sides: a skirt of stalks round the edge of the plot
        const corners: [number, number][] = [[cu - hu, cv - hv], [cu + hu, cv - hv], [cu + hu, cv + hv], [cu - hu, cv + hv]];
        for (let e = 0; e < 4; e++) {
          const [ua, va] = corners[e], [ub, vb] = corners[(e + 1) % 4];
          const L = Math.hypot(ub - ua, vb - va), n = Math.max(1, Math.ceil(L / 4));
          const [ox, oz] = W((ua + ub) / 2 - cu, (va + vb) / 2 - cv); const ol = Math.hypot(ox, oz) || 1;
          const base = mb.count;
          for (let i = 0; i <= n; i++) {
            const [x, z] = W(ua + (ub - ua) * i / n, va + (vb - va) * i / n);
            const g = t.heightAt(x, z);
            mb.vertex(x, g - 0.2, z, ox / ol, 0, oz / ol, sideLo[0] * tint, sideLo[1] * tint, sideLo[2] * tint);
            mb.vertex(x, g + H, z, ox / ol, 0, oz / ol, sideHi[0] * tint, sideHi[1] * tint, sideHi[2] * tint);
          }
          for (let i = 0; i < n; i++) { const a0 = base + i * 2; mb.tri(a0, a0 + 2, a0 + 1); mb.tri(a0 + 1, a0 + 2, a0 + 3); mb.tri(a0, a0 + 1, a0 + 2); mb.tri(a0 + 1, a0 + 3, a0 + 2); }
        }
      }
      const crop = { mesh: uploadMesh(gl, mb, PROP_ATTR, PROP_INST), data: new InstanceData(10, 1) };
      put(crop.data, 0, 0, 0, 0, 1, 1, 1);
      this.props.push(crop);
    }
    this.flagMesh = uploadMesh(gl, M.buildFlag(), PROP_ATTR, PROP_INST);
    this.initStandards();
    this.initGroundTextures();
    // flooded plots: a sheet of still water over the mud, inset from the banks, drawn with the river's water
    // shading so it mirrors the sky; each vertex sits a hand's breadth above the ground beneath it
    const floods = t.plots.filter(p => p.type === Ground.Flooded);
    if (floods.length) {
      const fm = new MeshBuilder(9);
      const inset = t.res * 0.55 + 0.6;
      for (const pl of floods) {
        const c = Math.cos(pl.yaw), sn = Math.sin(pl.yaw);
        const cu = pl.x * c - pl.z * sn, cv = pl.x * sn + pl.z * c;
        const hu = pl.w / 2 - inset, hv = pl.d / 2 - inset;
        if (hu < 2 || hv < 2) continue;
        const nu = Math.max(1, Math.ceil(hu * 2 / 3)), nv = Math.max(1, Math.ceil(hv * 2 / 3));
        // a level surface (water finds its level) a little above the plot's lowest ground, but never below the mud
        let lo = Infinity;
        for (let i = 0; i <= nu; i++) for (let k = 0; k <= nv; k++) { const u = cu - hu + i / nu * hu * 2, v = cv - hv + k / nv * hv * 2; lo = Math.min(lo, t.heightAt(u * c + v * sn, -u * sn + v * c)); }
        const base = fm.count;
        for (let k = 0; k <= nv; k++) for (let i = 0; i <= nu; i++) {
          const u = cu - hu + i / nu * hu * 2, v = cv - hv + k / nv * hv * 2;
          const x = u * c + v * sn, z = -u * sn + v * c;
          const tone = 0.95 + 0.05 * Math.sin(x * 0.7 + z * 1.1);
          fm.vertex(x, Math.max(lo + 0.25, t.heightAt(x, z) + 0.08), z, 0, 1, 0, 0.34 * tone, 0.43 * tone, 0.45 * tone);
        }
        for (let k = 0; k < nv; k++) for (let i = 0; i < nu; i++) { const a = base + k * (nu + 1) + i; fm.tri(a, a + nu + 1, a + 1); fm.tri(a + 1, a + nu + 1, a + nu + 2); }
      }
      this.floodMesh = uploadMesh(gl, fm, PROP_ATTR, PROP_INST);
      if (!this.waterData.n) { const o = this.waterData.push(), a = this.waterData.arr; a[o] = 0; a[o + 1] = 0; a[o + 2] = 0; a[o + 3] = 0; a[o + 4] = 1; a[o + 5] = 1; a[o + 6] = 1; a[o + 7] = 1; a[o + 8] = 1; a[o + 9] = 1; }
    }
    if (t.waterLevel > -1e8) {
      // the river's surface, only where there is water, on the ground's own grid so each corner knows its depth.
      // Per corner: the place along and across the stream, how broken the water is, its depth and the stream's bearing
      const { nx, nz, res } = t;
      const wm = new MeshBuilder(9), rv = this.world.map.riverOn, far = this.world.map.far ?? 0, wy = t.waterLevel;
      const bearing = (x: number) => rv ? Math.atan2(rv.z(x + 4) - rv.z(x - 4), 8) : 0;
      // riffles: stretches of broken water every couple of hundred metres
      const riffle = (x: number, z: number) => smoothstep(0.16, 0.36, fbm(x / 95, z / 60, 4242, 2));
      const put = (x: number, z: number, depth: number) => {
        const n = rv ? z - rv.z(x) : z, shoal = smoothstep(1.3, 0.35, depth);
        wm.vertex(x, wy, z, x, n, 0.26 + 0.65 * riffle(x, z) + 0.45 * shoal, depth, bearing(x), 0);
      };
      const gnd = (i: number) => t.under.get(i) ?? t.heights[i];
      const at = new Int32Array(nx * nz).fill(-1), wet = (i: number, j: number) => {
        const x = t.minX + i * res, z = t.minZ + j * res;
        return gnd(j * nx + i) < wy && (!rv || Math.abs(z - rv.z(x)) < rv.half(x) + 60);
      };
      const corner = (i: number, j: number) => {
        const idx = j * nx + i; if (at[idx] < 0) { at[idx] = wm.count; put(t.minX + i * res, t.minZ + j * res, wy - gnd(idx)); }
        return at[idx];
      };
      for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
        if (!wet(i, j) && !wet(i + 1, j) && !wet(i, j + 1) && !wet(i + 1, j + 1)) continue;
        const a = corner(i, j), b = corner(i + 1, j), c = corner(i, j + 1), d = corner(i + 1, j + 1);
        wm.tri(a, c, b); wm.tri(b, c, d);
      }
      // and on beyond the edges, a ribbon along its course
      if (rv) for (const sd of [-1, 1]) {
        const K = Math.ceil((far - t.width / 2) / 15), Q = 6;
        const o = wm.count;
        for (let k = 0; k <= K; k++) {
          const x = sd * (t.width / 2 - 2 + k * 15), zc = rv.z(x), w = rv.half(x) + 4;
          for (let q = 0; q <= Q; q++) { const u = q / Q * 2 - 1; put(x, zc + u * w, 2.6 * (1 - u * u)); }
          if (k < K) for (let q = 0; q < Q; q++) {
            const a = o + k * (Q + 1) + q, b = a + 1, c = a + Q + 1, d = c + 1;
            if (sd > 0) { wm.tri(a, b, c); wm.tri(b, d, c); } else { wm.tri(a, c, b); wm.tri(b, c, d); }
          }
        }
      }
      this.waterMesh = uploadMesh(gl, wm, PROP_ATTR, PROP_INST);
      if (!this.waterData.n) { const o = this.waterData.push(), a = this.waterData.arr; a[o] = 0; a[o + 1] = 0; a[o + 2] = 0; a[o + 3] = 0; a[o + 4] = 1; a[o + 5] = 1; a[o + 6] = 1; a[o + 7] = 1; a[o + 8] = 1; a[o + 9] = 1; }
    }
  }

  /** uploads a figure's levels of detail, closest first (the last serves for any that are missing) */
  private figSet(lods: MeshBuilder[], hold: Hold | null = null, foot: [number, number] | null = [0.5, 1.15], loose = false): FigSet {
    const mesh = lods.map(mb => uploadMesh(this.gl, mb, FIG_ATTR, FIG_INST));
    return { hold, loose, foot, mesh, data: mesh.map(() => new InstanceData(FIG_N, 32)), shadow: new InstanceData(FIG_N, 32), close: new InstanceData(FIG_N, 32) };
  }

  /** this frame's view, for leaving out figures off the screen and choosing how finely to draw the rest */
  private view = { vp: new Float32Array(16) as Float32Array, sx: 1, sy: 1, px: 1, near: 45, mid: 15, shadow: false };
  private setView(cam: RTSCamera, h: number, shadow: boolean) {
    const v = this.view, m = cam.vp;
    v.vp = m;
    // how far a metre reaches across the clip space, for the margin about each figure
    v.sx = Math.hypot(m[0], m[4], m[8]); v.sy = Math.hypot(m[1], m[5], m[9]);
    v.px = cam.proj[5] * h / 2 * 1.9; // a man's height in pixels at one metre (the field glass counts)
    // heights in pixels above which a man is drawn close-to and in middling detail
    [v.near, v.mid] = this.quality === 'high' ? [52, 15] : this.quality === 'medium' ? [80, 20] : [140, 28];
    v.shadow = shadow;
  }

  private fig(set: FigSet, x: number, y: number, z: number, yaw: number, c0: number[], c1: number[], c2: number[], c3: number[], phase: number, pose: number, t: number, scale: number, seed = 0, from = pose, blend = 1, duck = 0) {
    const v = this.view, R = 3.4; // the reach of a horse, a fallen man or a raised lance from his feet
    if (v.shadow) {
      const inside = (l: Float32Array) => Math.abs(l[0] * x + l[4] * y + l[8] * z + l[12]) < 1.02 && Math.abs(l[1] * x + l[5] * y + l[9] * z + l[13]) < 1.02;
      if (inside(this.lightVP)) this.putFig(set.shadow, x, y, z, yaw, c0, c1, c2, c3, phase, pose, t, scale, seed, from, blend, duck);
      if (this.nearOn && inside(this.nearVP)) this.putFig(set.close, x, y, z, yaw, c0, c1, c2, c3, phase, pose, t, scale, seed, from, blend, duck);
    }
    const m = v.vp, w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w < -R) return;
    if (Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > w + R * (v.sx + 1) || Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > w + R * (v.sy + 1)) return;
    const px = v.px / Math.max(w, 0.5), lod = Math.min(px > v.near ? 0 : px > v.mid ? 1 : 2, set.mesh.length - 1);
    if (px > 16 && set.foot && pose !== POSE.RIDE && pose !== POSE.RIDE_CUT && !(set.hold && pose === POSE.RIDE_CHARGE)) this.patch(set, x, y, z, yaw, pose, t, seed, from, Math.min(1, (px - 16) / 14));
    this.putFig(set.data[lod], x, y, z, yaw, c0, c1, c2, c3, phase, pose, t, scale, seed, from, blend, duck);
  }

  /** where he meets the ground it is always a little darker, sun or no sun, shadow map or none */
  private patchData = new InstanceData(9, 256); private patchMesh!: GPUMesh; private progPatch!: WebGLProgram; private uPa!: U;
  private patch(set: FigSet, x: number, y: number, z: number, yaw: number, pose: number, t: number, seed: number, from: number, k: number) {
    const T = this.world.terrain;
    let [w, l] = set.foot!, dark = 0.62 * k;
    if (y - T.heightAt(x, z) > 0.3) return; // carried, or in the air
    if (from === THROWN) { this.pushPatch(x, z, yaw, 0.5, 1.2, dark * 0.85); return; }
    if (pose === (set.hold ? POSE.DEAD : 10)) {
      // the fallen: under the length of him
      const [dx, dz] = this.fallsTo(!!set.hold, yaw, seed, from), f = 0.9 * clamp((t - 0.4) * 2, 0, 1);
      x += dx * f; z += dz * f; yaw = Math.atan2(dx, dz); [w, l] = set.hold ? [0.42, 1.0] : [1.25, 1.1]; dark *= 0.85;
    } else if (pose === POSE.KNEEL || pose === POSE.KNEEL_AIM || pose === POSE.KNEEL_LOAD) l = 0.55;
    this.pushPatch(x, z, yaw, w * 1.2, l * 1.2, dark);
  }
  private pushPatch(x: number, z: number, yaw: number, w: number, l: number, dark: number) {
    const T = this.world.terrain, h = T.heightAt(x, z), o = this.patchData.push(), a = this.patchData.arr;
    a[o] = x; a[o + 1] = h; a[o + 2] = z; a[o + 3] = yaw; a[o + 4] = w; a[o + 5] = l;
    a[o + 6] = (T.heightAt(x + 0.5, z) - h) * 2; a[o + 7] = (T.heightAt(x, z + 0.5) - h) * 2; a[o + 8] = dark;
  }
  /** those sent flying by shellfire, and where they came to lie */
  private flying = new WeakMap<Soldier, Thrown>();
  private throwGround = { heightAt: (x: number, z: number) => this.world.terrain.heightAt(x, z), wallAt: (x: number, z: number) => this.world.terrain.block[this.world.terrain.idxAt(x, z)] };
  /** men bowled over by a shell but not hurt: down, up again and back to their place. Only seen: the battle goes on
   *  reckoning them where they stood. `rise`: when he starts to get up; then, on his feet, dx,dz: how far he is from his place */
  private knocked = new WeakMap<Soldier, { f: Thrown; rise: number; dx: number; dz: number; run: boolean; phase: number; t: number }>();
  /** the dead who fell on their way back to their place */
  private astray = new WeakMap<Soldier, [number, number]>();
  private knockDown() {
    const w = this.world, t = w.terrain;
    for (const b of this.effects.blasts) {
      const R = b.n ? 6.5 * Math.sqrt(b.n) : 1.8;
      for (const u of w.units) {
        if (u.removed || u.def.baggage || Math.hypot(u.cx - b.x, u.cz - b.z) > u.radius + 60) continue;
        for (const s of u.soldiers) {
          const d = Math.hypot(s.x - b.x, s.z - b.z);
          if (d > R || !s.alive || s.gone || s.kind !== 'man' || s.engaged || this.knocked.has(s) || t.block[t.idxAt(s.x, s.z)] > 0.3) continue;
          const near = 1 - d / R;
          if (Math.random() > (0.25 + 0.7 * near) * (1 - manCoverFrom(w, s.x, s.z, b.x, b.z)) * (s.kneel ? 0.7 : 1)) continue;
          this.knocked.set(s, { f: new Thrown({ x: s.x, z: s.z, v: s.v, blast: { x: b.x, z: b.z, k: b.n ? 0.2 + 0.55 * near : 0.25 } }, this.throwGround, w.time), rise: 0, dx: 0, dz: 0, run: false, phase: 0, t: w.time });
        }
      }
    }
    this.effects.blasts.length = 0;
  }
  /** draws a man who has been knocked down; false once he is back in his place */
  private drawKnocked(s: Soldier, u: Unit, kind: FigureKind, me: ManLook, x: number, z: number, scale: number): boolean {
    const q = this.knocked.get(s)!, now = this.world.time, f = q.f, H = 0.86 * scale, T = this.world.terrain, set = this.manData(u.def, kind), dt = Math.min(0.2, Math.max(0, now - q.t));
    q.t = now;
    if (!q.run) {
      if (!f.still) f.to(now);
      if (f.still && !q.rise) q.rise = now + 0.4 + 1.8 * ((s.v * 61.3) % 1);
      const e = q.rise ? clamp((now - q.rise) / 1.5, 0, 1) : 0;
      if (e < 1) {
        // up over his own feet, doubled up on the way
        const k = smoothstep(0, 1, e), up = Math.round(f.tip / (Math.PI * 2)) * Math.PI * 2, tip = f.tip + (up - f.tip) * k, bent = Math.sin(Math.PI * k) * 0.85, back = (Math.sin(tip) - Math.sin(f.tip)) * H;
        const px = f.x + Math.sin(f.yaw) * back, pz = f.z + Math.cos(f.yaw) * back;
        this.fig(set, px, k ? f.y + (T.heightAt(px, pz) + H - f.y) * Math.max(0, Math.cos(tip)) - bent * 0.12 : f.y, pz, f.yaw, me.coat, me.trousers, me.head, me.skin, tip, POSE.DEAD, f.still ? 9 : 0, scale, me.seed, THROWN, 1 + Math.max(bent, clamp(f.flop, 0, 1) * (1 - k)), f.roll * (1 - k));
        return true;
      }
      const back = -Math.sin(f.tip) * H;
      q.run = true; q.dx = f.x + Math.sin(f.yaw) * back - x; q.dz = f.z + Math.cos(f.yaw) * back - z; me.pose = me.from = me.next = POSE.STAND; me.since = now;
    }
    const left = Math.hypot(q.dx, q.dz), v = 2.7, step = v * dt;
    if (left <= step + 0.15) { this.knocked.delete(s); return false; }
    q.dx -= q.dx / left * step; q.dz -= q.dz / left * step;
    const pace = v + s.speed; q.phase += pace * dt * Math.PI / strideOf(pace);
    const px = x + q.dx, pz = z + q.dz, k = this.settle(me, POSE.RUN);
    this.fig(set, px, T.heightAt(px, pz), pz, Math.atan2(-q.dx, -q.dz), me.coat, me.trousers, me.head, me.skin, q.phase, me.pose, strideOf(pace), scale, me.seed, me.from, k);
    return true;
  }
  /** struck dead or wounded while down, he stays where he lies */
  private diedDown(s: Soldier) {
    const q = this.knocked.get(s)!; this.knocked.delete(s);
    if (q.run) this.astray.set(s, [q.dx, q.dz]); else this.flying.set(s, q.f);
  }
  private sendFlying(s: Soldier, u: Unit, kind: FigureKind, me: ManLook, scale: number, up = 0) {
    let f = this.flying.get(s);
    if (!f) this.flying.set(s, f = new Thrown(s, this.throwGround, s.deathT, up));
    const was = f.still; if (!was) f.to(this.world.time);
    if (!was && f.still) this.effects.stain(f.x, f.z);
    this.fig(this.manData(u.def, kind), f.x, f.y, f.z, f.yaw, me.coat, me.trousers, me.head, me.skin, f.tip, POSE.DEAD, f.still ? 9 : 0, scale, me.seed, THROWN, 1 + clamp(f.flop, 0, 1), f.roll);
  }
  /** which way along the ground a man (or horse) goes down: as in FIG_VS, on his back, his face or his left side */
  private fallsTo(man: boolean, yaw: number, seed: number, from: number): [number, number] {
    let ox = -1, oz = 0;
    if (man) {
      const own = (q: number) => seed * q - Math.floor(seed * q), o = own(29.7), turn = (own(83.3) - 0.5) * 1.6;
      const way = from === POSE.RUN || from === POSE.CHARGE ? (o < 0.75 ? 1 : 2) : o < 0.42 ? 0 : o < 0.72 ? 1 : 2;
      const [x, z] = way === 0 ? [0, -1] : way === 1 ? [0, 1] : [-1, 0], c = Math.cos(turn), s = Math.sin(turn);
      ox = x * c - z * s; oz = x * s + z * c;
    }
    return [ox * Math.cos(yaw) + oz * Math.sin(yaw), -ox * Math.sin(yaw) + oz * Math.cos(yaw)];
  }
  /** how the ground rises that way (radians), so the fallen lie along a slope and not into it */
  private rise(man: boolean, x: number, z: number, yaw: number, seed: number, from: number): number {
    const [dx, dz] = this.fallsTo(man, yaw, seed, from), T = this.world.terrain;
    return clamp(Math.atan((T.heightAt(x + dx * 1.5, z + dz * 1.5) - T.heightAt(x, z)) / 1.5), -0.9, 0.9);
  }
  private drawPatches(cam: RTSCamera): number {
    const gl = this.gl;
    // blood stains: spread out over a few seconds, shrink away after about two minutes
    for (const s of this.effects.stains) {
      const k = s.s * Math.min(1, 0.35 + s.age / 4) * (s.age > 110 ? Math.max(0, 1 - (s.age - 110) / 40) : 1);
      if (k > 0.01) this.pushPatch(s.x, s.z, s.yaw, k * 1.1, k * 0.9, 1.05 + s.shade * 0.5);
    }
    if (!this.patchData.n) return 0;
    gl.useProgram(this.progPatch); gl.uniformMatrix4fv(this.uPa.uVP, false, cam.vp);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-2, -4);
    drawInstanced(gl, this.patchMesh, this.patchData);
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.enable(gl.CULL_FACE); gl.depthMask(true); gl.disable(gl.BLEND);
    return 1;
  }
  private initPatches() {
    const gl = this.gl, mb = new MeshBuilder(2);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) mb.vertex(x, y);
    mb.tri(0, 1, 2); mb.tri(0, 2, 3);
    this.patchMesh = uploadMesh(gl, mb, [{ loc: 0, size: 2 }], [{ loc: 4, size: 4 }, { loc: 5, size: 4 }, { loc: 6, size: 1 }]);
    this.progPatch = createProgram(gl, S.PATCH_VS, S.PATCH_FS); this.uPa = uniforms(gl, this.progPatch, ['uVP']);
  }
  private putFig(d: InstanceData, x: number, y: number, z: number, yaw: number, c0: number[], c1: number[], c2: number[], c3: number[], phase: number, pose: number, t: number, scale: number, seed: number, from: number, blend: number, duck: number) {
    const o = d.push(), a = d.arr;
    a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = yaw;
    a[o + 4] = c0[0]; a[o + 5] = c0[1]; a[o + 6] = c0[2];
    a[o + 7] = c1[0]; a[o + 8] = c1[1]; a[o + 9] = c1[2];
    a[o + 10] = c2[0]; a[o + 11] = c2[1]; a[o + 12] = c2[2];
    a[o + 13] = c3[0]; a[o + 14] = c3[1]; a[o + 15] = c3[2];
    a[o + 16] = phase; a[o + 17] = pose; a[o + 18] = t; a[o + 19] = scale; a[o + 20] = seed; a[o + 21] = from; a[o + 22] = blend; a[o + 23] = duck;
  }

  /** no two men quite alike: cloth faded or fresh, skin lighter or darker, a little taller or shorter; tribesmen, who
   *  wore their own clothes, also differ in the colour of shirt and turban. Fixed for each man by his own number. */
  /** the props that show in a view (the camera's, or the sun's), into p.seen; those too small to see are left out */
  private seeProp(p: Prop, m: Float32Array, minPx: number): InstanceData {
    const d = p.data; if (d.n < 2) return d; // (single whole-map meshes: crops, bridge)
    if (p.r === undefined) { p.r = Math.hypot(p.mesh.reach![0], p.mesh.reach![2]); p.h = p.mesh.reach![1]; }
    const o = p.seen ??= new InstanceData(d.stride, d.n), a = d.arr, sx = Math.hypot(m[0], m[4], m[8]), sy = Math.hypot(m[1], m[5], m[9]);
    o.reset();
    for (let i = 0, k = 0; i < d.n; i++, k += d.stride) {
      const h = p.h! * a[k + 5], R = Math.max(p.r * Math.max(a[k + 4], a[k + 6]), h * 0.5), x = a[k], y = a[k + 1] + h * 0.5, z = a[k + 2];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w < -R || Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > w + R * (sx + 1) || Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > w + R * (sy + 1)) continue;
      if (minPx && R * this.view.px < minPx * w) continue;
      const q = o.push(), b = o.arr; for (let j = 0; j < d.stride; j++) b[q + j] = a[k + j];
    }
    this.stats.propTris += p.mesh.count / 3 * o.n;
    return o;
  }
  private initLeaves() {
    const gl = this.gl; this.leafTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.leafTex);
    leafTexture().forEach((d, l) => gl.texImage3D(gl.TEXTURE_2D_ARRAY, l, gl.RGBA8, LEAF_SIZE >> l, LEAF_SIZE >> l, LEAF_LAYERS, 0, gl.RGBA, gl.UNSIGNED_BYTE, d));
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }
  /** the trees in a view, each at the level of detail its height on the camera's screen deserves */
  private drawTrees(cam: RTSCamera, sun?: Float32Array): number {
    const gl = this.gl, shadow = !!sun, m = sun ?? cam.vp, u = shadow ? this.dLf : this.uLf, wind = this.world.scenario.wind, wl = Math.hypot(wind.x, wind.z), px = this.view.px / 1.9;
    // heights in pixels: leaves above the first, plain crowns above the second, nothing below the third
    const [near, mid] = this.quality === 'high' ? [28, 14] : this.quality === 'medium' ? [55, 24] : [160, 50];
    const sx = Math.hypot(m[0], m[4], m[8]), sy = Math.hypot(m[1], m[5], m[9]);
    gl.useProgram(shadow ? this.depthLeaf : this.progLeaf);
    if (shadow) gl.uniformMatrix4fv(u.uVP, false, m); else this.setLit(u, cam.vp, cam);
    gl.uniform4f(u.uWind, wl > 0.01 ? wind.x / wl : 1, wl > 0.01 ? wind.z / wl : 0, clamp(0.45 + wl * 0.25, 0.45, 1.8), this.clock % 3600);
    gl.uniform4f(u.uEye, cam.ex, cam.ey, cam.ez, px);
    gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.leafTex); gl.uniform1i(u.uLeaf, 8); gl.activeTexture(gl.TEXTURE0);
    const soft = !shadow && this.painterly && !!this.sceneMS;
    if (!shadow) { gl.uniform1f(u.uCover, soft ? 1 : 0); if (soft) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.disable(gl.CULL_FACE); }
    let calls = 0;
    for (const g of this.groves) {
      const d = g.data, a = d.arr; for (const s of g.seen) s.reset();
      for (let i = 0, k = 0; i < d.n; i++, k += 10) {
        const h = a[k + 5], R = Math.max(a[k + 4] * 0.62, h * 0.55), x = a[k], y = a[k + 1] + h * 0.5, z = a[k + 2], w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w < -R || Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > w + R * (sx + 1) || Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > w + R * (sy + 1)) continue;
        const tall = h * px / Math.max(1, Math.hypot(a[k] - cam.ex, a[k + 1] - cam.ey, a[k + 2] - cam.ez)); if (tall < 1.5) continue;
        // (the light's view of a far tree makes do with its plain crown)
        const s = g.seen[Math.min(g.seen.length - 1, tall > near * g.late * (shadow ? 5 : 1) ? 0 : tall > mid * g.late * (shadow ? 3 : 1) ? 1 : 2)], q = s.push(), b = s.arr; for (let j = 0; j < 10; j++) b[q + j] = a[k + j];
      }
    }
    // the nearest first, so that they hide what is behind them
    for (let l = 0; l < 3; l++) for (const g of this.groves) {
      const s = g.seen[l]; if (!s || !s.n) continue;
      gl.uniform1f(u.uNear, near * g.late); drawInstanced(gl, g.mesh[l], s, true); calls++; this.stats.propTris += g.mesh[l].count / 3 * s.n;
    }
    if (!shadow) { if (soft) gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.enable(gl.CULL_FACE); }
    return calls;
  }
  private crops: CropPlot[] = []; private cropBlock: GPUMesh | null = null; private cropOne = new InstanceData(CROP_N, 1);
  private tufts: GPUMesh[] = []; private tuftData = [new InstanceData(CROP_N, 256), new InstanceData(CROP_N, 256)];
  private progCrop!: WebGLProgram; private uCr!: U; private cropTex!: WebGLTexture;
  private initCrops() {
    const gl = this.gl, b = buildCrops(this.world.terrain, this.snowing); if (!b) return;
    this.crops = b.plots; this.cropBlock = uploadMesh(gl, b.block, CROP_ATTR, CROP_INST);
    const o = this.cropOne.push(); this.cropOne.arr.fill(0, o, o + CROP_N); this.cropOne.arr.fill(1, o + 8, o + 11);
    this.tufts = [buildTuft(44), buildTuft(18)].map(m => uploadMesh(gl, m, CROP_ATTR, CROP_INST));
    this.progCrop = createProgram(gl, S.CROP_VS, S.CROP_FS); this.uCr = uniforms(gl, this.progCrop, [...LIT_UNIFORMS, 'uWind', 'uEye', 'uNearR', 'uLeaf', 'uCover']);
    this.cropTex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.cropTex);
    cropTexture().forEach((d, l) => gl.texImage3D(gl.TEXTURE_2D_ARRAY, l, gl.RGBA8, CROP_SIZE >> l, CROP_SIZE >> l, 3, 0, gl.RGBA, gl.UNSIGNED_BYTE, d));
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }
  /** standing crops: the blocks, and tufts of stalks about the camera */
  private drawCrops(cam: RTSCamera): number {
    if (!this.cropBlock) return 0;
    const gl = this.gl, u = this.uCr, m = cam.vp, wind = this.world.scenario.wind, wl = Math.hypot(wind.x, wind.z), sx = Math.hypot(m[0], m[4], m[8]), sy = Math.hypot(m[1], m[5], m[9]);
    const R = this.quality === 'high' ? 70 : this.quality === 'medium' ? 45 : 0;
    for (const d of this.tuftData) d.reset();
    if (R) for (const p of this.crops) {
      if (Math.hypot(p.x - cam.ex, p.z - cam.ez) > p.r + R) continue;
      const a = p.tiles;
      for (let k = 0; k < a.length; k += CROP_N) {
        const x = a[k], y = a[k + 1], z = a[k + 2], d = Math.hypot(x - cam.ex, z - cam.ez); if (d > R * 0.95 || Math.abs(y - cam.ey) > R) continue;
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (w < -2.5 || Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > w + 2.5 * (sx + 1) || Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > w + 2.5 * (sy + 1)) continue;
        const t = this.tuftData[d < R * 0.42 ? 0 : 1], q = t.push(); for (let j = 0; j < CROP_N; j++) t.arr[q + j] = a[k + j];
      }
    }
    gl.useProgram(this.progCrop); this.setLit(u, cam.vp, cam);
    gl.uniform4f(u.uWind, wl > 0.01 ? wind.x / wl : 1, wl > 0.01 ? wind.z / wl : 0, clamp(0.45 + wl * 0.25, 0.45, 1.6), this.clock % 3600);
    gl.uniform3f(u.uEye, cam.ex, cam.ey, cam.ez); gl.uniform1f(u.uNearR, R);
    gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.cropTex); gl.uniform1i(u.uLeaf, 8); gl.activeTexture(gl.TEXTURE0);
    const soft = this.painterly && !!this.sceneMS; gl.uniform1f(u.uCover, soft ? 1 : 0);
    if (soft) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.disable(gl.CULL_FACE);
    let calls = 0;
    this.tufts.forEach((t, i) => { const d = this.tuftData[i]; if (d.n) { drawInstanced(gl, t, d); calls++; this.stats.propTris += t.count / 3 * d.n; } });
    drawInstanced(gl, this.cropBlock, this.cropOne, false); this.stats.propTris += this.cropBlock.count / 3;
    if (soft) gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.enable(gl.CULL_FACE);
    return calls + 1;
  }
  /** the ground in square tiles, so that only those in the view are drawn */
  private tiles: { at: number; n: number; x: number; y: number; z: number; r: number }[] = [];
  private drawGround(m: Float32Array): number {
    const gl = this.gl, sx = Math.hypot(m[0], m[4], m[8]), sy = Math.hypot(m[1], m[5], m[9]), size = this.terrainMesh.indexType === gl.UNSIGNED_INT ? 4 : 2;
    let calls = 0, at = -1, n = 0;
    const flush = () => { if (n) { gl.drawElements(gl.TRIANGLES, n, this.terrainMesh.indexType, at * size); calls++; } n = 0; };
    for (const t of this.tiles) {
      const w = m[3] * t.x + m[7] * t.y + m[11] * t.z + m[15];
      if (w < -t.r || Math.abs(m[0] * t.x + m[4] * t.y + m[8] * t.z + m[12]) > w + t.r * (sx + 1) || Math.abs(m[1] * t.x + m[5] * t.y + m[9] * t.z + m[13]) > w + t.r * (sy + 1)) continue;
      if (n && at + n === t.at) n += t.n; else { flush(); at = t.at; n = t.n; }
    }
    flush();
    return calls;
  }
  /** gun smoke and dust for this view: puffs off the screen are left out; one that the eye is inside fades away; and
   *  where a bank lies many puffs deep (at eye level in a firing line) fewer, thicker ones stand for the whole */
  private smokeData = new Float32Array(9000 * 8);
  private seeSmoke(cam: RTSCamera, cw: number, ch: number): number {
    const d = this.effects.data, o = this.smokeData, m = cam.vp, k = ch * cam.proj[5] / 2;
    let n = 0, area = 0;
    for (let i = 0; i < this.effects.count; i++) {
      const s = i * 8, x = d[s], y = d[s + 1], z = d[s + 2], w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w < 0.1) continue;
      const R = d[s + 3] * 0.5, fire = d[s + 7] > 1.5;
      const ax = Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, ay = Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
      const wide = Math.min(640, d[s + 3] * k / w);
      if (ax > 1 + wide / cw || ay > 1 + wide / ch) continue;
      let a = d[s + 7];
      if (!fire && R > 0.6) { a *= smoothstep(R * 0.35, R * 1.5, w); if (a < 0.012) continue; }
      const q = n * 8; for (let j = 0; j < 7; j++) o[q + j] = d[s + j]; o[q + 7] = a; n++;
      if (wide > 60 && !fire) area += wide * wide * 0.6;
    }
    const over = area / (cw * ch * SMOKE_SCREENS);
    this.stats.smoke = area / (cw * ch);
    if (over <= 1) return n;
    const keep = 1 / over; let out = 0; area = 0;
    for (let i = 0; i < n; i++) {
      const q = i * 8, w = m[3] * o[q] + m[7] * o[q + 1] + m[11] * o[q + 2] + m[15], wide = Math.min(640, o[q + 3] * k / w); let a = o[q + 7];
      if (wide > 60 && a < 1.5) {
        const id = (Math.floor(o[q + 4] / 4) * 0.6180339) % 1, share = clamp((keep * 1.1 - id) / 0.1, 0, 1); // (fading in and out, not popping)
        if (share <= 0) continue;
        a = (1 - Math.pow(1 - Math.min(a, 0.97), Math.min(over, 5))) * share; area += wide * wide * 0.6;
      }
      const r = out * 8; if (r !== q) for (let j = 0; j < 7; j++) o[r + j] = o[q + j]; o[r + 7] = a; out++;
    }
    this.stats.smoke = area / (cw * ch);
    return out;
  }

  private look(s: Soldier, def: UnitTypeDef, isOff: boolean): ManLook {
    let l = this.looks.get(s);
    if (l && l.off === isOff) return l;
    const h = (k: number) => { const f = s.v * k + 0.37; return f - Math.floor(f); };
    const un = def.uniform, tribal = def.discipline === 'irregular';
    const tint = (c: { r: number; g: number; b: number }, k: number, to?: number[], f = 0) => [c.r, c.g, c.b].map((q, i) => Math.min(1, (to ? q + (to[i] - q) * f : q) * k));
    const pick = (list: number[][], k: number) => list[Math.floor(h(k) * list.length)];
    const fade = tribal ? 0.82 + 0.34 * h(71.3) : 0.9 + 0.2 * h(71.3), dust = [0.66, 0.58, 0.44];
    // ghazis wore white; the rest undyed, dusty, brown, grey or indigo cloth
    const white = def.id === 'ghazi';
    // the Emir's regulars: scarlet long since gone to brick and rust, whites the colour of the road, and here and there
    // a man in his own brown coat; British khaki, dyed by the company in the bazaar, never two shades alike
    const emir = false, mix3 = (a: number[], b: number[], f: number) => a.map((q, i) => q + (b[i] - q) * f);
    const coat = tribal && !white ? tint(un.coat, fade, pick(TRIBAL_CLOTH, 113.7), 0.45)
      : emir ? mix3(mix3(h(61.7) < 0.1 ? [0.42, 0.33, 0.23] : tint(un.coat, 0.8 + 0.4 * h(71.3)), un.coat.r > un.coat.b * 2 ? [0.5, 0.29, 0.21] : [0.38, 0.38, 0.38], 0.1 + 0.55 * h(23.9)), dust, 0.05 + 0.3 * h(29.9))
      : mix3(tint(un.coat, 0.86 + 0.26 * h(71.3)), h(23.9) < 0.5 ? [0.6, 0.56, 0.45] : [0.58, 0.46, 0.3], 0.35 * h(29.9));
    const head = tribal && !white ? tint(un.headgear, 0.88 + 0.22 * h(47.1), pick(TRIBAL_TURBAN, 171.9), 0.6) : tint(un.headgear, 0.93 + 0.12 * h(47.1), dust, 0.1 * h(31.7));
    l = {
      off: isOff, coat: isOff ? coat.map(q => q * 0.72) : coat, head: isOff ? head.map(q => q * 0.9) : head,
      trousers: tint(un.trousers, 0.84 + 0.2 * h(83.9), emir ? [0.6, 0.53, 0.41] : dust, emir ? 0.2 + 0.5 * h(19.3) : 0.3 * h(19.3)),
      skin: tint(un.skin, 0.84 + 0.26 * h(97.1)),
      // mostly shades of the unit's horses, with some chestnuts, blacks and greys
      horse: un.horse ? tint(un.horse, 0.8 + 0.45 * h(53.3), pick(HORSE_COATS, 139.1), 0.55) : [0.4, 0.3, 0.2],
      size: 0.95 + 0.1 * h(41.9), seed: 0.001 + s.v * 0.998,
      pose: l?.pose ?? -1, from: l?.from ?? 0, since: l?.since ?? -9, next: l?.next ?? -1, nextT: l?.nextT ?? 0, aim: l?.aim ?? 0, shotT: l?.shotT ?? -999, duckT: l?.duckT ?? -9,
    };
    this.looks.set(s, l);
    return l;
  }

  /** a man on foot: what he should be doing now. A soldier in a firing unit fires, reloads after his weapon's fashion,
   *  and comes up to the aim again; the shot itself is the battle's (s.aimT), this only shows it */
  private footPose(u: Unit, s: Soldier, l: ManLook, armed: boolean): number {
    const now = this.world.time, down = s.kneel, own = l.seed;
    if (s.aimT > l.aim + 0.05) l.shotT = now;
    l.aim = Math.max(0, s.aimT);
    if (!s.alive) return POSE.DEAD;
    if (s.climb) return POSE.RUN; // (hand and foot on the wall)
    if (s.engaged) return POSE.MELEE;
    if (s.speed > 2.2) return u.charging ? POSE.CHARGE : POSE.RUN;
    if (s.speed > 0.3 && !(down && s.speed < 1.2)) return u.charging ? POSE.CHARGE : POSE.WALK; // a kneeling man shuffling a pace to close up stays down
    if (armed && now - (s.haltT ?? -9) < 0.7) return POSE.AIM; // stopped out of a moving band for a shot
    const arm = u.def.firearm ? FIREARMS[u.def.firearm] : null;
    if (armed && arm && u.shotsFired > 0) {
      const since = now - l.shotT, load = arm.loading === 'muzzle' ? 8 + own * 4 : 3.2 + own * 1.4;
      if (since < 0.75) return down ? POSE.KNEEL_AIM : POSE.AIM;
      if (since < 0.75 + load) return down ? POSE.KNEEL_LOAD : POSE.LOAD;
      if (now - u.firedT < 20) {
        // loaded: a volley company comes up to the present together; at independent fire each man picks his moment
        const up = u.fireMode === 'volley' ? true : Math.sin(now * 0.45 + own * 50) > -0.1;
        return up ? (down ? POSE.KNEEL_AIM : POSE.AIM) : down ? POSE.KNEEL : POSE.READY;
      }
    } else if (!armed && s.officer >= 0 && u.firearm && u.shotsFired > 0 && now - u.firedT < 2.5) return POSE.AIM; // pointing out the mark
    if (down) return POSE.KNEEL;
    // standing about: regulars mostly at the order, tribesmen as they please; each man changes now and then
    const easy = u.def.discipline === 'irregular' ? 0.1 : u.fireTarget ? 2 : 0.72;
    return Math.sin(now * 0.05 + own * 77) > easy ? POSE.EASY : POSE.STAND;
  }

  /** moves him on from pose to pose: each man a moment after his neighbour, no change cut short, falls at once */
  private settle(l: ManLook, want: number): number {
    const now = this.world.time;
    if (l.pose < 0) { l.pose = l.from = l.next = want; l.since = now - 9; return 1; }
    if (want !== l.next) { l.next = want; l.nextT = now + (want === POSE.AIM || want === POSE.KNEEL_AIM || want === POSE.MELEE ? 0.05 : 0.3) * l.seed; }
    const quick = l.pose === POSE.AIM || l.pose === POSE.KNEEL_AIM || l.pose === POSE.MELEE ? 0.22 : 0.4;
    const k = (now - l.since) / quick;
    const shot = now - l.shotT < 0.1 && (want === POSE.AIM || want === POSE.KNEEL_AIM);
    if (l.next !== l.pose && (want === POSE.DEAD || shot || (k >= 1 && now >= l.nextT))) { l.from = l.pose; l.pose = l.next; l.since = now; return shot ? 0.6 : 0; }
    return clamp(k, 0, 1);
  }

  /** men wince and duck as shot passes close, and when a man beside them is hit; it never moves them (0–1) */
  private hits: { x: number; z: number; t: number; u: Unit }[] = [];
  private ducking(u: Unit, s: Soldier, l: ManLook, x: number, z: number, dt: number): number {
    const now = this.world.time, busy = s.engaged || u.charging || now - l.shotT < 0.5;
    if (!busy && now - l.duckT > 2.5) {
      if (Math.random() < dt * 0.0035 * Math.max(0, u.suppression - 8)) l.duckT = now;
      else for (const h of this.hits) if (h.u === u && now - h.t < 0.2 && now >= h.t && Math.abs(h.x - x) < 2.6 && Math.abs(h.z - z) < 2.6) { if (Math.random() < 0.6) l.duckT = now; else l.duckT = now - 2; break; }
    }
    const t = now - l.duckT, deep = 0.45 + 0.55 * ((l.seed * 61.7 + l.duckT) % 1);
    return t < 0 || t > 1.3 ? 0 : deep * Math.min(1, t / 0.12) * (1 - clamp((t - 0.45) / 0.85, 0, 1));
  }

  /** the figure of a man of this unit type carrying this weapon */
  private manData(def: UnitTypeDef, kind: FigureKind): FigSet {
    const key = def.id + '|' + kind;
    let f = this.figs.get(key);
    if (!f) { f = this.figSet([buildFigure(def, kind, 0), buildFigure(def, kind, 1), buildFigure(def, kind, 2)], holdOf(def, kind), [0.36, 0.42], def.discipline === 'irregular'); this.figs.set(key, f); }
    return f;
  }

  /** how far a man getting over a wall is off the ground: up a high one hand over hand, or scrambling across a low one */
  private overWall(s: Soldier, x: number, z: number): number {
    const c = s.climb;
    if (c) { const k = c.t / c.T; return (c.h - 0.3) * (k < 0.55 ? smoothstep(0, 1, k / 0.55) : k < 0.75 ? 1 : 1 - smoothstep(0, 1, (k - 0.75) / 0.25)); }
    if (s.speed < 0.3) return 0;
    const t = this.world.terrain, b = t.block[t.idxAt(x, z)]; if (b < 0.7 || b >= HIGH_WALL) return 0;
    const w = t.insideBox(x, z, 0.7); if (!w || w.h >= HIGH_WALL || w.kind === 'house' || w.kind === 'tower' || w.kind === 'abatis') return 0;
    const cs = Math.cos(w.yaw), sn = Math.sin(w.yaw), lx = Math.abs((x - w.x) * cs - (z - w.z) * sn) - w.w / 2, lz = Math.abs((x - w.x) * sn + (z - w.z) * cs) - w.d / 2;
    return w.h * smoothstep(0, 1, 1 - Math.max(0, lx, lz) / 0.7);
  }

  private gatherUnits(alpha: number, dt: number) {
    for (const f of this.figSets()) { f.shadow.reset(); f.close.reset(); for (const d of f.data) d.reset(); }
    const w = this.world, t = w.terrain;
    this.turn = Math.min(0.1, dt) * 1.5; this.poleData.reset(); this.clothData.reset(); this.patchData.reset(); this.knockDown();
    let n = 0;
    for (const u of w.units) {
      const visible = (u.side === w.playerSide || u.spotted[w.playerSide]) && !u.removed;
      const mule = [0.42, 0.34, 0.27];
      // the standard bearer: an officer if one is left, else the first man
      const bearer = u.hasStandard && visible ? (u.soldiers.find(s => s.alive && s.officer >= 0 && s.kind !== 'gun') ?? u.soldiers.find(s => s.alive && s.kind !== 'gun')) : undefined;
      let si = -1;
      for (const s of u.soldiers) {
        si++;
        if (s.gone || (s.alive && !visible)) continue;
        const sword = s.officer < 0 && carriesSword(u.def, si);
        let x = lerp(s.px, s.x, alpha), z = lerp(s.pz, s.z, alpha);
        if (!s.alive) { if (this.knocked.has(s)) this.diedDown(s); const a = this.astray.get(s); if (a) { x += a[0]; z += a[1]; } }
        const yaw = s.yaw;
        const gy = t.heightAt(x, z) + (s.alive && s.kind !== 'gun' ? this.overWall(s, x, z) : 0);
        const isOff = s.officer >= 0;
        const dead = !s.alive;
        const me = this.look(s, u.def, isOff);
        const { coat, trousers, head, skin, horse: horseC, size, seed } = me, clock = (w.time + seed * 300) % 3600;
        const dt0 = w.time - s.deathT;
        if (s === bearer) this.addStandard(x, gy + (s.kind === 'rider' ? 1.2 : 0), z, yaw, u.side === 'french', u.id * 1.7);
        if (s.kind === 'gun') {
          if (u.deployState === 'deploying' || u.deployState === 'limbering') { this.drawGunDrill(u, s, horseC, me); continue; }
          if (u.deployState === 'limbered') {
            if (u.def.draught === 'horse') {
              this.march(u, s, x, z, yaw, horseC, me);
            } else this.muleFile(u, s, x, z, yaw, me);
          } else {
            const recoil = s.aimT > 0.8 ? (s.aimT - 0.8) / 0.4 : 0;
            this.gun(u, x, z, yaw, 0, recoil);
            if (u.alive && !u.isRouting) { if (u.def.draught === 'horse') this.teamAway(u, s, 1, horseC, me, false); else this.muleDrill(u, s, 1, me); }
          }
          continue;
        }
        n++;
        if (s.kind === 'rider') {
          if (dead) {
            if (s.blast) { this.sendFlying(s, u, isOff ? 'officer' : sword ? 'sword' : 'rifle', me, 1.1 * size, 0.75); continue; }
            const rx = x + Math.cos(yaw) * 1.4, rz = z - Math.sin(yaw) * 1.4; // thrown clear of his horse
            this.fig(this.dHorse, x, gy, z, yaw, horseC, horseC, [0.15, 0.12, 0.1], horseC, 0, 10, dt0, 1.05, seed, 10, 1, this.rise(false, x, z, yaw, seed, 10));
this.fig(this.manData(u.def, isOff ? 'officer' : sword ? 'sword' : 'rifle'), rx, t.heightAt(rx, rz), rz, yaw + 1.3, coat, trousers, head, skin, 0, POSE.DEAD, dt0, 1.1 * size, seed, POSE.DEAD, 1, this.rise(true, rx, rz, yaw + 1.3, seed, POSE.DEAD));
            continue;
          }
          const sp = s.speed;
          this.fig(this.dMount, x, gy, z, yaw, horseC, horseC, [0.15, 0.12, 0.1], horseC, s.phase, sp > 0.2 ? 9 : 0, Math.min(1, sp / 8), 1.05, seed);
          const bob = sp > 3 ? Math.abs(Math.sin(s.phase)) * 0.12 : 0;
          // swords are drawn for the charge; lancers keep their lances
          const drawn = u.charging || u.inMelee, kind: FigureKind = s === bearer ? 'bearer' : isOff ? 'officer' : sword ? 'sword' : drawn && !u.def.lance ? 'sabre' : 'rifle';
          const k = this.settle(me, s.engaged ? POSE.RIDE_CUT : u.charging && sp > 3 ? POSE.RIDE_CHARGE : POSE.RIDE);
          this.fig(this.manData(u.def, kind), x, gy + 0.75 + bob, z, yaw, coat, trousers, head, skin, s.phase, me.pose, clock, 1.1 * size, seed, me.from, k);
          if (sp > 6 && Math.random() < dt * 3) this.effects.footDust(x, gy, z);
          continue;
        }
        if (u.def.wounded && !dead && si % 3 !== 2) {
          // a dhoolie: this bearer in front, a second behind, the wounded man lying between them
          const sick = { coat: si % 2 ? [0.62, 0.2, 0.17] : [0.55, 0.5, 0.38], trousers: [0.85, 0.82, 0.74], head: [0.9, 0.88, 0.82], skin: si % 4 === 1 ? [0.86, 0.68, 0.55] : skin, seed: 1 - seed * 0.9 };
          this.drawLitter(x - Math.sin(yaw) * 1.32, z - Math.cos(yaw) * 1.32, yaw, this.manData(u.def, 'crew'), me, s.phase, s.speed, this.manData(u.def, 'crew'), sick);
          continue;
        }
        if (u.def.baggage && !dead && (!u.def.wounded || si % 3 === 2)) {
          // each driver leads an animal on his right: mules, and every third a camel (a horse figure, larger, sandy)
          const ax = x + Math.cos(yaw) * 1.4, az = z - Math.sin(yaw) * 1.4, ay = t.heightAt(ax, az), mv = s.speed > 0.3 ? 9 : 0;
          if (si % 3 === 0 || u.def.wounded) this.fig(this.dHorse, ax, ay, az, yaw, [0.68, 0.55, 0.38], [0.68, 0.55, 0.38], [0.2, 0.16, 0.12], [0.62, 0.5, 0.34], s.phase * 0.8, mv, Math.min(1, s.speed / 6), 1.3);
          else this.fig(this.dMule, ax, ay, az, yaw, mule, mule, [0.2, 0.18, 0.15], mule, s.phase, mv, Math.min(1, s.speed / 6), 0.82);
        }
        const kind: FigureKind = s === bearer ? 'bearer' : isOff ? 'officer' : u.art || u.def.baggage ? 'crew' : sword ? 'sword' : 'rifle';
        if (dead && (s.blast || this.flying.has(s)) && !this.astray.has(s)) { if (dt0 < 0.2) this.hits.push({ x, z, t: s.deathT, u }); this.sendFlying(s, u, kind, me, 1.12 * size); continue; }
        if (!dead && this.knocked.has(s) && this.drawKnocked(s, u, kind, me, x, z, 1.12 * size)) continue;
        const duty = kind === 'crew' && u.art && u.deployState === 'deployed' && s.speed < 0.5 && !s.engaged && !dead ? this.gunDuty(u, s) : null;
        if (duty) {
          const k = this.settle(me, duty.pose), px = x + Math.sin(u.facing) * duty.ahead, pz = z + Math.cos(u.facing) * duty.ahead;
          this.fig(this.manData(u.def, duty.kind), px, duty.ahead ? t.heightAt(px, pz) : gy, pz, duty.yaw ?? yaw, coat, trousers, head, skin, duty.step, me.pose, MOVING(me.pose) ? 0.75 : clock, 1.12 * size, seed, me.from, k);
          continue;
        }
        const hand = kind === 'crew' && u.art && u.def.draught !== 'horse' && !dead && !s.engaged && (u.deployState === 'deploying' || u.deployState === 'limbering') ? this.unpack(u, s, x, z) : null;
        if (hand) {
          const k = this.settle(me, hand.pose);
          this.fig(this.manData(u.def, 'crew'), hand.x, t.heightAt(hand.x, hand.z), hand.z, hand.yaw, coat, trousers, head, skin, hand.step, me.pose, MOVING(me.pose) ? 0.75 : clock, 1.12 * size, seed, me.from, k);
          continue;
        }
        if (dead && dt0 < 0.2 && me.pose !== POSE.DEAD && me.pose >= 0) this.hits.push({ x, z, t: s.deathT, u });
        const k = this.settle(me, this.footPose(u, s, me, kind === 'rifle')), pose = me.pose;
        const t0 = pose === POSE.DEAD ? dt0 : MOVING(pose) ? strideOf(s.climb ? 2.4 : s.speed) : pose === POSE.AIM || pose === POSE.KNEEL_AIM ? w.time - me.shotT : clock;
        this.fig(this.manData(u.def, kind), x, gy, z, yaw, coat, trousers, head, skin, s.phase, pose, t0, 1.12 * size, seed, me.from, k, dead ? this.rise(true, x, z, yaw, seed, me.from) : this.ducking(u, s, me, x, z, dt));
      }
    }
    this.stats.soldiers = n;
    if (this.hits.length) this.hits = this.hits.filter(h => Math.abs(w.time - h.t) < 0.3);
  }

  /** the unit's own pattern of gun: iron carriages in grey for the British, wood for the Afghans' */
  private gun(u: Unit, x: number, z: number, yaw: number, wheels = 0, recoil = 0, size = 1) {
    const id = u.def.artillery, iron = u.side === 'british', m: M.GunModel = 'smoothbore';
    this.fig(this.dGuns[m], x, this.world.terrain.heightAt(x, z), z, yaw, iron ? [0.36, 0.38, 0.35] : [0.4, 0.27, 0.16], m === 'smoothbore' ? [0.62, 0.45, 0.2] : m === '7pdr' ? [0.3, 0.3, 0.32] : [0.2, 0.19, 0.18], [iron ? 1 : 0, 0, 0], [0, 0, 0], wheels, 11, recoil, size);
  }

  /** what a man of the gun's crew is doing: sponge, load, ram, lay, fire, by how much of the reloading is left */
  private gunDuty(u: Unit, s: Soldier): { kind: FigureKind; pose: number; ahead: number; step: number; yaw?: number } {
    const g = s.slot % 2, post = Math.floor(s.slot / 2), art = ARTILLERY[u.def.artillery!], breech = false, low = false;
    const left = clamp((u.gunReload[g] ?? 0) / art.reloadS, 0, 1), gun = u.soldiers.find(q => q.kind === 'gun' && q.gunIndex === g), shot = !!gun && gun.aimT > 0.15;
    const busy = left > 0.02, now = this.world.time, about = busy && left < 0.07;
    const idle = Math.sin(now * 0.05 + s.v * 77) > 0.3 ? POSE.EASY : POSE.STAND;
    const d = (kind: FigureKind, pose: number, ahead = 0, step = 0, yaw?: number) => ({ kind, pose, ahead, step, yaw });
    if (shot && post !== 3) return post === 0 && !breech ? d(low ? 'staffLow' : 'staff', POSE.STAND) : d('crew', POSE.KNEEL_AIM);
    if (post === 0) {
      if (breech) return d('crew', (left > 0.8 || (left > 0.28 && left < 0.45)) ? POSE.LOAD : about ? POSE.KNEEL_AIM : idle);
      return d(low ? 'staffLow' : 'staff', (left > 0.66 && left < 0.97) || (left > 0.32 && left < 0.5) ? POSE.LOAD : POSE.STAND);
    }
    if (post === 1) return left > 0.48 && left < 0.64 ? d('shell', POSE.LOAD) : d('crew', about ? POSE.KNEEL_AIM : idle);
    if (post === 2) return d('crew', left > 0.07 && left < 0.36 ? POSE.READY : about ? POSE.KNEEL_AIM : idle);
    if (post === 3) return d('crew', shot || about ? POSE.AIM : idle);
    if (post === 5 && busy) {
      // the shell brought up to the loader, and back for the next
      const far = breech ? 2.4 : 4.9, up = clamp((0.95 - left) / 0.28, 0, 1), back = clamp((0.6 - left) / 0.28, 0, 1), at = (up - back) * far;
      const going = (up > 0 && up < 1) || (back > 0 && back < 1);
      return d(back > 0 ? 'crew' : 'shell', going ? POSE.WALK : POSE.STAND, at, at * 4.2, back > 0 && back < 1 ? u.facing + Math.PI : u.facing);
    }
    return d('crew', about && post < 5 ? POSE.KNEEL_AIM : idle);
  }

  /** a gun on the march: pairs of horses, limber and gun, each following in the track of the one before */
  private trains = new WeakMap<Soldier, { x: number; z: number }[]>();
  private follow(s: Soldier, x: number, z: number, yaw: number, L: number[]) {
    let c = this.trains.get(s);
    if (!c || c.length !== L.length || Math.hypot(c[0].x - x, c[0].z - z) > L[0] + 6) { c = []; let d = 0; for (const l of L) { d += l; c.push({ x: x - Math.sin(yaw) * d, z: z - Math.cos(yaw) * d }); } this.trains.set(s, c); }
    let hx = x, hz = z;
    const spots = [{ x, z, yaw }];
    for (let i = 0; i < L.length; i++) {
      const q = c[i], dx = hx - q.x, dz = hz - q.z, d = Math.hypot(dx, dz) || 1;
      q.x = hx - dx / d * L[i]; q.z = hz - dz / d * L[i];
      spots.push({ x: q.x, z: q.z, yaw: Math.atan2(dx, dz) }); hx = q.x; hz = q.z;
    }
    return spots;
  }
  private march(u: Unit, s: Soldier, x: number, z: number, yaw: number, coat: number[], me: ManLook) {
    const pairs = u.side === 'british' ? 3 : 2, L = links(pairs);
    const spots = this.follow(s, x, z, yaw, L);
    const mv = s.speed > 0.3;
    this.train(u, s, spots, pairs, coat, me, mv ? 9 : 0, Math.min(1, s.speed / 6), s.phase);
    const g = spots[spots.length - 1]; this.gun(u, g.x, g.z, g.yaw + Math.PI, -s.phase * 0.9);
  }

  /** the team and limber going round and off to the rear, f = 0 (at the gun) to 1 (halted behind the firing line) */
  private teamAway(u: Unit, s: Soldier, f: number, coat: number[], me: ManLook, moving: boolean) {
    const t = this.world.terrain, pairs = u.side === 'british' ? 3 : 2, L = links(pairs).slice(0, -1), side = s.gunIndex ? 1 : -1, R = 3, half = Math.PI * R;
    const c = Math.cos(u.facing), sn = Math.sin(u.facing), z0 = TEAM.lead - s.gunIndex * TEAM.gap;
    const run = f * (half + 34 - s.gunIndex * TEAM.gap + TEAM.lead), spots: { x: number; z: number; yaw: number }[] = [];
    let d = 0;
    for (const l of [0, ...L]) {
      d += l;
      const q = run - d; let lx = 0, lz = z0, yaw = 0;
      if (q <= 0) lz += q; else if (q < half) { const a = q / R; lx = side * R * (1 - Math.cos(a)); lz += R * Math.sin(a); yaw = side * a; } else { lx = side * R * 2; lz -= q - half; yaw = Math.PI; }
      const x = u.ax + lx * c + lz * sn, z = u.az - lx * sn + lz * c;
      if (!moving && f >= 1 && t.insideBox(x, z, 0.8)) return; // no room to stand there: out of sight
      spots.push({ x, z, yaw: u.facing + yaw });
    }
    this.train(u, s, spots, pairs, coat, me, moving ? 9 : 0, moving ? 0.35 : 0, moving ? run * 2.2 : s.v * 6);
  }

  /** pairs of horses with a driver on each near (left) horse, and the limber behind them */
  private train(u: Unit, s: Soldier, spots: { x: number; z: number; yaw: number }[], pairs: number, coat: number[], me: ManLook, pose: number, gait: number, phase: number) {
    const t = this.world.terrain, clock = (this.world.time + me.seed * 300) % 3600, iron = u.side === 'british';
    for (let i = 0; i < pairs; i++) {
      const p = spots[i], c = Math.cos(p.yaw), sn = Math.sin(p.yaw), k = (j: number) => { const f = (me.seed + 0.013) * (17.3 + i * 11.9 + j * 5.7); return 0.02 + (f - Math.floor(f)) * 0.96; };
      if (i < pairs - 1) this.fig(this.dTraces, p.x, t.heightAt(p.x, p.z), p.z, p.yaw, coat, coat, [0, 0, 0], [0, 0, 0], 0, 11, 0, 1);
      for (const e of [1, -1]) {
        const x = p.x + c * 0.44 * e, z = p.z - sn * 0.44 * e, y = t.heightAt(x, z), seed = k(e), shade = 0.75 + 0.5 * k(e * 3 + 7), hc = coat.map(q => q * shade), ph = phase + i * 1.7 + e;
        this.fig(e > 0 ? this.dMount : this.dHorse, x, y, z, p.yaw, hc, hc, [0.13, 0.11, 0.1], hc, ph, pose, gait, 1.05, seed);
        if (e > 0) this.fig(this.manData(u.def, 'crew'), x, y + 0.75, z, p.yaw, me.coat, me.trousers, me.head, me.skin, ph, POSE.RIDE, clock, 1.1, k(9), POSE.RIDE, 1);
      }
    }
    const q = spots[pairs];
    this.fig(this.dLimber, q.x, t.heightAt(q.x, q.z), q.z, q.yaw, iron ? [0.36, 0.38, 0.35] : [0.4, 0.27, 0.16], [0.3, 0.3, 0.3], [iron ? 1 : 0, 0, 0], [0, 0, 0], phase * 0.9, 11, 0, 1);
  }

  /** one mule, and what it carries of a mountain gun */
  private mule(load: 'saddle' | 'barrel' | 'carriage' | 'boxes', x: number, z: number, yaw: number, phase: number, moving: boolean, gait: number, seed: number) {
    const y = this.world.terrain.heightAt(x, z), v = 0.85 + 0.35 * seed, coat = [0.42 * v, 0.34 * v, 0.27 * v];
    this.fig(this.dLoads[load], x, y, z, yaw, coat, coat, [0.2, 0.18, 0.15], coat, phase, moving ? 9 : 0, gait, 0.82, seed);
    if (load === 'barrel' || load === 'carriage') this.gunPart(load, x, y + LOAD_UP[load], z, yaw);
  }
  private gunPart(part: 'barrel' | 'carriage', x: number, y: number, z: number, yaw: number) {
    this.fig(this.dParts[part], x, y, z, yaw, [0.36, 0.38, 0.35], [0.3, 0.3, 0.32], [1, 0, 0], [0, 0, 0], 0, 11, 0, 1);
  }
  /** the muleteer, at the first mule's head */
  private muleteer(u: Unit, me: ManLook, x: number, z: number, yaw: number, phase: number, speed: number) {
    const c = Math.cos(yaw), sn = Math.sin(yaw), px = x - c * 0.6 + sn * 0.75, pz = z + sn * 0.6 + c * 0.75;
    this.fig(this.manData(u.def, 'crew'), px, this.world.terrain.heightAt(px, pz), pz, yaw, me.coat, me.trousers, me.head, me.skin, phase, speed > 2.2 ? POSE.RUN : speed > 0.3 ? POSE.WALK : POSE.EASY, this.world.time, 1.1, 0.02 + me.seed * 0.9);
  }
  /** a mountain gun on the march: three mules in file, each in the track of the one before */
  private muleFile(u: Unit, s: Soldier, x: number, z: number, yaw: number, me: ManLook) {
    const spots = this.follow(s, x, z, yaw, [MULES.file, MULES.file]), mv = s.speed > 0.3, g = Math.min(1, s.speed / 6);
    spots.forEach((q, i) => this.mule(MULE_LOADS[i], q.x, q.z, q.yaw, s.phase + i * 1.9, mv, g, muleSeed(me, i)));
    if (u.alive && !u.isRouting) this.muleteer(u, me, x, z, yaw, s.phase * 3, s.speed);
  }
  /** where a mountain gun's mules stand while it is unloaded (behind the gun) and while it fires (further back,
   *  nearer if a building is in the way) */
  private muleRear = new WeakMap<Unit, { k: string; z: number }>();
  private rearOf(u: Unit): number {
    const k = `${u.ax | 0},${u.az | 0},${u.facing.toFixed(1)}`, had = this.muleRear.get(u);
    if (had && had.k === k) return had.z;
    const t = this.world.terrain, c = Math.cos(u.facing), sn = Math.sin(u.facing);
    const clear = (lz: number) => [-11.4, -9, -6.6, 6.6, 9, 11.4].every(lx => !t.isSolid(u.ax + lx * c + lz * sn, u.az - lx * sn + lz * c) && !t.insideBox(u.ax + lx * c + lz * sn, u.az - lx * sn + lz * c, 0.8));
    const z = [-22, -26, -18, -14, -11].find(clear) ?? -11;
    this.muleRear.set(u, { k, z }); return z;
  }
  /** how far a mountain gun is through its drill: 0 on the mules in column, 1 in action with the mules led to the rear */
  private drillP(u: Unit) { const f = clamp(1 - u.deployTimer / Math.max(0.1, u.deployTotal), 0, 1); return u.deployState === 'deploying' ? f : u.deployState === 'limbering' ? 1 - f : u.deployState === 'deployed' ? 1 : 0; }
  /** a mountain gun coming into action: the mules are led up behind its place, the gunners lift off the carriage, then
   *  the barrel, and carry them forward (unpack), and the mules are led to the rear, where they wait in sight; limbering is the same backwards */
  private muleDrill(u: Unit, s: Soldier, p: number, me: ManLook) {
    const c = Math.cos(u.facing), sn = Math.sin(u.facing), g = s.gunIndex, gx = g ? 9 : -9, rear = this.rearOf(u), back = u.deployState === 'limbering';
    const at = (lx: number, lz: number) => ({ x: u.ax + lx * c + lz * sn, z: u.az - lx * sn + lz * c });
    const up = clamp(p / 0.28, 0, 1), off = clamp((p - 0.76) / 0.24, 0, 1), leg = off > 0 ? off : up, mv = p < 1 && leg > 0 && leg < 1 && !(off === 0 && up === 1);
    const F = at(gx, 0);
    for (let i = 0; i < 3; i++) {
      const C = at(0, -g * MULES.gap - i * MULES.file), H = at(gx + (i - 1) * 2.4, MULE_HALT), R = at(gx + (i - 1) * 2.4, rear), A = off > 0 ? H : C, B = off > 0 ? R : H;
      const x = A.x + (B.x - A.x) * leg, z = A.z + (B.z - A.z) * leg, way = Math.atan2(B.x - A.x, B.z - A.z) + (back ? Math.PI : 0), w = clamp(Math.min(leg, 1 - leg) / 0.12, 0, 1);
      const turn = Math.atan2(Math.sin(way - u.facing), Math.cos(way - u.facing)), yaw = u.facing + turn * w, ph = leg * Math.hypot(B.x - A.x, B.z - A.z) * 2.6 * (back ? -1 : 1) + i;
      const load = MULE_LOADS[i], gone = load !== 'boxes' && p > LIFT[load][1];
      this.mule(gone ? 'saddle' : load, x, z, yaw, ph, mv, 0.2, muleSeed(me, i));
      if (i === 0) this.muleteer(u, me, x, z, yaw, ph * 0.6, mv ? 1.4 : 0);
      if (gone) {
        // carried by hand: down off the saddle, forward at arm's length, and set in its place
        const [, a, b] = LIFT[load], k = clamp((p - a) / (b - a), 0, 1), px = H.x + (F.x - H.x) * k, pz = H.z + (F.z - H.z) * k, t = this.world.terrain;
        const lift = k < 0.12 ? lerp(LOAD_UP[load], CARRY_UP[load], k / 0.12) : k > 0.9 ? lerp(CARRY_UP[load], 0, (k - 0.9) / 0.1) : CARRY_UP[load];
        if (p < 1) this.gunPart(load, px, t.heightAt(px, pz) + lift, pz, u.facing);
      }
    }
    if (p >= 1) return; // (in action the whole gun is drawn by the caller)
  }
  /** a gunner of a mountain gun fetching its parts from the mules, or taking them back: where he is, or null if he has no part in it */
  private unpack(u: Unit, s: Soldier, x: number, z: number): { x: number; z: number; yaw: number; pose: number; step: number } | null {
    const g = s.slot % 2, post = Math.floor(s.slot / 2), part = post < 4 ? 'carriage' : post < 8 ? 'barrel' : null; if (!part) return null;
    const p = this.drillP(u), [a0, a1, a2, a3] = LIFT[part], e = post % 2 ? 1 : -1, f = post % 4 < 2 ? 1 : -1; if (p <= a0 || p >= a3) return null;
    const c = Math.cos(u.facing), sn = Math.sin(u.facing), gx = g ? 9 : -9, at = (lx: number, lz: number) => ({ x: u.ax + lx * c + lz * sn, z: u.az - lx * sn + lz * c });
    const ox = e * (part === 'carriage' ? 0.62 : 0.34), oz = f * (part === 'carriage' ? 0.35 : 0.3) - (part === 'carriage' ? 0.3 : 0), H = at(gx + (MULE_LOADS.indexOf(part) - 1) * 2.4 + ox, MULE_HALT + oz), G = at(gx + ox, oz), P = { x, z };
    const [A, B, k] = p < a1 ? [P, H, (p - a0) / (a1 - a0)] : p < a2 ? [H, G, (p - a1) / (a2 - a1)] : [G, P, (p - a2) / (a3 - a2)];
    const back = u.deployState === 'limbering' ? Math.PI : 0;
    return { x: A.x + (B.x - A.x) * k, z: A.z + (B.z - A.z) * k, yaw: Math.atan2(B.x - A.x, B.z - A.z) + back, pose: p >= a1 && p < a2 ? 11 : POSE.WALK, step: Math.hypot(B.x - A.x, B.z - A.z) * k * 4.2 * (back ? -1 : 1) };
  }

  /** a gun being unlimbered or limbered up (owner, 2026-12-22: the guns seemed not to answer the order): the team
   *  halts, the gun is unhooked, its trail swung round and run up into the firing line while the team goes off to
   *  the rear; limbering is the same backwards. Mule guns: see muleDrill. */
  private drawGunDrill(u: Unit, s: Soldier, horseC: number[], me: ManLook) {
    const f = clamp(1 - u.deployTimer / Math.max(0.1, u.deployTotal), 0, 1);
    const p = u.deployState === 'deploying' ? f : 1 - f; // how far towards firing
    const c = Math.cos(u.facing), sn = Math.sin(u.facing);
    const at = (lx: number, lz: number) => ({ x: u.ax + lx * c + lz * sn, z: u.az - lx * sn + lz * c });
    const F = at(s.gunIndex === 0 ? -9 : 9, 0);
    const sm = (a: number, b: number) => { const k = clamp((p - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
    const ang = (a: number, b: number, k: number) => { let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + d * k; };
    if (u.def.draught === 'horse') {
      // the team: at the head of the gun, then round and off to the rear with the limber (and back again when limbering)
      const k = sm(0.25, 0.8), g = s.gunIndex, H = at(0, TEAM.lead - g * TEAM.gap - gunBehind(u)), look = this.look(s, u.def, false);
      this.teamAway(u, s, sm(0.22, 1), horseC, look, p > 0.24 && p < 0.97);
      // the gun: unhooked, swung round and run up to its place
      const gx = H.x + (F.x - H.x) * k, gz = H.z + (F.z - H.z) * k;
      this.gun(u, gx, gz, ang(u.facing + Math.PI, u.facing, sm(0.25, 0.6)), k * 9);
    } else {
      this.muleDrill(u, s, p, me);
    }
  }

  /** the ground the player's men can see, as a small texture renewed when it changes (sim/sight.ts) */
  private seenTex: { tex: WebGLTexture; v: number } | null = null;
  private bindSeen() {
    const gl = this.gl, s = this.world.result ? null : this.world.viewshed, t = this.world.terrain;
    // (the sampler always has a unit of its own: two kinds of sampler must not share one)
    gl.uniform1i(this.uT.uSeen, 9);
    if (!s) { gl.uniform3f(this.uT.uSeenK, 0, 1, 1); return; }
    gl.activeTexture(gl.TEXTURE9);
    if (!this.seenTex) {
      this.seenTex = { tex: gl.createTexture()!, v: -1 };
      gl.bindTexture(gl.TEXTURE_2D, this.seenTex.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else gl.bindTexture(gl.TEXTURE_2D, this.seenTex.tex);
    if (this.seenTex.v !== s.version) {
      this.seenTex.v = s.version;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, s.gx, s.gz, 0, gl.RED, gl.UNSIGNED_BYTE, s.now);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform3f(this.uT.uSeenK, 1, t.width / (s.gx * SEEN_CELL), t.depth / (s.gz * SEEN_CELL));
  }

  /** officers and orderlies carrying the player's orders (sim/command.ts) */
  private drawGallopers(alpha: number) {
    const w = this.world, brit = w.playerSide === 'british', def = UNIT_TYPES[brit ? 'british_hq' : 'french_hq'];
    for (const d of w.cmd.out) {
      if (d.state !== 'riding' && d.state !== 'back') continue;
      const x = lerp(d.px, d.x, alpha), z = lerp(d.pz, d.z, alpha), gy = w.terrain.heightAt(x, z), run = d.v > 0.3;
      const horse = d.u.id % 2 ? [0.3, 0.19, 0.11] : [0.45, 0.3, 0.18];
      this.fig(this.dMount, x, gy, z, d.yaw, horse, horse, [0.1, 0.08, 0.07], horse, d.phase, run ? 9 : 0, run ? 1 : 0, 1.05);
      const coat = brit ? [0.62, 0.54, 0.4] : [0.55, 0.5, 0.42], legs = brit ? [0.62, 0.56, 0.43] : [0.82, 0.8, 0.74];
      this.fig(this.manData(def, 'crew'), x, gy + 0.75 + (run ? Math.abs(Math.sin(d.phase)) * 0.12 : 0), z, d.yaw, coat, legs, [0.9, 0.87, 0.8], brit ? [0.8, 0.62, 0.5] : [0.6, 0.44, 0.32], d.phase, 7, 0, 1.1, 0.31);
      if (run && Math.random() < 0.15) this.effects.footDust(x, gy, z);
    }
  }

  /** the scouts where they were sent, or what was found of them, and the enemy they reported as grey shapes (sim/scouts.ts) */
  private ghosts = new Map<string, FigSet>();
  private ghostSet(key: string, make: () => FigSet): FigSet { let f = this.ghosts.get(key); if (!f) { f = make(); f.ghost = true; f.foot = null; this.ghosts.set(key, f); } return f; }
  private ghostMen = new WeakMap<object, { lx: number; lz: number }[]>();
  private drawScouts() {
    const w = this.world, t = w.terrain, brit = w.playerSide === 'british', def = UNIT_TYPES[brit ? 'british_hq' : 'french_hq'], un = def.uniform;
    const rgb = (c: { r: number; g: number; b: number }) => [c.r, c.g, c.b], coat = rgb(un.coat), legs = rgb(un.trousers), head = rgb(un.headgear), skin = rgb(un.skin), tack = [0.1, 0.08, 0.07];
    w.scouts.sent.forEach((s, i) => {
      const horse = [[0.3, 0.19, 0.11], [0.45, 0.3, 0.18], [0.22, 0.17, 0.14]][i % 3], seed = 0.23 + i * 0.27;
      const a = s.at;
      if (a && !s.home) {
        const y = t.heightAt(a.x, a.z), run = a.v > 0.3;
        this.fig(this.dMount, a.x, y, a.z, a.yaw, horse, horse, tack, horse, a.phase, run ? 9 : 0, run ? 0.6 : 0, 1.05, seed);
        this.fig(this.manData(def, 'rifle'), a.x, y + 0.75 + (run ? Math.abs(Math.sin(a.phase)) * 0.1 : 0), a.z, a.yaw, coat, legs, head, skin, a.phase, POSE.RIDE, 0, 1.1, seed);
      }
      const l = s.lost;
      if (!l?.found) return;
      const x = s.x, z = s.z, bx = x + Math.cos(l.yaw) * 1.7, bz = z - Math.sin(l.yaw) * 1.7;
      if (l.left === 'both') this.fig(this.dHorse, x, t.heightAt(x, z), z, l.yaw, horse, horse, tack, horse, 0, 10, 99, 1.05, seed, 10, 1, this.rise(false, x, z, l.yaw, seed, 10));
      if (l.left === 'horse') this.fig(this.dMount, x, t.heightAt(x, z), z, l.yaw, horse, horse, tack, horse, 0, 0, 0, 1.05, seed);
      else this.fig(this.manData(def, 'rifle'), bx, t.heightAt(bx, bz), bz, l.yaw + 1.3, coat, legs, head, skin, 0, POSE.DEAD, 99, 1.1, seed, POSE.DEAD, 1, this.rise(true, bx, bz, l.yaw + 1.3, seed, POSE.DEAD));
    });
    // as many as he reckoned, of the arm he took them for; nothing of who they really are
    const G = [0.6, 0.6, 0.6], foe = UNIT_TYPES[brit ? 'french_line' : 'kgl_light'], hdef = UNIT_TYPES[brit ? 'cuirassiers' : 'british_hq'];
    const man = (d: UnitTypeDef, kind: FigureKind) => this.ghostSet(d.id + kind, () => this.figSet([buildFigure(d, kind, 1), buildFigure(d, kind, 2)], holdOf(d, kind)));
    for (const r of w.scouts.reports) {
      if (r.kind === 'rumour') continue;
      const cav = r.kind === 'horse', gun = r.kind === 'guns', n = gun ? 10 : Math.min(400, Math.round(r.men) || 60);
      let men = this.ghostMen.get(r);
      if (!men) this.ghostMen.set(r, men = layout('line', n, 0, cav ? 'cavalry' : 'infantry').map(q => ({ lx: q.lx, lz: q.lz })));
      const c = Math.cos(r.yaw), s = Math.sin(r.yaw), at = (lx: number, lz: number) => [r.x + lx * c + lz * s, r.z - lx * s + lz * c];
      if (gun) for (const k of [-9, 9]) { const [x, z] = at(k, 3); this.fig(this.ghostSet('gun', () => this.figSet([M.buildGun(brit ? 'smoothbore' : '9pdr')])), x, t.heightAt(x, z), z, r.yaw, G, G, G, G, 0, 11, 0, 1); }
      men.forEach((q, i) => {
        const [x, z] = gun ? at((i % 2 ? 9 : -9) + (i % 4 < 2 ? -2 : 2), 2 - (i >> 2) * 2) : at(q.lx, q.lz), y = t.heightAt(x, z), seed = 0.01 + (i * 0.618) % 0.98;
        if (cav) this.fig(this.ghostSet('horse', () => this.figSet([M.buildHorse(false)])), x, y, z, r.yaw, G, G, G, G, 0, 0, 0, 1.05, seed);
        this.fig(man(cav ? hdef : foe, 'rifle'), x, y + (cav ? 0.75 : 0), z, r.yaw + (brit && !cav ? (seed - 0.5) * 0.9 : 0), G, G, G, G, 0, cav ? POSE.RIDE : 0, 0, 1.1, seed);
      });
    }
  }

  /** a litter with a bearer at each end, both holding the poles, and a wounded man on his back on it, carried feet first.
   *  lifting: it stands on the ground while they see to him. The whole tilts with the slope */
  private drawLitter(x: number, z: number, yaw: number, set: FigSet, m: Dress, phase: number, v: number, sickSet?: FigSet, sick?: Dress, lifting = false) {
    const T = this.world.terrain, sx = Math.sin(yaw), sz = Math.cos(yaw), D = 1.32, mv = v > 0.2;
    const y = [1, -1].map(e => T.heightAt(x + sx * D * e, z + sz * D * e)), mid = (y[0] + y[1]) / 2, slope = Math.atan((y[0] - y[1]) / (2 * D));
    [1, -1].forEach((e, i) => {
      const pose = lifting ? (i ? POSE.KNEEL : POSE.READY) : LITTER, out = lifting ? 0.35 : 0;
      this.fig(set, x + sx * (D * e + out * e), y[i], z + sz * (D * e + out * e), lifting && !i ? yaw + Math.PI : yaw, m.coat, m.trousers, m.head, m.skin, mv ? phase + i * 1.9 : 0, pose, mv ? strideOf(v) : 0, 1.1, (m.seed + i * 0.37) % 1);
    });
    this.fig(this.dLitter, x, lifting ? mid - M.LITTER_Y + 0.17 : mid, z, yaw, [0.36, 0.25, 0.15], [0, 0, 0], [0, 0, 0], [0, 0, 0], -slope, 11, 0, 1);
    if (sick && sickSet) this.fig(sickSet, x, mid + M.LITTER_Y + 0.06, z, yaw, sick.coat, sick.trousers, sick.head, sick.skin, -Math.PI / 2 - slope, POSE.DEAD, 9, 1, sick.seed, THROWN, 1.06, 0);
  }
  private bearing = new WeakMap<Party, number>(); private turn = 0;
  /** mules with cartridges, shells or water, and bearers with the wounded (sim/rear.ts) */
  private drawParties(alpha: number) {
    const w = this.world;
    for (const p of w.rearward.parties) {
      const x = lerp(p.px, p.x, alpha), z = lerp(p.pz, p.z, alpha);
      if (p.side !== w.playerSide && !w.units.some(u => u.side === w.playerSide && !u.removed && u.alive > 0 && Math.hypot(u.cx - x, u.cz - z) < 260)) continue;
      const brit = p.side === 'british', def = UNIT_TYPES['baggage_train'], fx = Math.sin(p.yaw), fz = Math.cos(p.yaw), mv = p.v > 0.2;
      const coat = brit ? [0.72, 0.67, 0.54] : [0.6, 0.55, 0.45], trousers = brit ? [0.6, 0.55, 0.45] : [0.8, 0.77, 0.7], head = brit ? [0.85, 0.81, 0.72] : [0.78, 0.74, 0.66], skin = [0.55, 0.4, 0.29];
      const set = this.manData(def, 'crew'), pace = strideOf(p.v), step = p.walked * Math.PI / 0.75;
      if (p.load === 'bearers') {
        // a litter to every man they are to fetch, two abreast; they swing round gradually where the road turns
        let yaw = this.bearing.get(p) ?? p.yaw; yaw += clamp(angleDiff(yaw, p.yaw), -this.turn, this.turn); this.bearing.set(p, yaw);
        const sx = Math.sin(yaw), sz = Math.cos(yaw), n = Math.max(1, p.men.length);
        for (let k = 0; k < n; k++) {
          const back = Math.floor(k / 2) * 4.2 + (k % 2) * 0.7, side = n > 1 ? (k % 2 ? 0.95 : -0.95) : 0, h = p.state === 'back' ? p.men[k] : undefined;
          this.drawLitter(x - sx * back + sz * side, z - sz * back - sx * side, yaw, set, { coat, trousers, head, skin, seed: 0.21 + k * 0.17 }, step + k * 1.3, p.v, h && this.manData(h.u.def, 'crew'), h && this.look(h.s, h.u.def, h.s.officer >= 0), p.state === 'busy');
        }
        continue;
      }
      const mx = x + fx * 1.4, mz = z + fz * 1.4;
      this.fig(set, mx, w.terrain.heightAt(mx, mz), mz, p.yaw, coat, trousers, head, skin, step, mv ? POSE.WALK : POSE.STAND, mv ? pace : w.time, 1.1, 0.3);
      const mule = [0.36, 0.28, 0.2];
      for (const s of p.load === 'water' ? [0] : [0, -2.8]) { const mx = x + fx * s, mz = z + fz * s; this.fig(this.dLoads[p.load === 'water' ? 'pack' : 'boxes'], mx, w.terrain.heightAt(mx, mz), mz, p.yaw, mule, mule, [0.2, 0.18, 0.15], mule, p.walked * 1.4 - s, mv ? 9 : 0, mv ? 0.35 : 0, 0.82); }
    }
  }

  /** horses standing at their picket ropes in a camp; they do not move, whatever befalls it */
  private drawPicketed() {
    const t = this.world.terrain;
    t.picketed.forEach((q, i) => {
      const r = (k: number) => { const v = Math.sin(i * 12.99 + k * 78.2) * 43758.5453; return v - Math.floor(v); };
      const a = 0.7 + r(1) * 0.55, c = r(2) < 0.18 ? [0.62, 0.6, 0.56] : [0.36 * a, 0.23 * a, 0.14 * a];
      this.fig(this.dHorse, q.x, t.heightAt(q.x, q.z), q.z, q.yaw, c, c, [0.13, 0.1, 0.09], c, 0, 0, 0, 1 + r(3) * 0.06, r(4));
    });
  }

  private line(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, g: number, b: number, a: number) {
    this.lines.push(x0, y0, z0, r, g, b, a, x1, y1, z1, r, g, b, a);
  }
  /** a dashed line following the ground: 6 m dashes, 4 m gaps, each dash in 2 m pieces */
  private dashOnGround(x0: number, z0: number, x1: number, z1: number, lift: number, r: number, g: number, b: number, a: number) {
    const t = this.world.terrain, L = Math.hypot(x1 - x0, z1 - z0);
    if (L < 1) return;
    const ux = (x1 - x0) / L, uz = (z1 - z0) / L;
    for (let s0 = 0; s0 < L; s0 += 10) {
      const e = Math.min(L, s0 + 6);
      for (let s = s0; s < e; s += 2) {
        const sa = s, sb = Math.min(e, s + 2);
        const ax = x0 + ux * sa, az = z0 + uz * sa, bx = x0 + ux * sb, bz = z0 + uz * sb;
        this.line(ax, t.heightAt(ax, az) + lift, az, bx, t.heightAt(bx, bz) + lift, bz, r, g, b, a);
      }
    }
  }
  private drape(pts: [number, number][], r: number, g: number, b: number, a: number, closed: boolean, lift = 0.7) {
    const t = this.world.terrain;
    const n = pts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n];
      const d = Math.hypot(bx - ax, bz - az), k = Math.max(1, Math.ceil(d / 4));
      for (let j = 0; j < k; j++) {
        const t0 = j / k, t1 = (j + 1) / k;
        const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0, x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
        this.line(x0, t.heightAt(x0, z0) + lift, z0, x1, t.heightAt(x1, z1) + lift, z1, r, g, b, a);
      }
    }
  }
  private fpTmp = { x: 0, z: 0 };
  private footprint(u: Unit, r: number, g: number, b: number, a: number) {
    const c = Math.cos(u.facing), s = Math.sin(u.facing);
    // the outline of the formation itself (its slots round the anchor), so stragglers do not stretch it
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const ox = u.ax, oz = u.az;
    u.forEachSlotWorld((so, sx, sz) => {
      if (!so.alive) return;
      const dx = sx - ox, dz = sz - oz;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      x0 = Math.min(x0, lx); x1 = Math.max(x1, lx); z0 = Math.min(z0, lz); z1 = Math.max(z1, lz);
    }, this.fpTmp);
    if (x0 === Infinity) return;
    const p = 1.6; x0 -= p; x1 += p; z0 -= p; z1 += p;
    const w = (lx: number, lz: number): [number, number] => [ox + lx * c + lz * s, oz - lx * s + lz * c];
    this.drape([w(x0, z0), w(x1, z0), w(x1, z1), w(x0, z1)], r, g, b, a, true);
    // facing tick
    const fm = (z1 + 2.5);
    this.drape([w(-1.5, z1 + 0.5), w(0, fm), w(1.5, z1 + 0.5)], r, g, b, a, false);
  }
  private crosshair(x: number, z: number, rad: number, r: number, g: number, b: number, a: number) {
    this.circle(x, z, rad, r, g, b, a);
    this.drape([[x - rad * 1.5, z], [x - rad * 0.4, z]], r, g, b, a, false, 1);
    this.drape([[x + rad * 0.4, z], [x + rad * 1.5, z]], r, g, b, a, false, 1);
    this.drape([[x, z - rad * 1.5], [x, z - rad * 0.4]], r, g, b, a, false, 1);
    this.drape([[x, z + rad * 0.4], [x, z + rad * 1.5]], r, g, b, a, false, 1);
  }
  private circle(x: number, z: number, rad: number, r: number, g: number, b: number, a: number, dashed = false) {
    const pts: [number, number][] = [];
    const n = Math.max(24, Math.round(rad / 6));
    for (let i = 0; i < n; i++) pts.push([x + Math.cos(i / n * Math.PI * 2) * rad, z + Math.sin(i / n * Math.PI * 2) * rad]);
    if (!dashed) { this.drape(pts, r, g, b, a, true, 1); return; }
    for (let i = 0; i < n; i += 2) this.drape([pts[i], pts[(i + 1) % n]], r, g, b, a, false, 1);
  }

  private buildOverlays(ov: Overlay) {
    this.lines.length = 0;
    const w = this.world;
    for (const o of w.objectives.list) {
      const own = w.objectives.owner(o);
      const [r, g, b] = own === 'british' ? [0.35, 0.6, 1] : own === 'french' ? [1, 0.35, 0.3] : [1, 1, 1];
      this.circle(o.x, o.z, o.radius, r, g, b, o.contested ? 0.95 : 0.6, true);
    }
    // a scenario's exit: where the baggage (and a rearguard) leaves the field
    const ex = w.scenario.op?.exit;
    if (ex) { this.circle(ex.x, ex.z, ex.r, 0.55, 1, 0.55, 0.7, true); this.circle(ex.x, ex.z, ex.r * 0.6, 0.55, 1, 0.55, 0.35, true); }
    // a rearguard's staging point, where the outposts gather (amber, dashed)
    const stg = w.scenario.op?.staging;
    if (stg) this.circle(stg.x, stg.z, stg.r, 1, 0.8, 0.35, 0.6, true);
    // scouts' reports: the ground each body was somewhere about
    for (const q of w.scouts.reports) {
      const a = w.phase === 'deploy' ? 0.85 : 0.5;
      if (q.kind !== 'rumour') { this.circle(q.x, q.z, q.r, 0.75, 0.78, 0.84, a * 0.8, true); continue; }
      // a rumour: only the ground, and the way they are said to be coming
      this.circle(q.x, q.z, q.r, 1, 0.72, 0.25, a, true);
      const s = Math.sin(q.yaw), c = Math.cos(q.yaw), tip = q.r + 130, tx = q.x + s * tip, tz = q.z + c * tip;
      this.dashOnGround(q.x + s * q.r, q.z + c * q.r, tx, tz, 1.5, 1, 0.72, 0.25, a);
      for (const k of [2.6, -2.6]) this.drape([[tx, tz], [tx + Math.sin(q.yaw + k) * 30, tz + Math.cos(q.yaw + k) * 30]], 1, 0.72, 0.25, a, false, 1.5);
    }
    let supplyShown = false;
    for (const u of ov.selected) {
      if (u.removed) continue;
      this.footprint(u, 0.35, 1, 0.45, 0.95);
      const o = u.order;
      if (o.type === 'move' || o.type === 'withdraw' || (o.type === 'attack' && o.target)) {
        const tx = o.type === 'attack' ? o.target!.cx : o.x, tz = o.type === 'attack' ? o.target!.cz : o.z;
        const pts: [number, number][] = [[u.cx, u.cz]];
        for (let i = Math.max(0, u.pathIdx); i < u.path.length; i++) pts.push([u.path[i].x, u.path[i].z]);
        if (o.type === 'attack') pts.push([tx, tz]);
        const [r, g, b] = o.type === 'attack' ? [1, 0.4, 0.3] : [0.4, 1, 0.5];
        this.drape(pts, r, g, b, 0.5, false, 1.2);
      }
      // a purpose: the ground it is about, and the way there
      if (u.task) {
        const q = u.task, c = TASK_RGB[q.kind], gx = q.unit ? q.unit.cx : q.x, gz = q.unit ? q.unit.cz : q.z;
        if (!q.unit || q.unit.side === w.playerSide || q.unit.spotted[w.playerSide]) {
          // (faint once an order to do something else is on its way)
          const k = w.cmd.replaced(u) ? 0.35 : 1;
          this.circle(gx, gz, q.unit ? Math.max(18, q.unit.radius + 6) : q.r, c[0], c[1], c[2], 0.75 * k);
          this.dashOnGround(u.cx, u.cz, gx, gz, 1.5, c[0], c[1], c[2], 0.45 * k);
        }
      }
      if (u.art && u.art) this.circle(u.cx, u.cz, u.art.effectiveRangeM, 1, 0.9, 0.5, 0.25, true);
      // ammunition: show where the reserve can be drawn when the HQ is selected or a company runs low
      if (!supplyShown && (u.def.category === 'hq' || (u.firearm && !u.art && u.ammo / Math.max(1, u.ammoMax) < 0.25))) {
        supplyShown = true;
        for (const h of w.units) if (h.side === u.side && h.def.category === 'hq' && !h.removed && !h.isRouting) this.circle(h.cx, h.cz, SUPPLY_RADIUS, 0.95, 0.8, 0.35, 0.45, true);
      }
      if (u.fireTarget && !ov.selected.has(u.fireTarget) && !u.groundTarget) this.footprint(u.fireTarget, 1, 0.45, 0.3, 0.55);
      // guns laid on a spot of ground: a cross-hair there and a dashed line from the battery
      if (u.groundTarget) {
        const g = u.groundTarget;
        this.crosshair(g.x, g.z, 6, 1, 0.55, 0.25, 0.95);
        this.dashOnGround(u.cx, u.cz, g.x, g.z, 1.5, 1, 0.55, 0.25, 0.5);
      }
    }
    if (ov.aimSpot) this.crosshair(ov.aimSpot.x, ov.aimSpot.z, 6, 1, 0.85, 0.4, 0.8);
    // occupy preview: a small mark where each man would stand
    if (ov.spots) {
      const tt = w.terrain;
      for (const p of ov.spots) {
        const y = tt.heightAt(p.x, p.z) + 0.25;
        this.line(p.x - 0.5, y, p.z - 0.5, p.x + 0.5, y, p.z + 0.5, 0.5, 1, 0.55, 0.95);
        this.line(p.x - 0.5, y, p.z + 0.5, p.x + 0.5, y, p.z - 0.5, 0.5, 1, 0.55, 0.95);
      }
    }
    if (ov.hovered && !ov.selected.has(ov.hovered)) {
      const enemy = ov.hovered.side !== w.playerSide;
      this.footprint(ov.hovered, enemy ? 1 : 1, enemy ? 0.4 : 1, enemy ? 0.35 : 1, 0.7);
    }
    if (ov.targeted) this.footprint(ov.targeted, 1, 0.25, 0.2, 1);
    // line of sight from each selected unit to the cursor: green where it can see, red beyond the block
    if (ov.sight) {
      const tt = w.terrain, P = ov.sight, ty = tt.heightAt(P.x, P.z) + P.h;
      let n = 0;
      for (const u of ov.selected) {
        if (u.removed || u.side !== w.playerSide || n++ >= 8) continue;
        const sl = w.sightLine(u, P.x, P.z, P.h);
        const mx = sl.ox + (P.x - sl.ox) * sl.reach, my = sl.oy + (ty - sl.oy) * sl.reach, mz = sl.oz + (P.z - sl.oz) * sl.reach;
        this.line(sl.ox, sl.oy, sl.oz, mx, my, mz, 0.45, 1, 0.5, 0.85);
        if (sl.reach < 1) {
          this.line(mx, my, mz, P.x, ty, P.z, 1, 0.3, 0.25, 0.55);
          // a short post where the view is cut
          this.line(mx, my - 1.5, mz, mx, my + 1.5, mz, 1, 0.3, 0.25, 0.95);
        }
      }
    }
    // who is firing at whom: a line from shooter to target that fades a few seconds after the last shot
    const t = w.terrain;
    for (const u of w.units) {
      if (u.removed || !u.fireTarget || u.fireMode === 'hold') continue;
      const visible = u.side === w.playerSide || u.spotted[w.playerSide];
      if (!visible) continue;
      const age = w.time - u.firedT;
      if (age > 4) continue;
      const tg = u.fireTarget;
      if (tg.side !== w.playerSide && !tg.spotted[w.playerSide]) continue;
      // only the fire of, or at, the selected units (owner, 2026-12-08: the field was full of dotted lines)
      const involved = ov.selected.has(u) || ov.selected.has(tg);
      if (!ov.fireLines || !involved) continue;
      const a = (involved ? 0.7 : 0.3) * (1 - age / 4);
      const own = u.side === w.playerSide;
      const [r, g, b] = own ? [0.55, 0.8, 1] : [1, 0.5, 0.35];
      // dashed, laid over the ground (a straight line between two far units cut through hills and hung in the sky)
      this.dashOnGround(u.cx, u.cz, tg.cx, tg.cz, 1.5, r, g, b, a);
    }
    // range rings (owner, 2026-11-18): effective range brighter, maximum range faint; artillery from its guns' figures
    if (ov.ranges) {
      let n = 0;
      for (const u of ov.selected) {
        if (u.removed || u.side !== w.playerSide || n++ >= 6) continue;
        const eff = u.art ? u.art.effectiveRangeM : u.firearm?.effectiveRangeM, max = u.art ? u.art.maxRangeM : u.firearm?.maxRangeM;
        if (!eff || !max) continue;
        for (const [R, a] of [[eff, 0.75], [max, 0.32]] as [number, number][]) {
          const seg = Math.min(160, Math.max(48, Math.round(R / 12)));
          // drawn as runs of points inside the map, so a ring that leaves the map is broken at its edge
          let run: [number, number][] = [];
          const flush = () => { if (run.length > 1) this.drape(run, 1, 0.86, 0.45, a, false, 1.4); run = []; };
          for (let k = 0; k <= seg; k++) {
            const th = k / seg * Math.PI * 2, x = u.cx + Math.sin(th) * R, z = u.cz + Math.cos(th) * R;
            if (w.terrain.inBounds(x, z, 1)) run.push([x, z]); else flush();
          }
          flush();
        }
      }
    }
    // orders chained: the way from place to place, a ring at each (before the battle, those of every unit)
    for (const u of w.phase === 'deploy' ? w.units : ov.selected) {
      if (u.removed || u.side !== w.playerSide) continue;
      const then = u.task ? u.task.then : u.queue; if (!then.length) continue;
      const k = ov.selected.has(u) ? 1 : 0.4, t0 = u.task;
      let at: [number, number] = t0 ? (t0.unit ? [t0.unit.cx, t0.unit.cz] : [t0.x, t0.z]) : u.order.type === 'idle' ? [u.cx, u.cz] : [u.order.x, u.order.z];
      for (const q of then) {
        const p = q.act?.task, tg = p ? p.unit : q.target;
        if (q.act && !p) continue;
        const to: [number, number] = tg ? [tg.cx, tg.cz] : p ? [p.x, p.z] : [q.x, q.z], c = p ? TASK_RGB[p.kind] : q.type === 'attack' ? [1, 0.4, 0.3] : [0.9, 0.9, 0.4];
        this.dashOnGround(at[0], at[1], to[0], to[1], 1.5, c[0], c[1], c[2], 0.6 * k);
        this.circle(to[0], to[1], p && !tg ? 40 : tg ? Math.max(18, tg.radius + 6) : 7, c[0], c[1], c[2], 0.8 * k);
        at = to;
      }
    }
    // an order on its way to a selected unit: its new goal, beating until it arrives
    const beat = 0.55 + 0.4 * Math.sin(performance.now() / 220);
    for (const d of w.cmd.out) if (d.state !== 'back') for (const { c } of d.orders) {
      if (!ov.selected.has(c.u) || (c.x === undefined && !c.target && !c.friend)) continue;
      const tg = c.friend ?? c.target, x = tg ? tg.cx : c.x!, z = tg ? tg.cz : c.z!;
      this.circle(x, z, tg ? Math.max(18, tg.radius + 6) : c.task ? 40 : 9, 1, 0.95, 0.7, beat);
      this.dashOnGround(c.u.cx, c.u.cz, x, z, 1.5, 1, 0.95, 0.7, beat * 0.7);
    }
    for (const p of ov.pings ?? []) { const a = (performance.now() - p.t) / 900; if (a < 1) this.circle(p.x, p.z, 4 + a * 20, 1, 1, 0.8, 1 - a); }
    // deployment zone
    if (w.phase === 'deploy') {
      for (const z of w.zones[w.playerSide]) {
        const pts: [number, number][] = [[z.x0, z.z0], [z.x1, z.z0], [z.x1, z.z1], [z.x0, z.z1]];
        this.drape(pts, 0.4, 0.95, 0.5, 0.95, true, 1.5);
        this.drape(pts.map(([x, zz]) => [x + (x < (z.x0 + z.x1) / 2 ? 2 : -2), zz + (zz < (z.z0 + z.z1) / 2 ? 2 : -2)] as [number, number]), 0.4, 0.95, 0.5, 0.6, true, 1.5);
        // diagonal hatching across the zone
        const span = z.z1 - z.z0;
        for (let x = z.x0 - span; x < z.x1; x += 40) {
          const xa = Math.max(z.x0, x), za = z.z0 + (xa - x), xb = Math.min(z.x1, x + span), zb = z.z0 + (xb - x);
          if (xb > xa) this.drape([[xa, za], [xb, zb]], 0.45, 0.95, 0.55, 0.28, false, 1.2);
        }
      }
    }
  }

  private initShadowMap() {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    const T = gl.TEXTURE_2D_ARRAY; // layer 0: the whole view; layer 1: the ground close to the camera, much sharper
    gl.bindTexture(T, tex);
    gl.texStorage3D(T, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE, 2);
    gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(T, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(T, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(T, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(T, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, tex, 0, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (ok) { this.shadowFB = fb; this.shadowTex = tex; }
    else console.warn('Shadow map unavailable; rendering without real-time shadows.');
  }

  /** (re)create the multisampled scene buffer and its resolve texture */
  private ensureSceneFB(w: number, h: number) {
    if (this.fbW === w && this.fbH === h && this.sceneFB) return;
    const gl = this.gl;
    for (const f of [this.sceneFB, this.sceneMS]) if (f) gl.deleteFramebuffer(f);
    for (const r of [this.msColor, this.msDepth, this.resolveDepth]) if (r) gl.deleteRenderbuffer(r);
    if (this.sceneTex) gl.deleteTexture(this.sceneTex);
    this.fbW = w; this.fbH = h;
    this.samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.sceneTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.sceneFB = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.sceneTex, 0);
    this.resolveDepth = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.resolveDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.resolveDepth);
    let ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    this.sceneMS = null;
    if (ok && this.samples > 1) {
      const ms = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
      this.msColor = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.msColor);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.RGBA8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.msColor);
      this.msDepth = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, this.msDepth);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.msDepth);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) this.sceneMS = ms;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) { console.warn('Post-processing unavailable; drawing directly.'); this.painterly = false; }
  }

  /** the standards' cloth: a subdivided quad, and an atlas of the owner's two flags (Union Jack left, Afghan banner right) */
  // ---- ground textures (dust and gravel) and the map of where the gravel lies ----
  private groundTex: { dust: WebGLTexture; gravel: WebGLTexture; mask: WebGLTexture; dustMean: number[]; gravelMean: number[] } | null = null;
  private initGroundTextures() {
    const gl = this.gl, t = this.world.terrain;
    // how stony the ground is, per terrain cell (steep slopes are added in the shader)
    const ROCK: Partial<Record<Ground, number>> = { [Ground.Scree]: 1, [Ground.Cliff]: 1, [Ground.Gravel]: 0.9, [Ground.Ford]: 0.75, [Ground.Nullah]: 0.8, [Ground.Karez]: 0.5, [Ground.Scrub]: 0.35, [Ground.Dirt]: 0.12, [Ground.Forest]: 0.2 };
    const m = new Uint8Array(t.nx * t.nz);
    for (let i = 0; i < m.length; i++) m[i] = Math.round((ROCK[t.ground[i] as Ground] ?? 0) * 255);
    const mask = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, mask);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, t.nx, t.nz, 0, gl.RED, gl.UNSIGNED_BYTE, m);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const load = (url: string, done: (tex: WebGLTexture, mean: number[]) => void) => this.loadDetail(url, done);
    let dust: [WebGLTexture, number[]] | null = null, gravel: [WebGLTexture, number[]] | null = null;
    const ready = () => { if (dust && gravel) this.groundTex = { dust: dust[0], gravel: gravel[0], mask, dustMean: dust[1], gravelMean: gravel[1] }; };
    load(dustUrl, (tx, mn) => { dust = [tx, mn]; ready(); });
    load(gravelUrl, (tx, mn) => { gravel = [tx, mn]; ready(); });
    load(plasterUrl, (tx, mn) => { this.detTex.plaster = { tex: tx, mean: mn, scale: 3.2, gain: 1.6 }; });
    load(rockUrl, (tx, mn) => { this.detTex.rock = { tex: tx, mean: mn, scale: 2.2, gain: 1.3 }; });
  }
  /** the soldiers' creases, fibre and wear (cloth.ts) */
  private initCloth(): WebGLTexture {
    const gl = this.gl, tex = gl.createTexture()!, aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, CLOTH_SIZE, CLOTH_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, clothTexture());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return tex;
  }
  /** a repeating photographic texture with mipmaps, and its mean colour (so shaders can use it as grain round 1.0) */
  private loadDetail(url: string, done: (tex: WebGLTexture, mean: number[]) => void) {
    const gl = this.gl;
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    {
      const img = new Image();
      img.onload = () => {
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        // its mean colour, so the shader can use it as grain round 1.0
        const cv = document.createElement('canvas'); cv.width = cv.height = 32;
        const g = cv.getContext('2d')!; g.drawImage(img, 0, 0, 32, 32);
        const px = g.getImageData(0, 0, 32, 32).data, mean = [0, 0, 0];
        for (let i = 0; i < px.length; i += 4) { mean[0] += px[i]; mean[1] += px[i + 1]; mean[2] += px[i + 2]; }
        done(tex, mean.map(v => v / (px.length / 4) / 255));
      };
      img.src = url;
    }
  }

  private initStandards() {
    const gl = this.gl;
    this.progFlag = createProgram(gl, S.FLAG_VS, S.FLAG_FS);
    this.uFl = uniforms(gl, this.progFlag, [...LIT_UNIFORMS, 'uTime', 'uFlag']);
    this.poleMesh = uploadMesh(gl, M.buildPole(), PROP_ATTR, PROP_INST);
    const mb = new MeshBuilder(2), NU = 10, NV = 3;
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) mb.vertex(i / NU, j / NV);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1; mb.tri(a, c, b); mb.tri(b, c, d); }
    this.clothMesh = uploadMesh(gl, mb, [{ loc: 0, size: 2 }], [{ loc: 4, size: 3 }, { loc: 5, size: 1 }, { loc: 6, size: 2 }, { loc: 7, size: 4 }, { loc: 8, size: 1 }, { loc: 9, size: 1 }]);
    const uk = new Image(), af = new Image();
    let n = 0;
    const done = () => {
      if (++n < 2) return;
      const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
      const g = cv.getContext('2d')!;
      g.drawImage(uk, 0, 0, 256, 128); g.drawImage(af, 256, 0, 170, 256);
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.flagTex = tex;
    };
    uk.onload = done; af.onload = done;
    uk.src = ukFlagUrl; af.src = frenchFlagUrl;
  }

  /** a standard carried by soldier at (x, gy, z): pole by his right shoulder, cloth flying downwind */
  private addStandard(x: number, gy: number, z: number, yaw: number, french: boolean, phase: number) {
    const px = x + Math.cos(yaw) * 0.35, pz = z - Math.sin(yaw) * 0.35;
    const H = french ? 6.2 : 5.2;
    let off = this.poleData.push(), a = this.poleData.arr;
    a[off] = px; a[off + 1] = gy; a[off + 2] = pz; a[off + 3] = 0; a[off + 4] = 1; a[off + 5] = H; a[off + 6] = 1; a[off + 7] = 1; a[off + 8] = 1; a[off + 9] = 1;
    const wind = this.world.scenario.wind, wl = Math.hypot(wind.x, wind.z);
    const wx = wl > 0.01 ? wind.x / wl : 1, wz = wl > 0.01 ? wind.z / wl : 0;
    const hoist = french ? -1 : 1;
    off = this.clothData.push(); a = this.clothData.arr;
    a[off] = px; a[off + 1] = gy + H - 0.05; a[off + 2] = pz; a[off + 3] = Math.atan2(-hoist * wz, hoist * wx);
    if (french) { a[off + 4] = 1.6; a[off + 5] = 2.4; a[off + 6] = 256 / 512; a[off + 7] = 0; a[off + 8] = 426 / 512; a[off + 9] = 1; }
    else { a[off + 4] = 1.9; a[off + 5] = 0.95; a[off + 6] = 0; a[off + 7] = 0; a[off + 8] = 0.5; a[off + 9] = 0.5; }
    a[off + 10] = hoist; a[off + 11] = phase;
  }

  private setLit(u: U, vp: Float32Array, cam: RTSCamera) {
    const gl = this.gl;
    gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniform3f(u.uSun, SUN[0], SUN[1], SUN[2]);
    gl.uniform3f(u.uCam, cam.ex, cam.ey, cam.ez);
    gl.uniform3fv(u.uSunCol, LOOK.sunCol); gl.uniform3fv(u.uSkyCol, LOOK.skyCol); gl.uniform3fv(u.uGndCol, LOOK.gndCol);
    gl.uniform3fv(u.uFogSun, LOOK.fogSun); gl.uniform3fv(u.uFogAway, LOOK.fogAway);
    gl.uniform1f(u.uFogDen, LOOK.fogDen); gl.uniform1f(u.uHazeY, LOOK.hazeY);
    gl.uniformMatrix4fv(u.uLightVP, false, this.lightVP);
    gl.uniformMatrix4fv(u.uLightNear, false, this.nearVP);
    gl.uniform1i(u.uShadow, 1);
    gl.uniform1f(u.uTexel, 1 / SHADOW_SIZE);
    gl.uniform1f(u.uShadowOn, this.shadowFB && this.painterly && this.quality === 'high' ? this.nearOn ? 2 : 1 : 0);
    if (u.uFlare) gl.uniform4fv(u.uFlare, this.flareU);
  }

  private *figSets(): Generator<FigSet, void, undefined> { yield this.dHorse; yield this.dMount; yield* Object.values(this.dLoads); yield* Object.values(this.dParts); yield this.dLimber; yield this.dLitter; yield this.dTraces; yield* Object.values(this.dGuns); yield* this.figs.values(); yield* this.ghosts.values(); }

  private drawFigures(shadow?: 'near' | 'far', ghosts = false): number {
    const gl = this.gl, st = this.stats;
    let calls = 0;
    const draw = (m: GPUMesh, d: InstanceData) => { if (d.n) { drawInstanced(gl, m, d, true); calls++; st.figTris += m.count / 3 * d.n; } };
    for (const f of this.figSets()) {
      if (!!f.ghost !== ghosts) continue;
      const pr = shadow ? this.dF : this.uF;
      gl.uniform1i(pr.uHold, !f.hold ? 0 : f.hold === 'rifle' || f.hold === 'musket' || f.hold === 'jezail' ? 1 : 2);
      const cast = shadow === 'near' ? f.close : f.shadow;
      if (shadow ? !cast.n : !f.data.some(d => d.n)) continue;
      if (!shadow) gl.uniform1f(pr.uLoose, f.loose ? 1 : 0);
      if (f.hold) gl.uniform4fv(pr['uPose[0]'], poseData(f.hold));
      if (shadow) draw(f.mesh[shadow === 'near' ? Math.min(1, f.mesh.length - 1) : f.mesh.length - 1], cast);
      else f.mesh.forEach((m, i) => { draw(m, f.data[i]); st.figLod[i] += f.data[i].n; });
    }
    return calls;
  }

  /** the sun's view of the area around the camera target */
  private aimShadow(cam: RTSCamera) {
    this.aimMap(this.lightVP, cam.tx, cam.tz, cam.yaw, Math.max(110, Math.min(900, cam.dist * 1.05)));
    // looking closely, a second map over the nearest ground alone: a few centimetres to the texel, so legs and rifles show
    this.nearOn = cam.riding || cam.dist < 75;
    if (cam.riding) this.aimMap(this.nearVP, cam.ex, cam.ez, cam.yaw, 30);
    else if (this.nearOn) this.aimMap(this.nearVP, cam.tx, cam.tz, cam.yaw, Math.max(20, cam.dist));
  }
  private aimMap(out: Float32Array, tx: number, tz: number, yaw: number, half: number) {
    // centre a little ahead of the target, toward where the camera looks
    const cx = tx - Math.sin(yaw) * half * 0.35, cz = tz - Math.cos(yaw) * half * 0.35;
    const cy = this.world.terrain.heightAt(tx, tz);
    // snap to shadow texels along the light's axes to stop shimmering
    const view = mat4();
    lookAt(view, cx + SUN[0] * 1500, cy + SUN[1] * 1500, cz + SUN[2] * 1500, cx, cy, cz);
    const texel = (half * 2) / SHADOW_SIZE;
    view[12] = Math.round(view[12] / texel) * texel; view[13] = Math.round(view[13] / texel) * texel;
    const proj = mat4();
    ortho(proj, -half, half, -half, half, 900, 2400);
    multiply(out, proj, view);
  }

  /** depth-only render from the sun (aimShadow first) */
  private shadowPass(cam: RTSCamera): number {
    const gl = this.gl;
    if (!this.shadowFB) return 0;
    let calls = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFB);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    // (the shader keeps its own margin, in metres; this adds to it on ground that is steep to the sun)
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2.0);
    for (let near = 0; near < (this.nearOn ? 2 : 1); near++) {
      const vp = near ? this.nearVP : this.lightVP;
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, this.shadowTex, 0, near);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.depthTerrain);
      gl.uniformMatrix4fv(this.dT.uVP, false, vp); gl.uniform1f(this.dT.uLower, 0);
      gl.bindVertexArray(this.terrainMesh.vao);
      calls += this.drawGround(vp);
      gl.useProgram(this.depthProp);
      gl.uniformMatrix4fv(this.dP.uVP, false, vp);
      for (const p of this.props) if (p.data.n) { const seen = this.seeProp(p, vp, 0); if (seen.n) { drawInstanced(gl, p.mesh, seen, true); calls++; } }
      calls += this.drawTrees(cam, vp);
      gl.useProgram(this.depthFig);
      gl.uniformMatrix4fv(this.dF.uVP, false, vp);
      calls += this.drawFigures(near ? 'near' : 'far');
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return calls;
  }

  /** star shells for the shaders (up to three) and as points */
  private flareU = new Float32Array(12);
  private flarePts: [number, number, number][] = [];
  private updateFlares() {
    const w = this.world, t = w.terrain;
    this.flareU.fill(0); this.flarePts = [];
    let k = 0;
    for (const f of w.flares) {
      if (w.time < f.t0 || w.time >= f.until || k >= 3) continue;
      const age = (w.time - f.t0) / (f.until - f.t0);
      const y = t.heightAt(f.x, f.z) + 140 - 110 * age;
      const flick = 0.92 + 0.08 * Math.sin(w.time * 23 + k * 5);
      const s = Math.min(1, (w.time - f.t0) * 1.5) * (1 - smoothstep(0.8, 1, age)) * 1.3 * flick * darkness(w);
      this.flareU.set([f.x, y, f.z, s], k * 4); k++;
      this.flarePts.push([f.x, y, f.z]);
    }
  }
  /** rain streaks and snowflakes in a box about the eye, drawn as points (rain thin and fast, snow drifting) */
  private preData = new Float32Array(2600 * 8);
  private precipitation(cam: RTSCamera, _dt: number): number {
    const w = this.world, wx = w.cond.weather;
    if (wx === 'clear' || this.quality === 'low') return 0;
    const rain = wx === 'rain', n = rain ? 1500 : 2600, B = rain ? 70 : 130, tm = performance.now() / 1000;
    const fall = rain ? 16 : 1.1, H = rain ? 70 : 60;
    const snowBase = rain ? 0 : w.terrain.heightAt(cam.tx, cam.tz) - 8;
    const lum = Math.min(1, 0.25 + LOOK.skyCol[1] * 1.6);
    const d = this.preData;
    const wind = w.scenario.wind;
    for (let i = 0; i < n; i++) {
      const h1 = Math.sin(i * 12.9898) * 43758.5453, h2 = Math.sin(i * 78.233) * 12543.123, h3 = Math.sin(i * 39.425) * 24634.6345;
      const r1 = h1 - Math.floor(h1), r2 = h2 - Math.floor(h2), r3 = h3 - Math.floor(h3);
      const yy = ((r3 * H - fall * tm) % H + H) % H;
      const drift = (H - yy) / fall;
      let x = r1 * 2 * B + (wind.x * (rain ? 3 : 1.5)) * drift + (rain ? 0 : Math.sin(tm * 0.35 + i) * 0.8);
      let z = r2 * 2 * B + (wind.z * (rain ? 3 : 1.5)) * drift;
      // rain falls in a box about the eye; snow falls in a fixed patch of sky over the ground being watched,
      // so the flakes do not ride along with the camera (owner: the blizzard about the eye was dizzying)
      const ox = rain ? cam.ex : cam.tx, oz = rain ? cam.ez : cam.tz;
      x = ox - B + (((x - (ox - B)) % (2 * B)) + 2 * B) % (2 * B);
      z = oz - B + (((z - (oz - B)) % (2 * B)) + 2 * B) % (2 * B);
      const y = rain ? cam.ey - H * 0.45 + yy : snowBase + yy;
      if (rain) {
        // a streak along the fall, slanted by the wind
        const c = 0.72 * lum, a = 0.28;
        this.lines.push(x, y, z, c, c * 1.03, c * 1.1, a, x - wind.x * 0.18, y + 1.1, z - wind.z * 0.18, c, c * 1.03, c * 1.1, 0);
        continue;
      }
      const o = i * 8;
      d[o] = x; d[o + 1] = y; d[o + 2] = z;
      // no flakes right in front of the lens: close up they swim across the screen as big blobs
      const near = Math.hypot(x - cam.ex, y - cam.ey, z - cam.ez);
      d[o + 3] = near < 14 ? 0 : 0.34 * Math.min(1, (near - 14) / 20);
      const v = Math.min(0.95, 0.35 + lum * 0.6); // self-lit (alpha + 2), so the flakes are not shaded like smoke
      d[o + 4] = v; d[o + 5] = v; d[o + 6] = v * 1.04; d[o + 7] = 2.8;
    }
    return rain ? 0 : n;
  }
  render(cam: RTSCamera, alpha: number, ov: Overlay, dt: number) {
    const gl = this.gl, w = this.world; this.clock += dt;
    if (w.terrain.version !== this.boxVer) this.fillBoxes();
    const dpr = (this.quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 1.5)) * this.sharp;
    const cw = Math.floor(this.canvas.clientWidth * dpr), ch = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    let calls = 0;
    // gather dynamic instances first (needed by both passes)
    this.stats.figTris = 0; this.stats.propTris = 0; this.stats.figLod.fill(0);
    const shadows = this.painterly && this.quality === 'high' && !!this.shadowFB;
    if (shadows) this.aimShadow(cam);
    this.setView(cam, ch, shadows);
    this.gatherUnits(alpha, dt);
    this.drawGallopers(alpha); this.drawParties(alpha); this.drawScouts();
    this.drawPicketed();
    if (this.painterly) { if (shadows) calls += this.shadowPass(cam); this.ensureSceneFB(cw, ch); }
    const target = this.painterly ? (this.sceneMS ?? this.sceneFB) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, cw, ch);
    LOOK = lookFor(w); this.updateFlares();
    gl.clearColor(LOOK.fogAway[0], LOOK.fogAway[1], LOOK.fogAway[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.shadowTex); gl.activeTexture(gl.TEXTURE0);
    // sky
    invert(this.invVP, cam.vp);
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false);
    gl.useProgram(this.progSky); this.setLit(this.uS, cam.vp, cam);
    gl.uniformMatrix4fv(this.uS.uInvVP, false, this.invVP);
    gl.uniform3fv(this.uS.uZen, LOOK.zen); gl.uniform1f(this.uS.uOvercast, LOOK.overcast); gl.uniform1f(this.uS.uCloud, LOOK.cloud);
    gl.bindVertexArray(this.emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); calls++;
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);
    // terrain
    const t = w.terrain;
    gl.useProgram(this.progTerrain); this.setLit(this.uT, cam.vp, cam);
    gl.uniform4f(this.uT.uBounds, t.minX, t.minZ, -t.minX, -t.minZ);
    gl.uniform1f(this.uT.uLower, 0);
    const gt = this.groundTex;
    gl.uniform1f(this.uT.uTex, gt ? 1 : 0);
    if (gt) {
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, gt.dust); gl.uniform1i(this.uT.uDust, 3);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, gt.gravel); gl.uniform1i(this.uT.uGravel, 4);
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, gt.mask); gl.uniform1i(this.uT.uMask, 5);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform3fv(this.uT.uDustMean, gt.dustMean); gl.uniform3fv(this.uT.uGravelMean, gt.gravelMean);
      const rk = this.detTex.rock;
      gl.uniform1f(this.uT.uRockOn, rk ? 1 : 0);
      if (rk) { gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, rk.tex); gl.uniform1i(this.uT.uRock, 7); gl.activeTexture(gl.TEXTURE0); gl.uniform3fv(this.uT.uRockMean, rk.mean); }
    }
    this.bindSeen();
    gl.bindVertexArray(this.terrainMesh.vao);
    calls += this.drawGround(cam.vp);
    if (this.backdropMesh) {
      gl.uniform1f(this.uT.uLower, 1.2);
      gl.bindVertexArray(this.backdropMesh.vao);
      gl.drawElements(gl.TRIANGLES, this.backdropMesh.count, this.backdropMesh.indexType, 0); calls++;
    }
    // props
    gl.useProgram(this.progProp); this.setLit(this.uP, cam.vp, cam); gl.uniform1f(this.uP.uAlpha, 1);
    gl.uniform1i(this.uP.uDet, 6);
    for (const p of this.props) {
      if (!p.data.n) continue;
      const seen = this.seeProp(p, cam.vp, 1.6); if (!seen.n) continue;
      const dt = p.det && this.detTex[p.det];
      gl.uniform1f(this.uP.uDetOn, dt ? 1 : 0);
      if (dt) {
        gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, dt.tex); gl.activeTexture(gl.TEXTURE0);
        gl.uniform3fv(this.uP.uDetMean, dt.mean); gl.uniform1f(this.uP.uDetScale, dt.scale); gl.uniform1f(this.uP.uDetGain, dt.gain);
      }
      drawInstanced(gl, p.mesh, seen, true); calls++;
    }
    calls += this.drawTrees(cam) + this.drawCrops(cam);
    gl.useProgram(this.progProp); gl.uniform1f(this.uP.uDetOn, 0);
    this.flagData.reset();
    for (const o of w.objectives.list) {
      const k = (o.progress + 1) / 2;
      const off = this.flagData.push(), a = this.flagData.arr;
      a[off] = o.x; a[off + 1] = t.heightAt(o.x, o.z); a[off + 2] = o.z; a[off + 3] = 0.6; a[off + 4] = 1.4; a[off + 5] = 1.4; a[off + 6] = 1.4;
      a[off + 7] = lerp(0.85, 0.25, k); a[off + 8] = lerp(0.2, 0.45, k); a[off + 9] = lerp(0.2, 0.9, k);
    }
    drawInstanced(gl, this.flagMesh, this.flagData); calls++;
    if (this.poleData.n) { drawInstanced(gl, this.poleMesh, this.poleData); calls++; }
    if (this.waterMesh || this.floodMesh) {
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(this.uP.uAlpha, 0.78);
      if (this.floodMesh) { drawInstanced(gl, this.floodMesh, this.waterData, false); calls++; }
      gl.uniform1f(this.uP.uAlpha, 1);
      if (this.waterMesh) {
        gl.useProgram(this.progWater); this.setLit(this.uW, cam.vp, cam); gl.uniform1f(this.uW.uTime, w.time % 3600);
        drawInstanced(gl, this.waterMesh, this.waterData, false); calls++;
      }
      gl.disable(gl.BLEND);
    }
    calls += this.drawPatches(cam);
    // figures
    gl.useProgram(this.progFig); this.setLit(this.uF, cam.vp, cam);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.clothTex); gl.uniform1i(this.uF.uCloth, 2); gl.activeTexture(gl.TEXTURE0); gl.uniform1f(this.uF.uDetail, this.quality === 'low' ? 0 : 1);
    gl.disable(gl.CULL_FACE);
    gl.uniform1f(this.uF.uGhost, 0); calls += this.drawFigures();
    if (w.scouts.reports.length) { gl.uniform1f(this.uF.uGhost, 1); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); calls += this.drawFigures(undefined, true); gl.disable(gl.BLEND); }
    // standards' cloth (both sides lit)
    if (this.flagTex && this.clothData.n) {
      gl.useProgram(this.progFlag); this.setLit(this.uFl, cam.vp, cam);
      gl.uniform1f(this.uFl.uTime, w.time);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.flagTex); gl.uniform1i(this.uFl.uFlag, 2);
      gl.activeTexture(gl.TEXTURE0);
      drawInstanced(gl, this.clothMesh, this.clothData); calls++;
    }
    // overlays (lines)
    this.buildOverlays(ov);
    const nPre = this.precipitation(cam, dt);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (this.lines.length) {
      gl.useProgram(this.progLine);
      gl.uniformMatrix4fv(this.uL.uVP, false, cam.vp);
      gl.bindVertexArray(this.lineVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.lines), gl.DYNAMIC_DRAW);
      gl.depthFunc(gl.LEQUAL);
      gl.drawArrays(gl.LINES, 0, this.lines.length / 7); calls++;
      gl.depthFunc(gl.LESS);
    }
    // particles
    for (const p of w.projectiles) if (p.alive) this.effects.projectile(p.x, p.y, p.z);
    this.effects.update(dt);
    gl.useProgram(this.progPoint); this.setLit(this.uPt, cam.vp, cam);
    gl.uniform1f(this.uPt.uScale, ch * cam.proj[5] / 2); // (as the view is now: the rider's eye and the field glass count)
    gl.bindVertexArray(this.pointVAO); gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf);
    gl.depthMask(false);
    let np = 0;
    const op = this.ovPoints;
    for (const p of w.projectiles) {
      if (!p.alive || np >= 4000) continue;
      const o = np++ * 8; op[o] = lerp(p.px, p.x, alpha); op[o + 1] = lerp(p.py, p.y, alpha); op[o + 2] = lerp(p.pz, p.z, alpha); op[o + 3] = 0.5; op[o + 4] = 0.1; op[o + 5] = 0.1; op[o + 6] = 0.1; op[o + 7] = 2.95;
    }
    for (const q of ov.preview) {
      if (np >= 4000) break;
      const o = np++ * 8; op[o] = q.x; op[o + 1] = t.heightAt(q.x, q.z) + 0.6; op[o + 2] = q.z; op[o + 3] = Math.max(1.2, cam.dist / 160);
      op[o + 4] = ov.previewValid ? 0.45 : 1; op[o + 5] = ov.previewValid ? 1 : 0.4; op[o + 6] = ov.previewValid ? 0.55 : 0.3; op[o + 7] = 2.9;
    }
    // star shells: a hard white star drifting down
    for (const f of this.flarePts) { if (np >= 4000) break; const o = np++ * 8; op[o] = f[0]; op[o + 1] = f[1]; op[o + 2] = f[2]; op[o + 3] = 4; op[o + 4] = 1; op[o + 5] = 0.97; op[o + 6] = 0.85; op[o + 7] = 2.99; }
    gl.depthFunc(gl.ALWAYS);
    if (np) { gl.bufferData(gl.ARRAY_BUFFER, op.subarray(0, np * 8), gl.DYNAMIC_DRAW); gl.drawArrays(gl.POINTS, 0, np); calls++; }
    gl.depthFunc(gl.LESS);
    const nSmoke = this.seeSmoke(cam, cw, ch);
    if (nSmoke) {
      gl.bufferData(gl.ARRAY_BUFFER, this.smokeData.subarray(0, nSmoke * 8), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.POINTS, 0, nSmoke); calls++;
    }
    if (nPre) { gl.bufferData(gl.ARRAY_BUFFER, this.preData.subarray(0, nPre * 8), gl.DYNAMIC_DRAW); gl.drawArrays(gl.POINTS, 0, nPre); calls++; }
    gl.depthMask(true); gl.disable(gl.BLEND);
    // resolve + colour grade to the screen
    if (this.painterly && this.sceneFB) {
      if (this.sceneMS) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.sceneMS);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sceneFB);
        gl.blitFramebuffer(0, 0, cw, ch, 0, 0, cw, ch, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.progPost);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.sceneTex);
      gl.uniform1i(this.uPo.uTex, 0); gl.uniform2f(this.uPo.uRes, cw, ch);
      gl.bindVertexArray(this.emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); calls++;
      gl.enable(gl.DEPTH_TEST);
    }
    gl.bindVertexArray(null);
    this.stats.particles = this.effects.count;
    this.stats.drawCalls = calls;
  }
}

export type { Soldier };
export { Ground };
