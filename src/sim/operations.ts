// Scenario aims (owner, 2026-12-08): convoy escort, relief of a besieged post, rearguard. The scenarios themselves
// are laid out in scenario/operations.ts; this keeps the score and decides the end.
//  - Convoy: baggage trains march to the exit and leave the field there. The British win when half the baggage
//    (drivers and animals) is through; the Afghans when more is cut off (plundered), or the escort breaks.
//  - Rearguard: the same for the baggage; once it is clear (through or gone) the troops must break contact: British
//    units that reach the exit leave the field, and half the men on their feet when the baggage cleared must get away.
//    Rearguard rework (owner, 2026-12-09: too easy, no peril): the column starts at the far end of the map with
//    outposts scattered round it, gathers at a staging point in the middle (a mark only: the player may go at any
//    time and abandon an outpost) and withdraws to the exit while bands come in on its flanks, ahead and behind
//    (sim/tribes.ts). Convoys of wounded march with the baggage; two in three must get away.
//  - Relief: the post is an ordinary objective the Afghans must take (objectives.ts); the British also win at once
//    when a formed body of the relief column (15+ men, not routing) gets into it.
//  - Guns (owner, 2026-12-25): two gun sections have lost their teams and stand between the armies. Fifteen formed men beside
//    one, with no enemy at it, for 25 s and fresh teams come up; it must then get to the exit. Afghans who hold the spot
//    drag it away. The British win if at least one is got off and none is left to fight for.
//  - Wounded: a convoy of dhoolies alone; two in three must get through.
//  - Raid: tribesmen fall on the picquets by night. The camp sleeps until the first shots, or until they are seen close by,
//    and takes a minute or so to turn out. They win by overrunning all but one of the picquets.
import type { World } from './world';
import type { Unit } from './unit';
import type { Objectives } from './objectives';
import { COLLAPSE_S } from './objectives';
import { SIDE_NAMES } from '../scenario/types';

export class Operation {
  /** baggage men (drivers, each with an animal) at the start, through the exit, and fighting men got away */
  start = 0; through = 0; fightThrough = 0;
  /** wounded (rearguard) at the start and through the exit */
  wStart = 0; wThrough = 0;
  /** outposts that have come in to the staging point */
  private cameIn = new Set<Unit>();
  private allIn = false;
  /** when the baggage was clear (rearguard), and the fighting men then on their feet */
  clearedT = -1; fightAtClear = 0;
  /** fighting men at the start */
  fightStart = 0;
  /** the AI's line has begun to fall back (`stand`) */
  private fallen = false;
  private begun = false;
  private resumeT = new Map<Unit, number>();
  /** when an enemy close by first stopped each baggage train */
  private haltT = new Map<Unit, number>();
  /** guns got away and lost, and how long help has been at each */
  gunsOut = 0; gunsLost = 0;
  private help = new Map<Unit, number>();
  /** raid: when the alarm was given (-1: not yet) */
  alarmT = -1;
  constructor(private w: World) {
    // the garrison starts at its walls
    for (const u of w.units) {
      if (u.opTag === 'garrison') u.occupy = true;
      if (u.opTag === 'guns') { u.ai.stranded = true; u.fireMode = 'hold'; u.status = 'No teams: waiting to be brought off'; }
      if (this.def.kind === 'raid' && u.side === 'french') u.fireMode = 'hold'; // not a shot till they are in among them
      if (u.opTag === 'asleep') { u.ai.asleep = true; u.status = 'Asleep in camp'; }
    }
  }
  /** the gun sections still to be fought for */
  guns() { return this.w.units.filter(u => u.opTag === 'guns' && !u.removed); }
  /** the British are led by the army AI: theirs is not the player's side, or he has left the command to it */
  private get led() { return this.w.playerSide !== 'british' || this.w.autoCommand; }
  picquetsLost() { return this.w.objectives.list.filter(o => this.w.objectives.owner(o) === 'french').length; }
  get def() { return this.w.scenario.op!; }
  get need() { return this.def.need ?? 0.5; }
  /** fighting men who must get away once the baggage is clear */
  get fightGoal() { return this.def.fightNeed ? this.fightStart * this.def.fightNeed : this.fightAtClear * 0.5; }
  get wNeed() { return this.def.woundedNeed ?? 2 / 3; }

