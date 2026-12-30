// Storming the farm: the attacking infantry come up to firing stations round it, wear the garrison down, and go in
// together at the ways in: an open doorway at once, a closed gate after breaking it. Beaten back, they form again at
// their stations and wait for the next assault. (Interpretation of the repeated assaults of 18 June.)
import type { World } from '../sim/world';
import type { Unit } from '../sim/unit';

interface Entry { name: string; x: number; z: number; nx: number; nz: number; gate?: string }
const yaw = (x: number, z: number) => Math.atan2(x, z);
/** share of the bodies at their stations who go in together, how many at most at one way in, and the wait between assaults (s) */
const WAVE = 0.45, PER_ENTRY = 2, GAP = 170;

export class Storm {
  private lastT = -999;
  private entries: Entry[]; private yard: { x: number; z: number };
  constructor(private w: World, side: Unit['side']) { const s = w.scenario.storm!; this.entries = s.entries; this.yard = s.yard; void side; }

  private closed(e: Entry) { return !!e.gate && this.w.terrain.boxes.some(b => b.gate === e.gate); }
  private go(u: Unit, x: number, z: number, face: number, run: boolean) { const p = this.w.pf.nearestPassable(x, z, u.def.mobility); u.orderMove(p.x, p.z, face, run); }

  /** firing stations: round the three open sides, a second row behind the first */
  private station(u: Unit, mine: Unit[]) {
    const k = mine.indexOf(u), ring = Math.floor(k / 6), S = [[-118, 25], [-112, 75], [-40, 92], [34, 38], [-122, -20], [42, 88]][k % 6];
    const out = 1 + ring * 0.38; return { x: this.yard.x + (S[0] - this.yard.x) * out, z: this.yard.z + (S[1] - this.yard.z) * out };
  }

  update(units: Unit[], foes: Unit[]) {
    const w = this.w, y = this.yard, orchard = w.objectives.list.find(o => o.id === 'orchard');
    const mine = units.filter(u => u.def.category === 'infantry').sort((a, b) => a.id - b.id);
    const ready: Unit[] = [];
    for (const u of mine) {
      if (u.isRouting || u.removed || (u.ai.retireT && w.time < u.ai.retireT)) { u.ai.st = 'form'; continue; }
      const near = foes.filter(f => !f.isRouting && f.def.category !== 'cavalry').map(f => ({ f, d: Math.hypot(f.cx - u.cx, f.cz - u.cz) })).sort((a, b) => a.d - b.d);
      const since = w.time - (u.ai.stT ?? -999), st = u.ai.st as string | undefined;
      if (st === 'in') { this.inside(u, near, since); continue; }
      // the orchard first: whoever is before us in the open is shot at, then charged when we are the stronger
      const open = near.find(q => q.d < 190 && !w.terrain.highWallBetween(u.cx, u.cz, q.f.cx, q.f.cz) && Math.hypot(q.f.cx - y.x, q.f.cz - y.z) > 42);
      if (u.inMelee) continue;
      if (st === 'charge') { const t = u.order.target; if (t && !t.removed && !t.isRouting && since < 45 && u.order.type === 'attack') continue; u.ai.st = 'form'; }
      if (open && u.state === 'steady') {
        const pals = mine.filter(o => !o.isRouting && Math.hypot(o.cx - open.f.cx, o.cz - open.f.cz) < 130).reduce((a, o) => a + o.alive, 0);
        if (open.d < 95 && pals > open.f.alive * 2.2 && since > 55 && u.confidence > 62) { u.orderAttack(open.f, true, true); u.ai.st = 'charge'; u.ai.stT = w.time; continue; }
        if (st !== 'fire' || u.order.target !== open.f) { u.orderAttack(open.f, false, false); if (st !== 'fire') u.ai.stT = w.time; u.ai.st = 'fire'; }
        continue;
      }
      const at = orchard && w.objectives.owner(orchard) !== u.side && mine.indexOf(u) % 6 === 2 ? { x: orchard.x, z: orchard.z } : this.station(u, mine);
      const d = Math.hypot(u.ax - at.x, u.az - at.z);
      if (d > 26 && (u.order.type === 'idle' || st !== 'form' || since > 30)) { this.go(u, at.x, at.z, yaw(y.x - at.x, y.z - at.z), false); u.ai.st = 'form'; u.ai.stT = w.time; }
      if (d <= 40 && u.order.type === 'idle' && u.state === 'steady' && u.confidence > 58 && u.fatigue < 75) { u.ai.readyT ??= w.time; if (w.time - u.ai.readyT > (u.def.sappers ? 10 : 70)) ready.push(u); }
      else u.ai.readyT = undefined;
    }
    if ((orchard && w.objectives.owner(orchard) !== mine[0]?.side) || w.time - this.lastT < GAP || ready.length < Math.min(3, mine.filter(u => !u.isRouting && !u.removed).length)) return;
    this.lastT = w.time;
    // go in: sappers to a closed gate, the rest shared among the ways in by nearness
    const load = new Map<Entry, number>();
    for (const u of ready.sort((a, b) => b.confidence - a.confidence).slice(0, Math.max(3, Math.ceil(ready.length * WAVE)))) {
      let best: Entry | null = null, bs = Infinity;
      for (const e of this.entries) {
        const shut = this.closed(e); if (e.nz < 0 && u.cz > y.z) continue; // (the garden side only for those already round there)
        const s = Math.hypot(e.x - u.cx, e.z - u.cz) + (load.get(e) ?? 0) * 60 + (shut ? (u.def.sappers ? -200 : 45) : u.def.sappers ? 60 : 0);
        if ((load.get(e) ?? 0) < PER_ENTRY && s < bs) { bs = s; best = e; }
      }
      if (!best) continue;
      load.set(best, (load.get(best) ?? 0) + 1);
      u.ai.st = 'in'; u.ai.stT = w.time; u.ai.entry = best; u.ai.leg = 0; u.ai.readyT = undefined;
      if (u.formation !== 'column') u.setFormation('column');
    }
  }

