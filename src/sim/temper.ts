// What a company officer or clan leader is like, and what he does with it (owner, 2026-12-25).
//  dashing  – goes in sooner, follows up a beaten enemy, stands longer
//  cautious – wants better odds, gives ground and takes cover sooner
//  steady   – by the book
// When he falls the next man's temper takes over; with no officer left the men are cautious.
import type { Unit, Officer } from './unit';
export type Temper = 'dashing' | 'steady' | 'cautious';
export const TEMPER_NAMES: Record<Temper, string> = { dashing: 'dashing', steady: 'steady', cautious: 'cautious' };

/** from his campaign reputation, or his initiative against what his unit's experience would lead one to expect */
export function officerTemper(o: Officer, experience: number): Temper {
  if (o.trait === 'dashing') return 'dashing';
  if (o.trait === 'cautious' || o.trait === 'shaken') return 'cautious';
  if (o.trait === 'steady') return 'steady';
  const k = o.initiative - (experience * 0.6 + 0.2);
  return k > 0.09 ? 'dashing' : k < -0.11 ? 'cautious' : 'steady';
}
export function temperOf(u: Unit): Temper { const c = u.commander; return c ? officerTemper(c, u.experience) : 'cautious'; }
/** multiplies the odds he wants before he goes in */
export const BOLD: Record<Temper, number> = { dashing: 0.82, steady: 1, cautious: 1.22 };