  /** the animal trains (not the wounded) */
  private baggage() { return this.w.units.filter(u => u.def.baggage && !u.def.wounded); }
  private woundedUnits() { return this.w.units.filter(u => u.def.wounded); }
  /** everything the column must get away: animals and wounded */
  private convoy() { return this.w.units.filter(u => u.def.baggage); }
  /** baggage men still on the field */
  onField() { return this.baggage().reduce((a, u) => a + (u.removed ? 0 : u.alive), 0); }
  /** baggage men killed, scattered or plundered */
  lost() { return Math.max(0, this.start - this.through - this.onField()); }
  wOnField() { return this.woundedUnits().reduce((a, u) => a + (u.removed ? 0 : u.alive), 0); }
  /** wounded killed on the road */
  wLost() { return Math.max(0, this.wStart - this.wThrough - this.wOnField()); }

  private march(u: Unit) {
    const ex = this.def.exit; if (!ex) return;
    if (u.formation !== 'column' && !u.pendingFormation) u.setFormation('column');
    u.orderMove(ex.x, ex.z, null, false);
  }
  /** share of the fighting men lost so far */
  private lineLoss() {
    const on = this.w.units.reduce((a, u) => a + (u.side === 'british' && !u.removed && !u.def.baggage ? u.alive : 0), 0);
    return 1 - on / Math.max(1, this.fightStart);
  }
  private leave(u: Unit) {
    const w = this.w;
    u.removed = true;
    if (!u.def.baggage) w.objectives.startStrength[u.side] = Math.max(1, w.objectives.startStrength[u.side] - u.alive);
  }