  /** one body going in: up to the way in, through it when it is open, then at whoever is in the yard */
  private inside(u: Unit, near: { f: Unit; d: number }[], since: number) {
    const w = this.w, e = u.ai.entry as Entry, y = this.yard;
    if (u.state === 'wavering' || since > 150) { u.ai.st = 'form'; u.ai.stT = w.time; if (!u.inMelee) { const s = { x: e.x + e.nx * 85, z: e.z + e.nz * 85 }; this.go(u, s.x, s.z, yaw(-e.nx, -e.nz), true); } return; }
    if (u.inMelee || u.pendingFormation) return;
    const d = Math.hypot(u.ax - e.x, u.az - e.z), out = { x: e.x + e.nx * 5, z: e.z + e.nz * 5 }, inY = Math.hypot(u.cx - y.x, u.cz - y.z) < 27;
    if (this.closed(e)) { if (u.order.type === 'idle' && d > 6 || u.ai.leg !== 1) { u.ai.leg = 1; this.go(u, out.x, out.z, yaw(-e.nx, -e.nz), true); } return; }
    if (inY) {
      const t = near.find(q => q.d < 45 && !w.terrain.highWallBetween(u.cx, u.cz, q.f.cx, q.f.cz));
      if (t && !(u.order.type === 'attack' && u.order.target === t.f)) { u.orderAttack(t.f, true, true); return; }
      if (!t && u.order.type === 'idle' && u.formation === 'column') u.setFormation('line');
      if (!t && since > 60) u.ai.stT = w.time; // (it holds what it has won)
      return;
    }
    if (u.ai.leg !== 2 || u.order.type === 'idle') { u.ai.leg = 2; this.go(u, y.x + (e.x - y.x) * 0.25, y.z + (e.z - y.z) * 0.25, yaw(-e.nx, -e.nz), true); }
  }
}
