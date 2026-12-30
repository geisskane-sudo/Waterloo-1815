// What the player is there to do, said plainly: attacking or defending, how the battle is won and how it is lost.
// The words follow the end rules in sim/objectives.ts and sim/operations.ts.
import type { ScenarioDef } from './types';
import { otherSide, SIDE_NAMES } from './types';

export interface Aim {
  stance: 'attack' | 'defend';
  /** a few words on the kind of fight */
  how: string;
  win: string[];
  lose: string[];
}

const pc = (f: number) => `${Math.round(f * 100)}%`;
const list = (n: string[]) => !n.length ? 'the objective' : n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
const both = (n: string[]) => n.length > 1 ? `${n.length === 2 ? 'both ' : 'all of '}${list(n)}` : list(n);

/** `objectives` are the names of the places to be taken or held; `wounded` whether a column carries wounded */
export function aimFor(sc: ScenarioDef, objectives: string[], wounded = false): Aim {
  const me = sc.playerSide, foe = otherSide(me), v = sc.victory, op = sc.op;
  const them = `the ${SIDE_NAMES[foe]} army`;
  const breakThem = `Break ${them}, or make it lose ${pc(v.lossLimit[foe])} of its men`;
  const broken = `your army breaks or loses ${pc(v.lossLimit[me])} of its men`;
  const hold = `${v.holdToWinS} seconds`;
  if (!op) {
    return v.attacker === me
      ? { stance: 'attack', how: `Take ${list(objectives)}`,
        win: [`Take ${both(objectives)} and hold ${objectives.length > 1 ? 'them' : 'it'} for ${hold}`, breakThem], lose: [...(v.holdUntilS ? [`${v.holdUntilS / 60} minutes pass and the enemy still holds`] : []), `Y${broken.slice(1)}`] }
      : { stance: 'defend', how: `Hold ${list(objectives)}`,
        win: [...(v.holdUntilS ? [`Hold out for ${v.holdUntilS / 60} minutes`] : []), `Beat off the attack: ${breakThem[0].toLowerCase()}${breakThem.slice(1)}`], lose: [`The enemy holds ${both(objectives)} for ${hold}`, `Or ${broken}`] };
  }
  const exit = op.exit?.name ?? 'the exit', post = op.post?.name ?? 'the post';
  const need = op.need ?? 0.5, wNeed = op.woundedNeed ?? 2 / 3;
  const brit = me === 'british';
  switch (op.kind) {
    case 'relief': return brit
      ? { stance: 'attack', how: `Fight through to ${post}`, win: [`Get a formed body of the relief column into ${post}`], lose: [`${post} is taken`, `Or ${broken}`] }
      : { stance: 'attack', how: `Storm ${post} before help arrives`, win: [`Take ${post} and hold it for ${hold}`, breakThem], lose: [`The relief column reaches ${post}`, `Or ${broken}`] };
    case 'convoy': return brit
      ? { stance: 'defend', how: 'Escort the baggage through', win: [`Get ${pc(need)} of the baggage to ${exit}`], lose: [`More than ${pc(1 - need)} of the baggage is lost`, 'Or your escort breaks'] }
      : { stance: 'attack', how: 'Plunder the baggage column', win: [`Cut off more than ${pc(1 - need)} of the baggage`, 'Or break the escort'], lose: [`${pc(need)} of the baggage gets to ${exit}`, `Or ${broken}`] };
    case 'wounded': return brit
      ? { stance: 'defend', how: 'Escort the wounded through', win: [`Get ${pc(wNeed)} of the wounded to ${exit}`], lose: [`More than ${pc(1 - wNeed)} of the wounded are lost`, 'Or your escort breaks'] }
      : { stance: 'attack', how: 'Cut off the wounded', win: [`Cut off more than ${pc(1 - wNeed)} of the wounded`, 'Or break the escort'], lose: [`${pc(wNeed)} of the wounded get to ${exit}`, `Or ${broken}`] };
    case 'rearguard': {
      const men = op.fightNeed ? `${pc(op.fightNeed)} of your fighting men` : 'half of your fighting men';
      const cargo = wounded ? 'the baggage and the wounded' : 'the baggage';
      return brit
        ? { stance: 'defend', how: 'A fighting withdrawal', win: [`First get ${cargo} away to ${exit}`, `Then bring ${men} off the same way`],
          lose: [`Too much of ${cargo} is lost`, 'Or your rearguard breaks or is cut to pieces'] }
        : { stance: 'attack', how: 'Run down the retreating column', win: [`Cut off ${cargo}`, 'Or break the rearguard before it gets away'],
          lose: [`${cargo[0].toUpperCase()}${cargo.slice(1)} and enough of the rearguard reach ${exit}`] };
    }
    case 'guns': return brit
      ? { stance: 'attack', how: 'Go out and save the guns', win: ['Get men to the stranded guns and bring at least one section off'], lose: ['The French drag every section away', `Or ${broken}`] }
      : { stance: 'attack', how: 'Seize the stranded guns', win: ['Hold the ground by the guns and drag every section away', breakThem], lose: ['The British bring a section off', `Or ${broken}`] };
    case 'raid': {
      const n = op.picquets ?? 2;
      return brit
        ? { stance: 'defend', how: 'Hold the picquets through the raid', win: [breakThem], lose: [`${n} picquets are overrun`, `Or ${broken}`] }
        : { stance: 'attack', how: 'Raid the picquets', win: [`Overrun ${n} picquets`, breakThem], lose: [`Your raiders break or lose ${pc(v.lossLimit[me])} of their men`] };
    }
  }
}

export const STANCE_WORD = { attack: 'You are attacking', defend: 'You are defending' } as const;

/** the aim as a small block of HTML, for the briefing and the battle screen */
export function aimHtml(a: Aim): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  const rows = (l: string[]) => `<ul>${l.map(s => `<li>${esc(s)}</li>`).join('')}</ul>`;
  return `<div class="aim-head ${a.stance}"><b>${STANCE_WORD[a.stance]}</b><span>${esc(a.how)}</span></div>
    <div class="aim-cols"><div><h4>To win</h4>${rows(a.win)}</div><div><h4>You lose if</h4>${rows(a.lose)}</div></div>`;
}
