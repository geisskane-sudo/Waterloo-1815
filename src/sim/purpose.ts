// Orders with a purpose (owner, 2026-12-26): the player names what is to be done, and the officer on the spot sees to
// the small moves. They can be given before the battle as standing tasks, and work with or without messengers.
//  take    – go to a place, clear it and hold it
//  hold    – defend an area of about 80 m, not a spot
//  support – keep by a friendly unit, fire on what threatens it and step in when it is in trouble
//  harass  – keep an enemy (or whoever is about a place) under fire at long range, and give ground when rushed
// Documented: Roberts at the Peiwar told an officer to charge when he reached the foot of the pass without waiting for
// orders, and others worked uphill towards the firing (Forty-One Years in India, ch. 46). Interpretation: these four.
// Runs twice a second for each unit with a task; a plain order (move, attack, halt, withdraw) ends it (command.ts).
import type { World } from './world';
import type { Order, Unit } from './unit';
import { angleDiff, clamp, yawTo } from '../core/math';
import { BOLD, temperOf } from './temper';
import { occupyValue, wallValue } from './occupy';
import { standoffRange } from './movement';

export type TaskKind = 'take' | 'hold' | 'support' | 'harass';
export const TASK_NAMES: Record<TaskKind, string> = { take: 'Take', hold: 'Hold', support: 'Support', harass: 'Harass' };
export interface Task {
  kind: TaskKind;
  /** the goal, and how far about it the unit may shift */
  x: number; z: number; r: number;
  place: string;
  /** the friend supported, or the enemy harassed */
  unit?: Unit;
  /** the units given it together, and this one's number among them */
  group: Unit[]; idx: number;
  /** what the officer is about, for the unit's card */
  note: string;
  taken?: boolean;
  /** the ground he has chosen */
  spot?: Spot; spotT?: number;
  /** when he stopped to fire; no second thoughts before `until`; resting after a check until `restT` */
  boutT?: number; until?: number; restT?: number;
  /** nearest he has got to the goal and when, to know when he is held up */
  best?: number; bestT?: number;
  toldT: Record<string, number>;
  /** when last under fire, and since when in line to meet a rush (drilled troops: `ground`) */
  hotT?: number; lineT?: number;
  /** the orders chained after it, begun when it is done (`finished`) */
  then: Order[];
  /** since when no enemy has been about */
  quietT?: number;
}
interface Spot { x: number; z: number; yaw: number; score: number }

const HOLD_R = 80;
const dist = (a: { cx: number; cz: number }, x: number, z: number) => Math.hypot(a.cx - x, a.cz - z);
export const canTask = (u: Unit) => u.def.category !== 'hq' && !u.def.baggage && !u.ai.stranded && !u.ai.asleep;

/** what the ground is called on the map */
export function placeName(w: World, x: number, z: number): string {
  let best = '', bd = Infinity;
  for (const o of w.objectives.list) { const d = Math.hypot(o.x - x, o.z - z); if (d < o.radius + 50 && d < bd) { bd = d; best = o.name; } }
  return best || 'the marked ground';
}

export function giveTask(w: World, u: Unit, kind: TaskKind, x: number, z: number, unit: Unit | undefined, group: Unit[], then: Order[] = []) {
  if (!canTask(u) || (kind === 'support' && (!unit || unit === u || unit.removed))) { u.queue = then; return; } // (nobody to support: on to the next)
  const ob = kind === 'take' || kind === 'hold' ? w.objectives.list.find(o => Math.hypot(o.x - x, o.z - z) < o.radius) : undefined;
  if (ob) { x = ob.x; z = ob.z; }
  u.clearQueue(); u.ai.susp = undefined; u.ai.occClick = undefined; u.holdGround = false;
  if (dist(u, x, z) > 60) u.occupy = false;
  u.task = { kind, x, z, r: ob ? Math.min(HOLD_R, ob.radius) : HOLD_R, place: placeName(w, x, z), unit, group, idx: Math.max(0, group.indexOf(u)), note: '', toldT: {}, then };
}

