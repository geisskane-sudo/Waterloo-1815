// La Haye Sainte played by the computer on both sides: node /tmp/b.js [seed] [minutes]. Prints how it goes and what a step costs.
import { World } from '../src/sim/world';
import { haieSainte } from '../src/scenario/haieSainte';
import { EnemyAI } from '../src/ai/enemyAI';
import { Rng } from '../src/core/rng';
const seed = +(process.argv[2] ?? 1), mins = +(process.argv[3] ?? 41);
const w = new World(haieSainte('british')); w.rng = new Rng(seed * 7919); w.beginBattle();
const p = new EnemyAI(w, 'british'), ts: number[] = []; let last = 0, seen = 0;
const t0 = Date.now();
while (!w.result && w.time < mins * 60) {
  const a = performance.now(); w.step(); if (w.tick % 45 === 20) p.update(); ts.push(performance.now() - a);
  if (w.time - last >= 120) {
    last = w.time; const b = w.objectives.strength('british'), f = w.objectives.strength('french');
    console.log(`${(w.time / 60).toFixed(0)} min | allied ${b.alive}/${b.start} | french ${f.alive}/${f.start} (${f.effective} steady) | ${w.objectives.list.map(o => `${o.name} ${o.progress.toFixed(2)} (${o.presence.british}:${o.presence.french})`).join(' ')} | gates ${w.terrain.boxes.filter(q => q.gate).map(q => q.gate + ' ' + Math.round(q.work ?? 0)).join(', ') || 'broken'}`);
    if (process.env.V) console.log('   ' + w.units.filter(u => !u.removed).map(u => `${u.short}:${u.alive} ${u.state.slice(0, 3)} ${u.ai.st ?? u.ai.mode ?? ''} am${Math.round(u.ammo / Math.max(1, u.alive))} @${u.cx | 0},${u.cz | 0}`).join(' | '));
  }
  for (; seen < w.chronicle.length; seen++) { const c = w.chronicle[seen]; if (process.env.C) console.log(`   ${(c.t / 60).toFixed(1)} ${c.text}`); }
}
const s = [...ts].sort((a, b) => a - b), q = (f: number) => s[Math.floor(f * (s.length - 1))].toFixed(1);
console.log('RESULT', JSON.stringify(w.result), `${(w.time / 60).toFixed(1)} min · step mean ${(ts.reduce((a, b) => a + b, 0) / ts.length).toFixed(1)} p95 ${q(0.95)} max ${q(1)} ms (budget 33) · wall ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(JSON.stringify(w.casualties));
