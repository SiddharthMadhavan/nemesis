import { choose, mutation, type Trial } from './demo.js';
import type { Snapshot } from './evaluation.js';
import { trialsPerPolicy } from './portfolio-limits.js';

export const policies = ['adaptive', 'fixed'] as const;
export type Policy = typeof policies[number];
export type Plan = Pick<Trial, 'red' | 'blue' | 'index'>;
export { trialsPerPolicy };

/** Both arms see only their own current failing checks. Fixed scans in order, alternating operators
 * on repeated attempts at the same case. It never reads win rates or another scenario's outcomes. */
export function planTrial(policy: Policy, checks: boolean[], local: Trial[], priorAdaptive: Trial[], offline?: Snapshot, repairs?: Trial[]): Plan | null {
  if (local.length >= trialsPerPolicy || checks.every(Boolean)) return null;
  if (policy === 'adaptive') return choose(checks, [...priorAdaptive, ...local], offline, local, repairs);
  const count = (i: number) => local.filter(row => row.index === i).length;
  const index = checks.map((_, i) => i).filter(i => !checks[i]).sort((a,b) => count(a) - count(b))[0];
  const red = index >= 8 && index <= 11 ? 'money' : 'boundaries';
  const blue = count(index) % 2 && (!offline || mutation(offline, 'rounding', index, 0)) ? 'rounding' : 'comparisons';
  return { red, blue, index };
}