/** done, so that the officer goes on to the orders chained after it: a place taken and clear; ground held, a friend
 *  supported or an enemy harassed until none of the enemy has been about for a minute */
function finished(w: World, u: Unit, t: Task, foes: Unit[]): boolean {
  const f = t.unit && t.unit.side === u.side ? t.unit : null, about = foes.some(e => dist(e, t.x, t.z) < (t.kind === 'take' ? 160 : 380));
  const there = t.kind === 'take' ? !!t.taken : t.kind === 'harass' ? true : dist(u, t.x, t.z) < t.r + 60 && !(f && (f.speedNow > 0.3 || f.order.type !== 'idle'));
  if (about || !there || u.speedNow > 0.3) { t.quietT = undefined; return false; }
  t.quietT ??= w.time;
  return w.time - t.quietT > (t.kind === 'take' ? 10 : 60);
}

const report = (w: World, u: Unit, key: string, text: string, gap = 100) => {
  const t = u.task!; if (w.time - (t.toldT[key] ?? -999) < gap) return;
  t.toldT[key] = w.time; w.message(`${u.short} ${text}`, u.side);
};
const foesOf = (w: World, u: Unit) => w.enemiesOf(u).filter(e => e.spotted[u.side] && !e.isRouting && e.alive >= 8 && !e.def.baggage);
const men = (list: Unit[], x: number, z: number, r: number) => list.reduce((a, o) => a + (dist(o, x, z) < r ? o.alive : 0), 0);
const friends = (w: World, u: Unit) => w.units.filter(o => o.side === u.side && !o.removed && !o.isRouting && o.alive > 0 && !o.def.baggage);
const byRange = (u: Unit, list: Unit[]) => list.slice().sort((a, b) => dist(u, a.cx, a.cz) - dist(u, b.cx, b.cz));

/** go there, unless already on the way or there */
function go(w: World, u: Unit, x: number, z: number, yaw: number | null, run = false, near = 14) {
  if (u.order.type === 'move' && Math.hypot(u.order.x - x, u.order.z - z) < 20) return;
  if (Math.hypot(u.ax - x, u.az - z) < near) { if (yaw !== null) stand(u, yaw); return; }
  const p = w.pf.nearestPassable(x, z, u.def.mobility);
  u.occupy = false; u.orderMove(p.x, p.z, yaw, run);
}
/** halt here and face that way */
function stand(u: Unit, yaw: number) {
  if (u.order.type !== 'idle') u.orderHalt();
  if (!u.occupying && u.formation !== 'square' && Math.abs(angleDiff(u.order.facing, yaw)) > 0.35) u.order.facing = yaw;
}