  update() {
    const w = this.w, def = this.def;
    if (w.phase !== 'battle') return;
    if (!this.begun) {
      this.begun = true;
      this.start = this.baggage().reduce((a, u) => a + u.alive, 0);
      this.wStart = this.woundedUnits().reduce((a, u) => a + u.alive, 0);
      this.fightStart = w.units.reduce((a, u) => a + (u.side === 'british' && !u.removed && !u.def.baggage ? u.alive : 0), 0);
    }
    if (def.kind === 'guns') { this.runGuns(); return; }
    if (def.kind === 'raid') { this.runRaid(); return; }
    if (!this.fallen && (!def.stand || w.time > def.stand || this.lineLoss() > 1 / 6)) {
      this.fallen = true;
      // the AI's baggage takes the road at once; the player's waits for his orders (owner)
      if (w.playerSide !== 'british') {
        if (def.stand) w.message('The British line is falling back!', 'british');
        for (const u of this.convoy()) this.march(u);
        // the AI's outposts come in to the staging point, then cover the column
        const st = def.staging;
        if (st) for (const u of w.units) if (u.side === 'british' && u.opTag === 'outpost') { u.aiRole = 'relief'; u.ai.goal = { x: st.x, z: st.z }; u.occupy = false; }
      }
    }
    // outposts coming in to the staging point
    const st = def.staging;
    if (st && !this.allIn) {
      const outs = w.units.filter(u => u.side === 'british' && u.opTag === 'outpost' && !u.removed && u.alive > 0);
      for (const u of outs) {
        if (this.cameIn.has(u) || u.isRouting || Math.hypot(u.cx - st.x, u.cz - st.z) > st.r + 20) continue;
        this.cameIn.add(u);
        if (w.playerSide === 'british') w.message(`${u.short} has come in to ${st.name}`, 'british');
        w.note('british', 'arrived', `${u.short} came in to ${st.name}`, u.short);
        if (w.playerSide !== 'british' && this.clearedT < 0) { u.aiRole = 'escort'; u.ai.goal = undefined; }
      }
      if (outs.length && outs.every(u => this.cameIn.has(u))) {
        this.allIn = true;
        if (w.playerSide === 'british') w.message(def.stand ? `The whole line is in at ${st.name}` : `All the outposts are in at ${st.name}`, 'british');
      }
    }
    const ex = def.exit;
    if (ex) {
      for (const u of w.units) {
        if (u.removed || u.alive === 0 || u.side !== 'british' || u.isRouting) continue;
        if (Math.hypot(u.cx - ex.x, u.cz - ex.z) > ex.r) continue;
        if (u.def.wounded) {
          this.wThrough += u.alive; this.leave(u);
          w.message(`${u.short} is through: ${this.wThrough} of ${this.wStart} wounded safe`, 'british');
          w.note('british', 'left', `${u.short} got through to ${ex.name}`, u.short);
        } else if (u.def.baggage) {
          this.through += u.alive; this.leave(u);
          w.message(`${u.short} is through: ${this.through} of ${this.start} animals safe`, 'british');
          w.note('british', 'left', `${u.short} got through to ${ex.name}`, u.short);
        } else if (def.kind === 'rearguard' && this.clearedT >= 0) {
          this.fightThrough += u.alive; this.leave(u);
          w.message(`${u.short} has broken contact and got away`, 'british');
          w.note('british', 'left', `${u.short} got away`, u.short);
        }
      }
      // the drivers know the road: AI baggage takes it up again whenever it stands idle; the player's own obeys
      // his orders entirely
      if (this.led && this.fallen) for (const u of this.convoy()) {
        if (u.removed || u.isRouting || u.alive === 0) continue;
        // a convoy halts while the escort clears an enemy close by (unless it is nearly out); a rearguard's
        // column, harried all the way, cannot afford to stop
        const near = Math.hypot(u.cx - ex.x, u.cz - ex.z) < ex.r + 150;
        const threat = !near && def.kind !== 'rearguard' && w.units.some(f => f.side === 'french' && !f.removed && !f.isRouting && f.alive > 0 && f.spotted.british && Math.hypot(f.cx - u.cx, f.cz - u.cz) < 300);
        // but it does not wait for ever on an enemy who only watches: after three minutes it pushes on for three
        // (there is no clock to end the stand-off)
        if (!threat) this.haltT.delete(u);
        else if (!this.haltT.has(u)) this.haltT.set(u, w.time);
        if (threat && (w.time - this.haltT.get(u)!) % 360 < 180) { if (u.order.type === 'move') u.orderHalt(); this.resumeT.set(u, w.time); continue; }
        if (u.order.type !== 'idle') { this.resumeT.delete(u); continue; }
        const t0 = this.resumeT.get(u) ?? w.time; this.resumeT.set(u, t0);
        if (w.time - t0 > 8) { this.march(u); this.resumeT.delete(u); }
      }
    }
    if (def.kind === 'rearguard' && this.clearedT < 0 && this.start > 0 && this.onField() === 0 && this.wOnField() === 0) {
      this.clearedT = w.time;
      this.fightAtClear = w.units.reduce((a, u) => a + (u.side === 'british' && !u.removed && !u.isRouting && !u.def.baggage ? u.alive : 0), 0);
      w.note('british', 'objective', 'The baggage got clear, and the rearguard began to break off');
      w.message(`The baggage is clear. Break contact and bring the rearguard off to ${ex?.name ?? 'the exit'}!`, 'british');
      if (w.playerSide !== 'british' && ex) for (const u of w.units) {
        if (u.side !== 'british' || u.removed || u.def.baggage) continue;
        u.aiRole = 'relief'; u.ai.goal = { x: ex.x, z: ex.z };
      }
    }
  }

