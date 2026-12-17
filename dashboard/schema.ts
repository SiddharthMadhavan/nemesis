import { armCapacity, commerceName, maximumAttempts, scenarioCapacity, trialCapacity, trialsPerPolicy } from '../src/portfolio-limits.js';
import { z } from 'zod';
import { teamRecord, type WorkerRecord } from '../src/team-telemetry.js';
import { Attempt, Digest, Id } from '../src/contracts.js';
import type { Observation } from '../src/telemetry.js';

const count = z.int().nonnegative();
const checks = count.max(16);
const policy = z.enum(['adaptive', 'fixed']);
const scenarioIndices = new Map<string,number>([
  ['checkout',0], ['wholesale',1], ['clearance',2], ['limited-stock',3], ['calibration',0],
]);
for (let i=0;i<scenarioCapacity;i++) scenarioIndices.set(commerceName(i),i);
const scenario = z.string().refine(name => scenarioIndices.has(name));
const budget = z.object({ maximum:count.min(2).max(maximumAttempts).multipleOf(2),adaptive:count,fixed:count })
  .refine(b => Math.max(b.adaptive,b.fixed) <= b.maximum/2);
const plan = z.object({ red:z.enum(['boundaries', 'money']), blue:z.enum(['comparisons', 'rounding']), index:count.max(15) });
const usage = z.object({ attempts:count, reportedSteps:count, unreported:count, durationMs:count, error:Attempt.shape.error });
const identity = { scenario, policy, trialId:Id };
const observation = plan.extend({
  ...identity, before:checks, after:checks, finished:count, elapsedMs:count, candidate:Digest.nullable(), snapshot:Digest.nullable(),
  reproduced:z.boolean(), improved:z.boolean(), falsePositive:z.boolean(), regressions:checks, suiteFailure:z.boolean(),
  review:z.boolean(), redUsage:usage, blueUsage:usage,
  omega:z.object({ total:count, replayed:count, journaled:count }).optional(),
}) satisfies z.ZodType<Observation>;

// Strip everything not explicitly projected, including comparison. Playback recomputes it from visible trials.
const dashboard = z.object({
  version:z.literal(1), id:Id.max(40), mode:z.enum(['tirion','offline']), rehearsal:z.boolean(),
  status:z.enum(['running','budget','attempt-budget','rehearsed','exhausted','human-review']), cloud:z.literal('not-submitted'),
  started:count.max(8e15), deadline:count.max(8e15), elapsedMs:count.max(1e12),
  active:z.object({ ...identity, plan }).optional(),
  results:z.array(z.object({ scenario, policy, initial:checks, passed:checks, trials:count.max(trialsPerPolicy) })).max(armCapacity),
  history:z.array(observation).max(trialCapacity), team:teamRecord.optional(), budget:budget.optional(),
});
export type Run = z.infer<typeof dashboard>;
export type Row = Run['history'][number];
export type Feed = { ids:string[]; run:Run | null };

function validOutcome(row:Row) {
  if (row.omega && (row.omega.replayed > row.omega.total || row.omega.journaled > row.omega.total)) return false;
  if (row.falsePositive && row.reproduced) return false;
  if (row.snapshot && (!row.candidate || !row.reproduced || row.suiteFailure)) return false;
  if (row.regressions && !row.snapshot) return false;
  if (row.improved !== (row.after > row.before) || row.after < row.before) return false;
  return !row.improved || Boolean(row.snapshot && !row.regressions && !row.review);
}

function lifecycle(worker:WorkerRecord, start:number, end:number, completed:boolean) {
  const { spawned, dispatched, finished, retired, outcome, decision, role } = worker;
  if (spawned < start || spawned > end || (dispatched !== undefined && (dispatched < spawned || dispatched > end))) return false;
  if ((finished === undefined) !== !outcome || (retired === undefined) !== !decision) return false;
  if (finished !== undefined && (finished < (dispatched ?? spawned) || finished > end)) return false;
  if (retired !== undefined && (finished === undefined || retired < finished || retired > end)) return false;
  if (completed && retired === undefined) return false;
  if (outcome && dispatched === undefined && outcome !== 'budget' && outcome !== 'failed') return false;
  if (decision === 'retain') return role === 'blue' && outcome === 'verified' && !!worker.gain;
  if (decision === 'credit') return role === 'red' && outcome === 'reproduced';
  return !decision || decision === (role === 'red' ? 'no-credit' : 'discard');
}

function validTeam(run:Run) {
  if (!run.team) return true;
  const { workers, limits } = run.team;
  const ids = new Set<string>();
  const winners = new Set<string>();
  const rows = new Map(run.history.map(t => [t.trialId,t]));
  for (const w of workers) {
    const row = rows.get(w.trialId);
    if (!row && w.trialId !== run.active?.trialId) return false;
    const slot = Number(w.id.at(-1));
    if (ids.has(w.id) || slot >= limits[w.role] || w.id !== `${w.trialId}-${w.role[0]}${slot}`) return false;
    ids.add(w.id);
    if (!lifecycle(w,run.started,row?.finished ?? run.started + run.elapsedMs,!!row)) return false;
    if (w.decision === 'retain') {
      if (winners.has(w.trialId) || (row && (!row.improved || w.gain !== row.after-row.before))) return false;
      winners.add(w.trialId);
    }
  }
  return run.history.every(t => winners.has(t.trialId) === t.improved);
}

function consistent(run:Run) {
  if (run.deadline - run.started !== 21_600_000 || Boolean(run.active) !== (run.status === 'running')) return false;
  const arms = new Map(run.results.map(arm => [`${arm.scenario}:${arm.policy}`, { ...arm, score:arm.initial, n:0 }]));
  if (arms.size !== run.results.length || (run.status === 'attempt-budget' && !run.budget)) return false;
  const families = new Set(run.results.map(r => r.scenario.startsWith('commerce-') ? 'commerce' :
    r.scenario === 'calibration' ? 'calibration' : 'legacy'));
  if (families.size > 1) return false;
  function matchesTrial(t:Pick<Row,'trialId' | 'scenario' | 'policy'>) {
    const arm = arms.get(`${t.scenario}:${t.policy}`);
    return arm && arm.n < trialsPerPolicy && t.trialId === `${run.id}-${scenarioIndices.get(t.scenario)}-${t.policy}-${arm.n}`;
  }
  let time = run.started;
  for (const row of run.history) {
    const arm = arms.get(`${row.scenario}:${row.policy}`);
    if (!arm || !matchesTrial(row) || arm.score !== row.before || !validOutcome(row)) return false;
    if (row.finished < time || (run.status !== 'budget' && row.finished > run.started + run.elapsedMs) || row.elapsedMs > row.finished - run.started) return false;
    time = row.finished;
    arm.score = row.after;
    arm.n++;
  }
  if (run.active && !matchesTrial(run.active)) return false;
  return [...arms.values()].every(arm => arm.score === arm.passed && arm.n === arm.trials);
}

export function parseRun(input:unknown, id:string):Run {
  const run = dashboard.parse(input);
  if (run.id !== id || !consistent(run) || !validTeam(run)) throw Error('Inconsistent portfolio snapshot');
  return run;
}