const searched = new WeakMap<World, number>();
/** the best ground to fire from within r of a place: a view of the enemy, or of the way he would come; height, cover, room */
function fireSpot(w: World, u: Unit, x: number, z: number, r: number, foes: Unit[]): Spot | null {
  if (searched.get(w) === w.tick) return null; // (one search a tick: it is dear)
  searched.set(w, w.tick);
  const t = w.terrain, marks = foes.filter(e => dist(e, x, z) < 1000).sort((a, b) => dist(a, x, z) - dist(b, x, z)).slice(0, 3);
  const reach = u.art ? u.art.effectiveRangeM : u.firearm?.effectiveRangeM ?? 250;
  let sx = 0, sz = 0; for (const e of marks) { const d = dist(e, x, z) + 40; sx += (e.cx - x) / d / d; sz += (e.cz - z) / d / d; }
  const yaw = marks.length ? Math.atan2(sx, sz) : w.frontYaw(u.side), h0 = t.heightAt(x, z), others = friends(w, u).filter(o => o !== u && dist(o, x, z) < r + 80);
  let best: Spot | null = null;
  for (let k = 0; k < 26; k++) {
    const a = k * 2.4 + u.id, q = r * Math.sqrt(k / 26);
    let px = x + Math.cos(a) * q, pz = z + Math.sin(a) * q;
    if (k === 1 && dist(u, x, z) < r) { px = u.ax; pz = u.az; }
    if (!t.inBounds(px, pz, 15) || !w.pf.isPassable(px, pz, u.def.mobility) || !w.pf.connected(u.ax, u.az, px, pz, u.def.mobility)) continue;
    const h = t.heightAt(px, pz), y = h + (u.def.category === 'cavalry' ? 2.4 : 1.5);
    let s = clamp((h - h0) / 15, -1, 1) * 0.25 + t.coverAt(px, pz) * (drilled(u) && w.time - (u.task?.hotT ?? -99) > 45 ? 0.2 : 0.45) - q / r * 0.15 - Math.hypot(px - u.ax, pz - u.az) / 1500 - t.slopeAt(px, pz) * 0.25;
    for (const e of marks) s += (t.los(px, y, pz, e.cx, e.cy + 1.3, e.cz) > 0.15 ? 1 : 0) * (Math.hypot(e.cx - px, e.cz - pz) < reach ? 1 : 0.45) / marks.length;
    for (const [da, d] of [[0, 90], [0, 220], [-0.5, 150], [0.5, 150]]) {
      const ex = px + Math.sin(yaw + da) * d, ez = pz + Math.cos(yaw + da) * d;
      if (t.inBounds(ex, ez, 2) && t.los(px, y, pz, ex, t.heightAt(ex, ez) + 1.2, ez) > 0.15) s += 0.18;
    }
    for (const o of others) { const g = o.task?.spot ?? { x: o.cx, z: o.cz }; if (Math.hypot(g.x - px, g.z - pz) < 14 + (u.radius + o.radius) * 0.7) s -= 0.7; }
    if (!u.art && w.inGunLane(u.side, px, pz)) s -= 0.8; // (not in front of the guns)
    if (!best || s > best.score) best = { x: px, z: pz, yaw, score: s };
  }
  return best;
}

export function updatePurpose(w: World, u: Unit) {
  const t = u.task; if (!t || w.phase !== 'battle' || u.removed || u.alive === 0) return;
  if (w.autoCommand && u.side === w.playerSide) return;
  if (u.isRouting) { t.note = 'broken'; t.boutT = t.until = undefined; t.spot = undefined; t.restT = w.time + 20; return; }
  if (u.inMelee || u.charging) { t.note = 'in the fight'; t.boutT = undefined; return; }
  if (u.pendingFormation || u.ai.susp || (u.art && w.time - (u.ai.ownT ?? -99) < 60)) return; // (seeing to a danger: initiative.ts)
  if (u.order.type === 'attack' && u.order.charge && u.order.target && !u.order.target.removed && !u.order.target.isRouting && u.state !== 'wavering' && dist(u, u.order.target.cx, u.order.target.cz) < 260) { t.note = 'going in'; return; }
  const foes = foesOf(w, u), near = byRange(u, foes)[0], nd = near ? dist(u, near.cx, near.cz) : Infinity;
  // shaken troops give ground and are got in hand again before they go on
  if (u.state === 'wavering' && !(t.restT && w.time < t.restT)) {
    t.restT = w.time + 45; t.boutT = undefined; t.spot = undefined;
    if (nd < 380 && !u.art && !u.occupying) { u.orderFace(yawTo(near.cx - u.cx, near.cz - u.cz)); u.orderWithdraw(110); report(w, u, 'back', `is falling back${t.kind === 'take' && !t.taken ? ' from ' + t.place : ''}: it needs support`); }
  }
  if (t.restT) {
    if (w.time < t.restT - 25 || (w.time < t.restT && u.state !== 'steady')) { t.note = 'getting the men in hand'; return; }
    t.restT = undefined;
  }
  if (t.then.length && finished(w, u, t, foes)) { const rest = t.then; u.task = null; u.orderHalt(); u.queue = rest; return; }
  if (t.kind === 'support') support(w, u, t, foes);
  else if (t.kind === 'harass') harass(w, u, t, foes);
  else if (t.kind === 'take' && !t.taken) take(w, u, t, foes);
  else hold(w, u, t, foes);
}