  private runGuns() {
    const w = this.w, ex = this.def.exit!, obs = w.objectives;
    for (const g of this.guns()) {
      const ob = obs.list.find(o => o.id === g.objective);
      if (g.ai.stranded) {
        g.order.type = 'idle'; g.queue.length = 0; g.confidence = Math.max(g.confidence, 70); g.shock = 0; g.state = 'steady'; g.suppression = 0; g.fireTarget = null;
        g.status = 'No teams: waiting to be brought off';
        if (!ob) continue;
        if (obs.owner(ob) === 'french') {
          g.removed = true; this.gunsLost++; obs.list.splice(obs.list.indexOf(ob), 1);
          w.message(`${g.short} have been dragged away by the French!`, 'french'); w.note('french', 'objective', `${g.short} were taken`, g.short); continue;
        }
        const n = ob.presence.british >= 15 && !ob.near.french ? (this.help.get(g) ?? 0) + 1 / 30 : Math.max(0, (this.help.get(g) ?? 0) - 1 / 60);
        this.help.set(g, n);
        if (n > 0.5) g.status = `Teams coming up: ${Math.max(0, Math.ceil(25 - n))} s`;
        if (n < 25) continue;
        // fresh teams and drivers: the guns limber up, and obey orders again
        g.ai.stranded = false; g.fireMode = g.def.defaultFireMode; let k = 0;
        for (const s of g.soldiers) if (!s.alive && s.kind !== 'gun' && k < 14) { s.alive = true; s.x = s.px = g.cx; s.z = s.pz = g.cz; k++; }
        g.recomputeSlots(); g.updateDerived(); g.startLimber(); g.aiRole = 'player';
        obs.list.splice(obs.list.indexOf(ob), 1);
        w.message(`Teams have come up for ${g.short}: get them away to ${ex.name}!`, 'british'); w.note('british', 'objective', `Teams reached ${g.short}`, g.short);
      }
      if (this.led && g.deployState === 'limbered' && g.order.type === 'idle' && !g.isRouting) g.orderMove(ex.x, ex.z, null, true);
      if (!g.isRouting && g.alive > 0 && Math.hypot(g.cx - ex.x, g.cz - ex.z) < ex.r) {
        this.gunsOut++; this.leave(g);
        w.message(`${g.short} are safe`, 'british'); w.note('british', 'left', `${g.short} were got away`, g.short);
      }
    }
    // a freed section cut down or run off the field on its way
    this.gunsLost = w.units.filter(u => u.opTag === 'guns' && u.removed).length - this.gunsOut;
  }
  private runRaid() {
    const w = this.w, asleep = w.units.filter(u => u.ai.asleep);
    // the AI's raiders walk till the alarm is given
    if (this.alarmT < 0 && w.playerSide === 'british') for (const u of w.units) if (u.side === 'french' && u.order.type === 'move') u.order.run = false;
    if (!asleep.length) return;
    if (this.alarmT < 0) {
      const shots = w.units.some(u => (u.firedT <= w.time && w.time - u.firedT < 1 && w.time > 1) || u.inMelee);
      const seen = w.units.some(u => u.side === 'french' && !u.removed && u.alive > 0 && u.spotted.british && w.units.some(b => b.side === 'british' && !b.ai.asleep && b.alive > 0 && Math.hypot(b.cx - u.cx, b.cz - u.cz) < 130));
      if (shots || seen) { this.alarmT = w.time; w.message(w.playerSide === 'british' ? 'The alarm! The camp is turning out.' : 'The alarm is given: the camp below is turning out.', 'neutral'); }
    }
    asleep.forEach((u, k) => {
      if (this.alarmT >= 0 && w.time > this.alarmT + 45 + (u.id % 5) * 9) {
        u.ai.asleep = false; if (u.side === w.playerSide) w.message(`${u.short} is under arms`, u.side);
        // the AI's companies go up to the picquet that is hardest pressed
        const o = w.objectives.list.slice().sort((a, b) => a.progress - b.progress || Math.hypot(a.x - u.cx, a.z - u.cz) - Math.hypot(b.x - u.cx, b.z - u.cz))[k % 2 ? Math.min(1, w.objectives.list.length - 1) : 0];
        if (o && this.led && u.def.category === 'infantry') { u.objective = o.id; u.ai.home = { x: o.x, z: o.z, facing: w.frontYaw('british') }; }
        return;
      }
      if (u.order.type !== 'idle') u.orderHalt();
      u.queue.length = 0; u.fireTarget = null; u.status = this.alarmT < 0 ? 'Asleep in camp' : 'Turning out…';
    });
  }

