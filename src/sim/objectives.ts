// Objective control and victory/defeat conditions (objectives + force morale, not annihilation).
// Side-agnostic: the scenario names the attacker; the defender wins by breaking the attack.
// There is no time limit (owner, 2026-12-23).
import type { World } from './world';
import type { ObjectiveDef } from '../scenario/types';
import { otherSide, SIDE_NAMES } from '../scenario/types';
import type { Side } from '../data/units';

/** men of one formed unit needed inside an objective to take it */
export const MIN_HOLD = 15;
/** an army must stay below its collapse level this long before it breaks (s) */
export const COLLAPSE_S = 60;
/** enemies this far outside an objective's edge still contest it */
const CONTEST_MARGIN = 30;

export interface ObjectiveState extends ObjectiveDef {
  progress: number;   // -1 (afghan) .. +1 (british)
  contested: boolean;
  presence: { british: number; french: number };
  near: { british: boolean; french: boolean };
  lastOwner?: Side;
}

export class Objectives {
  list: ObjectiveState[];
  holdTimer = 0;
  /** how long each side has been below its collapse level (s) */
  collapseT: Record<Side, number> = { british: 0, french: 0 };
  startStrength = { british: 0, french: 0 };
  constructor(private w: World, defs: ObjectiveDef[]) {
    this.list = defs.map(d => ({ ...d, progress: d.owner === 'british' ? 1 : -1, contested: false, presence: { british: 0, french: 0 }, near: { british: false, french: false } }));
    this.recountStart();
  }
  // (baggage trains are not part of the fighting strength: their fate is the scenario's aim, sim/operations.ts)
  recountStart() { this.startStrength = { british: 0, french: 0 }; for (const u of this.w.units) if (!u.ai.pending && !u.def.baggage) this.startStrength[u.side] += u.startMen; }

  owner(o: ObjectiveState): Side | null { return o.progress >= 1 ? 'british' : o.progress <= -1 ? 'french' : null; }

  private toCome(side: Side) { return this.w.units.some(u => u.side === side && u.ai.pending); }
  strength(side: Side) {
    let alive = 0, effective = 0;
    for (const u of this.w.units) if (u.side === side && !u.def.baggage) {
      if (!u.removed) alive += u.alive;
      if (!u.removed && !u.isRouting) effective += u.alive;
    }
    return { alive, effective, start: Math.max(1, this.startStrength[side]) };
  }

  update(dt: number) {
    const w = this.w;
    for (const o of this.list) {
      o.presence.british = 0; o.presence.french = 0; o.near = { british: false, french: false };
      // Only a formed body can take or hold ground: at least MIN_HOLD men of a unit that is not routing
      // must be inside. Enemies close outside the circle still contest it (they command it with fire).
      for (const u of w.units) {
        if (u.removed || u.isRouting || u.alive === 0 || u.def.category === 'hq') continue;
        let inside = 0, near = 0;
        for (const s of u.soldiers) {
          if (!s.alive || s.kind === 'gun') continue;
          const d = Math.hypot(s.x - o.x, s.z - o.z);
          if (d < o.radius) inside++;
          else if (d < o.radius + CONTEST_MARGIN) near++;
        }
        if (inside >= MIN_HOLD || (inside >= 8 && inside === u.alive)) o.presence[u.side] += inside;
        else if (inside + near >= MIN_HOLD) o.presence[u.side] += 1; // contests, cannot capture alone
        if (inside + near >= MIN_HOLD) o.near[u.side] = true;
      }
      let b = o.presence.british, a = o.presence.french;
      // a body inside the circle cannot gain ground while a formed enemy body is pressing at its edge
      if (o.near.french && a === 0) a = 1;
      if (o.near.british && b === 0) b = 1;
      o.contested = b > 0 && a > 0;
      if (b > 0 && a === 0) o.progress = Math.min(1, o.progress + dt / 40 * Math.min(2, 0.5 + b / 40));
      else if (a > 0 && b === 0) o.progress = Math.max(-1, o.progress - dt / 40 * Math.min(2, 0.5 + a / 40));
      else if (b > a * 3 && b > 0) o.progress = Math.min(1, o.progress + dt / 80);
      else if (a > b * 3 && a > 0) o.progress = Math.max(-1, o.progress - dt / 80);
      const ow = this.owner(o);
      if (ow && o.lastOwner !== ow) {
        if (o.lastOwner !== undefined) { w.message(`${o.name} ${ow === w.playerSide ? 'captured!' : 'lost to the enemy!'}`, ow); w.note(ow, 'objective', `${o.name} taken by the ${SIDE_NAMES[ow]}`); }
        o.lastOwner = ow;
      }
    }
    if (w.result || w.phase !== 'battle') return;
    if (w.op) { w.op.update(); if (w.result || w.op.decide(this)) return; }
    const v = w.scenario.victory;
    const att = v.attacker, def = otherSide(att);
    const as = this.strength(att), ds = this.strength(def);
    const txt = w.scenario.endText ?? {};
    const allHeld = this.list.length > 0 && this.list.every(o => this.owner(o) === att);
    this.holdTimer = allHeld ? this.holdTimer + dt : 0;
    if (allHeld && this.holdTimer >= v.holdToWinS) return this.end(att, txt.attackerHolds ?? `Every objective is in ${SIDE_NAMES[att]} hands.`);
    if (v.holdUntilS && w.time >= v.holdUntilS) return this.end(def, txt.heldOut ?? `The ${SIDE_NAMES[def]} force has held out.`);
    if (v.holdUntilS) for (const m of [20, 10, 5, 1]) { const at = v.holdUntilS - m * 60; if (w.time >= at && w.time - dt < at) w.message(def === w.playerSide ? `Hold for ${m} more minute${m > 1 ? 's' : ''}` : `${m} minute${m > 1 ? 's' : ''} left to take the farm`, w.playerSide); }
    this.trackCollapse(dt);
    if (this.collapseT[def] >= COLLAPSE_S) return this.end(att, txt.defenderBroken ?? `The ${SIDE_NAMES[def]} force has broken.`);
    if (ds.alive < ds.start * (1 - v.lossLimit[def])) return this.end(att, `${SIDE_NAMES[def]} losses are too heavy: the position is abandoned.`);
    if (as.alive < as.start * (1 - v.lossLimit[att]) && !this.toCome(att)) return this.end(def, txt.attackerBroken ?? `${SIDE_NAMES[att]} casualties are too heavy to continue: the attack is called off.`);
    if (this.collapseT[att] >= COLLAPSE_S) return this.end(def, `The ${SIDE_NAMES[att]} force has broken. The attack has failed.`);
  }

  /**
   * an army breaks only when too few of its men are still standing their ground for a sustained spell:
   * routed units that rally count again, so one failed charge no longer ends the day
   */
  trackCollapse(dt = 1 / 30) {
    const w = this.w, v = w.scenario.victory;
    for (const side of ['british', 'french'] as Side[]) {
      const st = this.strength(side);
      // (an army with fresh troops still to come is not beaten yet)
      const low = st.effective < st.start * (1 - v.breakFraction[side]) && !this.toCome(side);
      if (low && this.collapseT[side] === 0) w.message(`The ${SIDE_NAMES[side]} army is close to breaking!`, side === w.playerSide ? otherSide(side) : side);
      if (!low && this.collapseT[side] > 0) w.message(`The ${SIDE_NAMES[side]} army steadies.`, side);
      this.collapseT[side] = low ? this.collapseT[side] + dt : 0;
    }
  }

  private end(winner: Side, reason: string) {
    this.w.result = { winner, reason };
    this.w.message(reason, winner);
  }
}