/** would he go in with the steel? */
function willCharge(w: World, u: Unit, e: Unit, fired: number): boolean {
  if (u.art || u.fatigue > 70 || u.state !== 'steady' || (u.def.category === 'cavalry' && e.formation === 'square')) return false;
  const bold = BOLD[temperOf(u)], ours = men(friends(w, u), u.cx, u.cz, 180), theirs = men(foesOf(w, u), e.cx, e.cz, 110) + 1, odds = ours / theirs;
  const soft = e.state !== 'steady' || e.suppression > 45;
  if (!u.firearm || u.def.category === 'cavalry') return odds > (soft ? 0.6 : 1.1) * bold;
  return (soft && odds > 0.85 * bold && fired > 20 * bold) || (odds > 1.7 * bold && fired > 35 * bold);
}

function take(w: World, u: Unit, t: Task, foes: Unit[]) {
  const d = dist(u, t.x, t.z), there = foes.filter(e => dist(e, t.x, t.z) < t.r + 45);
  if (u.art) { gunsFor(w, u, t, foes, t.x, t.z); return; }
  if (d < t.r * 0.6 && !there.length) {
    t.taken = true; t.spot = undefined; t.boutT = undefined;
    if (!t.group.some(o => o !== u && o.task?.taken && o.task.x === t.x && o.task.z === t.z)) report(w, u, 'taken', `has taken ${t.place}`);
    hold(w, u, t, foes); return;
  }
  if (d < (t.best ?? Infinity) - 25) { t.best = d; t.bestT = w.time; }
  const reach = u.firearm && u.def.category !== 'cavalry' ? standoffRange(u) * 1.1 : 230, ahead = yawTo(t.x - u.cx, t.z - u.cz);
  const inWay = byRange(u, foes).filter(e => { const r = dist(u, e.cx, e.cz); return r < reach && !e.art && w.canSee(u, e) && (there.includes(e) || r < 110 || (r < d + 60 && Math.abs(angleDiff(ahead, yawTo(e.cx - u.cx, e.cz - u.cz))) < 1.1)); });
  const mark = inWay.find(e => there.includes(e)) ?? inWay[0] ?? byRange(u, foes.filter(e => e.art && dist(u, e.cx, e.cz) < reach && w.canSee(u, e)))[0];
  if (!mark) {
    t.boutT = undefined; t.note = there.length ? 'closing on the enemy there' : 'on the way';
    // those who fight only hand to hand do not walk alone up to a strong enemy
    if (there.length && (!u.firearm || u.def.category === 'cavalry') && d < 340 && !willCharge(w, u, byRange(u, there)[0], 99)) {
      stand(u, ahead); t.note = 'waiting for support'; report(w, u, 'held', `is waiting before ${t.place}: the enemy there is too strong for it alone`); return;
    }
    // side by side, if several go together
    const lat = (t.idx - (t.group.length - 1) / 2) * Math.min(55, 110 / Math.max(1, t.group.length - 1)), k = d < 130 ? Math.min(1, d / 130) : 1;
    go(w, u, t.x + Math.cos(ahead) * lat * k * 0.6, t.z - Math.sin(ahead) * lat * k * 0.6, null); return;
  }
  const r = dist(u, mark.cx, mark.cz), yaw = yawTo(mark.cx - u.cx, mark.cz - u.cz);
  if (t.until && w.time < t.until && r > 100 && u.order.type === 'move') { t.note = 'moving up'; return; }
  t.boutT ??= w.time; const fired = w.time - t.boutT;
  const gone = t.group.some(o => o !== u && o.charging && dist(o, u.cx, u.cz) < 200); // the others are going in
  if (r < (u.def.category === 'cavalry' ? 260 : 160) && (there.includes(mark) || r < 90) && willCharge(w, u, mark, gone ? 99 : fired)) {
    u.occupy = false; u.orderAttack(mark, true, true); t.note = 'going in'; report(w, u, 'in', `goes in${there.includes(mark) ? ' for ' + t.place : ''}`, 60); return;
  }
  if (!u.firearm || u.def.category === 'cavalry') { stand(u, yaw); t.note = 'waiting for a chance'; if (fired > 60) report(w, u, 'held', `is waiting before ${t.place}: the enemy there is too strong for it alone`); return; }
  // by bounds: some fire while the others go forward; alone, after a few minutes' fire has told
  const mates = t.group.filter(o => o !== u && !o.removed && !o.isRouting && o.task === undefined ? false : o !== u && !!o.fireTarget && o.speedNow < 0.3).length, turn = Math.floor(w.time / 30) % 2 === t.idx % 2;
  const bout = 45 * BOLD[temperOf(u)];
  if (r > 95 && fired > (mates && turn ? 12 : bout) && u.suppression < 40 && u.recentLoss < 5 && (mates ? turn : true)) {
    const step = Math.min(65, r - 85), p = fireSpot(w, u, u.cx + Math.sin(yaw) * step, u.cz + Math.cos(yaw) * step, 32, foes);
    if (p) { t.boutT = undefined; t.until = w.time + 40; u.occupy = false; go(w, u, p.x, p.z, yaw, false, 6); t.note = 'moving up'; return; }
  }
  stand(u, yaw); t.note = 'firing before going on';
  if (w.time - (t.bestT ?? w.time) > 170) report(w, u, 'held', `is held up before ${t.place} and needs support`, 180);
}