  /** decide the end; true when these rules have decided (or will decide) it, false to fall back on objectives.ts */
  decide(o: Objectives): boolean {
    const w = this.w, def = this.def, v = w.scenario.victory;
    if (def.kind === 'relief') {
      const post = def.post!;
      for (const u of w.units) {
        if (u.removed || u.isRouting || u.side !== 'british' || u.opTag !== 'relief' || u.alive < 15) continue;
        let inside = 0;
        for (const s of u.soldiers) if (s.alive && s.kind !== 'gun' && Math.hypot(s.x - post.x, s.z - post.z) < post.r + 25) inside++;
        if (inside >= 15) { this.end(o, 'british', `${u.short} has fought its way into ${post.name}: the garrison is relieved.`); return true; }
      }
      return false;
    }
    const bs = o.strength('british'), as = o.strength('french');
    o.trackCollapse();
    if (def.kind === 'guns' || def.kind === 'raid') {
      const all = w.units.filter(u => u.opTag === 'guns').length;
      if (def.kind === 'guns' && this.gunsLost >= all) return this.end(o, 'french', 'The guns are lost: the French have dragged them away.');
      if (def.kind === 'guns' && this.gunsOut + this.gunsLost >= all) return this.end(o, 'british', this.gunsLost ? 'One section has been saved, the other lost to the enemy.' : 'All the guns have been brought off.');
      if (def.kind === 'raid' && this.picquetsLost() >= (def.picquets ?? 2)) return this.end(o, 'french', 'The picquets have been cut up in the dark, and the raiders are gone into the hills with their rifles.');
      if (o.collapseT.british >= COLLAPSE_S || bs.alive < bs.start * (1 - v.lossLimit.british)) return this.end(o, 'french', def.kind === 'guns' ? 'The force sent for the guns has broken, and the guns are left behind.' : 'The column has broken in the dark.');
      if (o.collapseT.french >= COLLAPSE_S || as.alive < as.start * (1 - v.lossLimit.french)) return this.end(o, 'british', def.kind === 'guns' ? 'The French have had enough, and leave the guns where they stand.' : 'The raiders have had enough and slip away into the hills.');
      return true;
    }
    const B = Math.max(1, this.start), lost = this.lost();
    const WB = this.wStart, wLost = this.wLost();
    if (WB > 0 && wLost > WB * (1 - this.wNeed)) return this.end(o, 'french', `${wLost} of ${WB} wounded have been cut off and butchered on the road: the column is disgraced.`);
    if (lost > B * (1 - this.need)) return this.end(o, 'french', `${lost} of ${B} baggage animals have been cut off and plundered: the ${def.kind === 'convoy' ? 'convoy' : 'column'} is ruined.`);
    // enough men away decides it, whatever is happening to the last of the rearguard
    const clear = def.kind === 'rearguard' && this.clearedT >= 0;
    if (clear && this.fightThrough >= this.fightGoal) return this.end(o, 'british', `The rearguard has broken contact: the baggage (${this.through} of ${B})${WB ? `, ${this.wThrough} of ${WB} wounded` : ''} and ${this.fightThrough} men got away.`);
    // with a fixed number to bring off (fightNeed), only the count below can lose it once the baggage is clear
    if (!(clear && def.fightNeed) && (o.collapseT.british >= COLLAPSE_S || bs.alive < bs.start * (1 - v.lossLimit.british))) return this.end(o, 'french', def.kind === 'convoy' || def.kind === 'wounded' ? 'The escort has broken: the convoy is at the mercy of the tribes.' : 'The rearguard has broken: the pursuit is into the baggage.');
    // a rearguard is harried by band after band: the Afghans cannot break while more are still to come down
    const more = def.kind === 'rearguard' && w.units.some(u => u.ai.pending);
    if (!more && (o.collapseT.french >= COLLAPSE_S || as.alive < as.start * (1 - v.lossLimit.french))) return this.end(o, 'british', 'The tribesmen have had enough and scatter to the hills.');
    if (def.kind === 'wounded') {
      if (this.wThrough >= WB * this.wNeed) return this.end(o, 'british', `The wounded are through: ${this.wThrough} of ${WB} brought in, ${wLost} lost.`);
      return true;
    }
    if (def.kind === 'convoy') {
      if (this.through >= B * this.need) return this.end(o, 'british', `The convoy is through: ${this.through} of ${B} animals got away, ${lost} lost.`);
      return true;
    }
    // rearguard
    if (clear) {
      const onFoot = w.units.reduce((a, u) => a + (u.side === 'british' && !u.removed && !u.def.baggage ? u.alive : 0), 0);
      if (onFoot + this.fightThrough < this.fightGoal) return this.end(o, 'french', 'The rearguard was caught as it broke off and cut to pieces.');
    }
    return true;
  }

  private end(o: Objectives, winner: 'british' | 'french', reason: string): true {
    this.w.result = { winner, reason };
    this.w.message(reason, winner);
    void o; void SIDE_NAMES;
    return true;
  }
}
