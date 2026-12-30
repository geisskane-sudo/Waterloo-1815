// What the player's companies do for themselves while his orders are on their way ("Orders by messenger",
// sim/command.ts; owner, 2026-12-25: units can react in a realistic way to whatever happens around them).
// Every reaction is one a company officer would make on his own authority; what he was ordered to do is taken up
// again afterwards. A unit told to hold its ground only faces and forms square. Runs every half second.
import type { World } from './world';
import type { Unit, Order } from './unit';
import { angleDiff, yawTo } from '../core/math';
import { avgCover } from './combat';
import { temperOf } from './temper';
import { occupyValue } from './occupy';

const say = (w: World, u: Unit, text: string) => { if (w.time - (u.ai.saidT ?? -99) > 20) { u.ai.saidT = w.time; w.message(`${u.short} ${text}`, u.side); } };
const suspend = (u: Unit) => { if (u.order.type !== 'idle' && !u.ai.susp) u.ai.susp = { order: { ...u.order }, queue: [...u.queue], form: undefined }; };

export function updateInitiative(w: World, u: Unit) {
  if ((!w.realism.couriers && !u.task) || u.side !== w.playerSide || w.autoCommand || w.phase !== 'battle') return;
  if (u.isRouting || u.inMelee || u.def.category === 'hq' || u.def.baggage || u.pendingFormation) return;
  if (u.ai.retireT && w.time < u.ai.retireT && u.order.type === 'move') return;
  const temper = temperOf(u), foot = u.def.category === 'infantry';
  const d = (o: Unit) => Math.hypot(o.cx - u.cx, o.cz - u.cz);
  let horse: Unit | null = null, rush: Unit | null = null, close: Unit | null = null, hd = 280, rd = 230, cd = Infinity;
  for (const e of w.units) {
    if (e.side === u.side || e.removed || e.alive < 8 || e.isRouting || !e.spotted[u.side]) continue;
    const r = d(e);
    if (e.def.category === 'cavalry' && r < hd && (e.charging || (e.order.type === 'attack' && e.order.target === u) || r < 130) && w.losFraction(u, e) > 0.1) { hd = r; horse = e; }
    else if (foot && e.def.category === 'infantry' && r < rd && (e.charging || e.order.charge) && (e.order.target === u || r < 120) && e.order.type === 'attack' && w.losFraction(u, e) > 0.1) { rd = r; rush = e; }
    if (!e.art && e.def.category !== 'hq' && r < cd) { cd = r; close = e; }
  }

  // horse coming on: square, if there is no cover
  if (foot && horse && u.formation !== 'square' && !u.occupying && !u.charging && u.def.drill > 0.5 && u.def.formations.includes('square') && avgCover(w, u) < 0.3) {
    suspend(u); u.ai.susp ??= { order: null, queue: [], form: undefined };
    u.ai.susp.form = u.formation; u.ai.dangerT = w.time;
    if (u.order.type !== 'idle') u.orderHalt();
    u.setFormation('square'); say(w, u, 'forms square'); return;
  }
  // a rush on a company on the move: halt, face it and fire
  if (foot && rush && u.task?.kind !== 'harass' && !u.occupying && u.def.drill > 0.45 && u.order.type !== 'idle' && !u.order.charge && u.order.target !== rush && u.speedNow > 0.4) {
    suspend(u); u.ai.dangerT = w.time; u.orderHalt();
    u.order.facing = yawTo(rush.cx - u.cx, rush.cz - u.cz); say(w, u, 'halts to meet a rush'); return;
  }
  if (horse || rush) {
    u.ai.dangerT = w.time;
    const t = horse ?? rush!;
    if (u.order.type === 'idle' && u.formation !== 'square' && !u.occupying && !u.art) { const y = yawTo(t.cx - u.cx, t.cz - u.cz); if (Math.abs(angleDiff(u.facing, y)) > 0.35) u.order.facing = y; }
    return;
  }
  // the danger over: back to the formation and the orders they had
  const s = u.ai.susp as { order: Order | null; queue: Order[]; form?: Unit['formation'] } | undefined;
  if (s && w.time - (u.ai.dangerT ?? 0) > 8) {
    if (s.form) { const f = s.form; s.form = undefined; u.setFormation(f); return; }
    u.ai.susp = undefined;
    const o = s.order;
    if (o && u.order.type === 'idle' && !(o.target && (o.target.removed || o.target.isRouting))) {
      if (o.type === 'attack' && o.target) { u.orderAttack(o.target, o.run, o.charge); u.order.lateral = o.lateral; u.order.longRange = o.longRange; }
      else if (o.type === 'move') u.orderMove(o.x, o.z, o.facing, o.run);
      u.queue = s.queue;
      say(w, u, 'goes on with its orders');
    }
    return;
  }
  if (s || u.order.type !== 'idle' || u.holdGround || u.opTag === 'garrison' || u.queue.length || w.time - (u.ai.ownT ?? -99) < 45 || w.time - (u.ai.orderedT ?? -99) < 15) return;

  if (u.task && !u.art) return; // (the rest is his purpose's business: purpose.ts)
  // guns about to be overrun with nobody by them
  if (u.art && close && cd < 170 && u.deployState === 'deployed' && temper !== 'dashing' && close.speedNow > 0.4
    && !w.units.some(o => o !== u && o.side === u.side && !o.removed && !o.isRouting && !o.art && o.def.category !== 'hq' && d(o) < 140)) {
    const r = w.rear(u.side), p = w.pf.nearestPassable(u.cx + r.x * 220, u.cz + r.z * 220, u.def.mobility);
    u.ai.ownT = w.time; u.orderMove(p.x, p.z, u.facing, true); say(w, u, 'limbers up to save the guns'); return;
  }
  // shot at from where they cannot answer: into the nearest wall, or back out of it (the cautious sooner)
  if (foot && !u.occupy && !u.fireTarget && w.time - u.lastHitT < 6 && u.recentLoss > (temper === 'cautious' ? 1.5 : temper === 'steady' ? 3 : 5) && avgCover(w, u) < 0.25) {
    u.ai.ownT = w.time;
    if (occupyValue(w, u.ax, u.az, u.alive, u.facing) > 0.4) { u.occupy = true; say(w, u, 'takes cover'); return; }
    const t = w.terrain; let best: { x: number; z: number } | null = null, bs = 0.15;
    for (let k = 0; k < 24; k++) {
      const a = k * 2.4, r = 90 * Math.sqrt((k + 1) / 24), x = u.cx + Math.cos(a) * r, z = u.cz + Math.sin(a) * r;
      if (!t.inBounds(x, z, 15) || !w.pf.isPassable(x, z, u.def.mobility)) continue;
      const y = t.heightAt(x, z) + 1.4;
      let seen = 0; for (const e of w.units) if (e.side !== u.side && !e.removed && !e.isRouting && e.spotted[u.side] && (e.art || e.firearm) && d(e) < 1500 && t.los(e.cx, e.cy + 1.8, e.cz, x, y, z) > 0.2) seen++;
      const v = t.coverAt(x, z) + (seen ? 0 : 0.6) - r / 400;
      if (v > bs) { bs = v; best = { x, z }; }
    }
    if (best) { u.orderMove(best.x, best.z, u.facing, true); say(w, u, 'moves into cover'); }
    return;
  }
  // a dashing officer follows up an enemy who is giving way close by (after a charge: aftercharge.ts)
  if (!u.ai.after && temper === 'dashing' && !u.art && !u.occupy && u.state === 'steady' && u.fatigue < 55) {
    const reach = u.def.category === 'cavalry' ? 320 : 120;
    for (const e of w.units) {
      if (e.side === u.side || e.removed || e.alive < 5 || e.art || !e.spotted[u.side] || d(e) > reach || (e.state !== 'wavering' && !(e.isRouting && u.def.category === 'cavalry'))) continue;
      let n = 0; for (const o of w.units) if (o !== e && o.side === e.side && !o.removed && !o.isRouting && Math.hypot(o.cx - e.cx, o.cz - e.cz) < 150) n += o.alive;
      if (n > u.alive * 0.5 || w.losFraction(u, e) < 0.2) continue;
      u.ai.ownT = w.time; u.orderAttack(e, true, true);
      say(w, u, `goes in after ${e.short} on ${u.commander!.rank} ${u.commander!.name}'s own word`); return;
    }
  }
}