const drilled = (u: Unit) => u.def.category === 'infantry' && u.def.discipline === 'regular' && u.def.formations.includes('line');
/** the enemy coming on to close: horse, swordsmen, or a body told to charge; how soon he must be met */
function rush(w: World, u: Unit, foes: Unit[]): Unit | undefined {
  return byRange(u, foes).find(e => {
    if (e.art) return false;
    const r = dist(u, e.cx, e.cz), horse = e.def.category === 'cavalry', on = e.charging || (e.order.type === 'attack' && e.order.charge);
    if (r > (horse ? 420 : 280) || !(on || ((horse || !e.firearm) && e.speedNow > 0.5)) || e.alive < u.alive * 0.3) return false;
    // coming this way, over open ground
    const to = yawTo(e.cx - u.cx, e.cz - u.cz), t = w.terrain; if (e.order.target !== u && Math.abs(angleDiff(e.facing, to + Math.PI)) > 0.7) return false;
    let c = 0; for (const d of [15, 35, 55, 75, 95]) { const x = u.cx + Math.sin(to) * Math.min(d, r), z = u.cz + Math.cos(to) * Math.min(d, r); c += t.coverAt(x, z) + (t.isSolid(x, z) ? 1 : 0); }
    return c / 5 < 0.25;
  });
}
/**
 * How drilled infantry hold their ground (owner, 2026-12-27: they always made for cover). In line, unless there is a wall or
 * breastwork to man; into cover once they are under fire; and out of it into line again, if there is time, when a charge
 * comes at them over open ground. Documented: the line that beat off the rush at Ahmed Khel by volleys (19 April 1880).
 */
function ground(w: World, u: Unit, t: Task, foes: Unit[], yaw: number) {
  if (u.suppression > 25 || u.recentLoss > 1.5) t.hotT = w.time;
  const e = u.occupying && u.ai.occWall ? undefined : rush(w, u, foes);
  if (e) {
    const r = dist(u, e.cx, e.cz);
    if ((u.occupy || u.formation !== 'line') && u.formation !== 'square' && r > (e.def.category === 'cavalry' ? 160 : 90)) {
      u.occupy = false; if (u.formation !== 'line' && u.formation !== 'deployed') u.setFormation('line');
      u.order.facing = yawTo(e.cx - u.cx, e.cz - u.cz); report(w, u, 'line', `forms line to meet ${e.short}`, 60);
    }
    t.lineT = w.time;
  }
  if (t.lineT !== undefined && w.time - t.lineT < 25) { if (!u.occupying) t.note = 'in line to meet a charge'; return; }
  if (u.occupy || u.order.type !== 'idle' || w.tick % 90 >= 15) return;
  if ((w.time - (t.hotT ?? -99) < 45 && occupyValue(w, u.ax, u.az, u.alive, yaw) > 0.4) || wallValue(w, u.ax, u.az, u.alive, yaw) > 0.4) u.occupy = true;
}

function hold(w: World, u: Unit, t: Task, foes: Unit[]) {
  const d = dist(u, t.x, t.z), about = byRange(u, foes), e = about[0], r = e ? dist(u, e.cx, e.cz) : Infinity;
  // horse and swordsmen ride or rush at whoever comes in, and go back to their ground
  if (e && !u.art && (!u.firearm || u.def.category === 'cavalry') && dist(e, t.x, t.z) < t.r + (u.def.category === 'cavalry' ? 130 : 50) && willCharge(w, u, e, 99)) { u.occupy = false; u.orderAttack(e, true, true); t.note = 'riding at an enemy who came too close'; if (u.def.category !== 'cavalry') t.note = 'rushing an enemy who came too close'; return; }
  if ((!t.spot || w.time - (t.spotT ?? 0) > (u.art ? 60 : 22)) && (r > 130 || d > t.r + 40)) {
    const p = fireSpot(w, u, t.x, t.z, t.r * 0.85, foes);
    if (p) { t.spotT = w.time + (u.id % 5); if (!t.spot || p.score > t.spot.score + (u.art ? 0.7 : 0.35) || Math.hypot(p.x - t.spot.x, p.z - t.spot.z) < 6) t.spot = p; else t.spot.score = Math.min(t.spot.score, p.score); }
  }
  const s = t.spot; if (!s) { if (d > t.r) go(w, u, t.x, t.z, null); return; }
  const yaw = e && r < 700 ? yawTo(e.cx - u.cx, e.cz - u.cz) : s.yaw;
  if (Math.hypot(u.ax - s.x, u.az - s.z) > (u.occupying ? 45 : 16) && (r > 110 || d > t.r + 40)) { t.note = d > t.r ? `going back to ${t.place}` : 'shifting to a better position'; if (!t.taken && d > t.r) t.note = `on the way to ${t.place}`; go(w, u, s.x, s.z, s.yaw); return; }
  if (u.art && u.deployState === 'limbered' && u.order.type === 'idle') u.startDeploy();
  if (!u.art) stand(u, yaw);
  t.note = '';
  if (drilled(u)) ground(w, u, t, foes, yaw);
  else if (u.def.category === 'infantry' && !u.occupy && u.order.type === 'idle' && w.tick % 90 < 15 && occupyValue(w, u.ax, u.az, u.alive, yaw) > 0.4) u.occupy = true;
  t.note ||= u.occupying ? `holding ${t.place} from ${u.mansWall ? 'behind the wall' : 'cover'}` : drilled(u) && u.formation === 'line' ? `holding ${t.place} in line` : `holding ${t.place}`;
  if (r < 260 && men(foes, u.cx, u.cz, 280) > men(friends(w, u), u.cx, u.cz, 200) * 2.5) report(w, u, 'press', `is hard pressed at ${t.place}`, 150);
}

function support(w: World, u: Unit, t: Task, foes: Unit[]) {
  const f = t.unit!;
  if (f.removed || f.alive === 0) { report(w, u, 'alone', `has nobody left to support: it holds where it is`); Object.assign(t, { kind: 'hold', x: u.cx, z: u.cz, r: HOLD_R, unit: undefined, place: placeName(w, u.cx, u.cz) }); return; }
  if (!f.isRouting) { t.x = f.cx; t.z = f.cz; } // (if it runs, the ground it stood on)
  const about = foes.filter(e => dist(e, t.x, t.z) < 340).sort((a, b) => dist(a, t.x, t.z) - dist(b, t.x, t.z)), e = about[0];
  if (u.art) { const e2 = e ?? null; gunsFor(w, u, t, foes, e2 ? e2.cx : t.x, e2 ? e2.cz : t.z); return; }
  if (e && dist(e, t.x, t.z) < (f.inMelee ? 70 : u.def.category === 'cavalry' ? 190 : 0) && dist(u, e.cx, e.cz) < 220 && (f.inMelee ? men(foes, e.cx, e.cz, 80) < 3 * men(friends(w, u), t.x, t.z, 160) : willCharge(w, u, e, 99)) && u.state === 'steady') {
    u.occupy = false; u.orderAttack(e, true, true); t.note = `going in beside ${f.short}`; report(w, u, 'in', `goes in to help ${f.short}`, 60); return;
  }
  const yaw = e ? yawTo(e.cx - t.x, e.cz - t.z) : f.facing, inTrouble = f.isRouting || f.state === 'wavering', side = t.idx % 2 ? -1 : 1, row = 1 + Math.floor(t.idx / 2) * 0.8;
  const out = f.isRouting ? 0 : (f.radius + u.radius + 10) * side * row, back = inTrouble ? 0 : u.def.category === 'cavalry' ? 70 : 28;
  const x = t.x + Math.cos(yaw) * out - Math.sin(yaw) * back, z = t.z - Math.sin(yaw) * out - Math.cos(yaw) * back, off = Math.hypot(u.ax - x, u.az - z);
  t.note = inTrouble ? `coming up to steady ${f.short}` : `keeping by ${f.short}`;
  if (off > (u.order.type === 'move' ? 12 : 45) && !(e && dist(u, e.cx, e.cz) < 90)) go(w, u, x, z, yaw, off > 160 || inTrouble);
  else { stand(u, e && dist(u, e.cx, e.cz) < 700 ? yawTo(e.cx - u.cx, e.cz - u.cz) : yaw); if (u.fireTarget) t.note = `firing in support of ${f.short}`; }
}

function harass(w: World, u: Unit, t: Task, foes: Unit[]) {
  if (t.unit && (t.unit.removed || t.unit.isRouting || t.unit.alive < 8)) { report(w, u, 'done', `has seen off ${t.unit.short}`, 20); t.x = t.unit.cx; t.z = t.unit.cz; t.unit = undefined; t.spot = undefined; }
  const all = byRange(u, foes), e = t.unit && t.unit.spotted[u.side] ? t.unit : foes.filter(o => dist(o, t.x, t.z) < 380).sort((a, b) => dist(a, t.x, t.z) - dist(b, t.x, t.z))[0];
  const D = u.art ? u.art.effectiveRangeM * 0.85 : u.firearm ? u.firearm.effectiveRangeM * 0.95 : 280;
  if (e) { t.x = e.cx; t.z = e.cz; }
  // anyone coming on: away from him before he gets in
  const danger = u.art ? undefined : all.find(o => { const r = dist(u, o.cx, o.cz), horse = o.def.category === 'cavalry'; return !o.art && (r < (horse ? 170 : 90) || (r < (horse ? 330 : 230) && (o.charging || (o.order.type === 'attack' && o.order.charge && o.speedNow > 0.5)))); });
  if (danger) {
    if (t.until && w.time < t.until && u.order.type === 'move') return;
    const away = yawTo(u.cx - danger.cx, u.cz - danger.cz), rear = w.rear(u.side), dx = Math.sin(away) + rear.x * 0.4, dz = Math.cos(away) + rear.z * 0.4, L = Math.hypot(dx, dz) || 1;
    const p = w.pf.nearestMain(u.cx + dx / L * 150, u.cz + dz / L * 150, u.def.mobility);
    if (dist(danger, p.x, p.z) > dist(u, danger.cx, danger.cz) + 25) { t.until = w.time + 14; t.spot = undefined; u.occupy = false; u.orderMove(p.x, p.z, away + Math.PI, true); t.note = 'giving ground before a rush'; }
    return;
  }
  if (u.art) { gunsFor(w, u, t, foes, t.x, t.z); return; }
  // loose order suits the work, if there is no horse about
  if (!t.toldT.form && u.def.category === 'infantry' && w.time > 1) {
    t.toldT.form = w.time; const f = (['skirmish', 'extended'] as const).find(k => u.def.formations.includes(k));
    if (f && u.formation !== f && !foes.some(o => o.def.category === 'cavalry' && dist(u, o.cx, o.cz) < 400)) { u.setFormation(f); return; }
  }
  const r = dist(u, t.x, t.z);
  if (e && !u.firearm && willCharge(w, u, e, 99) && e.state !== 'steady' && r < 300) { u.orderAttack(e, true, true); t.note = `going in at ${e.short}`; return; }
  if (r < D * 1.08 && (!e || w.canSee(u, e)) && !(u.order.type === 'move' && t.spot && Math.hypot(u.ax - t.spot.x, u.az - t.spot.z) > 12)) { stand(u, yawTo(t.x - u.cx, t.z - u.cz)); t.note = e ? (u.fireTarget ? 'keeping the enemy under fire' : 'watching the enemy') : 'watching for the enemy'; return; }
  if (u.order.type === 'move' && t.spot && Math.hypot(t.spot.x - t.x, t.spot.z - t.z) < D * 1.1) { t.note = 'getting into range'; return; }
  const a = yawTo(u.cx - t.x, u.cz - t.z), p = fireSpot(w, u, t.x + Math.sin(a) * D * 0.9, t.z + Math.cos(a) * D * 0.9, 70, e ? [e] : foes);
  if (p) { t.spot = p; go(w, u, p.x, p.z, yawTo(t.x - p.x, t.z - p.z), false, 6); t.note = 'getting into range'; }
}

/** guns: where they can see the ground about (x, z) within range, moved only when they cannot */
function gunsFor(w: World, u: Unit, t: Task, foes: Unit[], x: number, z: number) {
  const T = w.terrain, reach = u.art!.effectiveRangeM, r = dist(u, x, z);
  t.note = `firing in support of ${t.unit && t.unit.side === u.side ? t.unit.short : 'the attack'}`; if (t.kind === 'harass') t.note = 'shelling the enemy'; if (!u.fireTarget) t.note = 'waiting for a target';
  if (u.order.type === 'move' || u.busy()) { t.note = 'changing position'; return; }
  const sees = r < reach && (!!u.fireTarget || T.los(u.cx, u.cy + 1.8, u.cz, x, T.heightAt(x, z) + 1.6, z) > 0.15);
  if (sees) { t.until = w.time + 45; if (u.deployState === 'limbered') u.startDeploy(); return; }
  if (t.until && w.time < t.until) { if (u.deployState === 'limbered') u.startDeploy(); return; }
  const a = yawTo(u.cx - x, u.cz - z), k = clamp(r, 220, reach * 0.75), mark = { cx: x, cz: z, cy: T.heightAt(x, z), spotted: { british: true, french: true } } as unknown as Unit;
  const p = fireSpot(w, u, x + Math.sin(a) * k, z + Math.cos(a) * k, 110, foes.length ? [mark, ...foes.slice(0, 1)] : [mark]);
  if (!p) return;
  t.until = w.time + 90; t.spot = p;
  if (Math.hypot(p.x - u.ax, p.z - u.az) > 30) { u.orderMove(p.x, p.z, yawTo(x - p.x, z - p.z), false); t.note = 'changing position'; }
}
