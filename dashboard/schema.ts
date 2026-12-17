import { z } from 'zod';
import { Attempt, Digest, Id } from '../src/contracts.js';
import type { Observation } from '../src/telemetry.js';

const count = z.int().nonnegative();
const checks = count.max(16);
const policy = z.enum(['adaptive', 'fixed']);
const scenario = z.enum(['checkout', 'wholesale', 'clearance', 'limited-stock']);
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
  status:z.enum(['running','budget','rehearsed','exhausted','human-review']), cloud:z.literal('not-submitted'),
  started:count.max(8e15), deadline:count.max(8e15), elapsedMs:count.max(1e12),
  active:z.object({ ...identity, plan }).optional(),
  results:z.array(z.object({ scenario, policy, initial:checks, passed:checks, trials:count.max(10) })).max(8),
  history:z.array(observation).max(80),
});
export type Run = z.infer<typeof dashboard>;
export type Row = Run['history'][number];
export type Feed = { ids:string[]; run:Run | null };

function consistent(run:Run) {
  if (run.deadline - run.started !== 21_600_000 || Boolean(run.active) !== (run.status === 'running')) return false;
  const arms = new Map(run.results.map(arm => [`${arm.scenario}:${arm.policy}`, { ...arm, score:arm.initial, n:0 }]));
  if (arms.size !== run.results.length) return false;
  let time = run.started;
  for (const row of run.history) {
    const arm = arms.get(`${row.scenario}:${row.policy}`);
    if (!arm || arm.score !== row.before || row.after < row.before || row.improved !== (row.after > row.before)) return false;
    if (row.improved && (!row.reproduced || !row.candidate || !row.snapshot || row.regressions || row.review || row.suiteFailure)) return false;
    if (row.finished < time || (run.status !== 'budget' && row.finished > run.started + run.elapsedMs) || row.elapsedMs > row.finished - run.started) return false;
    time = row.finished;
    arm.score = row.after;
    arm.n++;
  }
  if (run.active && !arms.has(`${run.active.scenario}:${run.active.policy}`)) return false;
  const trials = [...run.history, ...(run.active ? [run.active] : [])];
  return new Set(trials.map(t => t.trialId)).size === trials.length &&
    trials.every(t => t.trialId.startsWith(`${run.id}-`)) &&
    [...arms.values()].every(arm => arm.score === arm.passed && arm.n === arm.trials);
}

export function parseRun(input:unknown, id:string):Run {
  const run = dashboard.parse(input);
  if (run.id !== id || !consistent(run)) throw Error('Inconsistent portfolio snapshot');
  return run;
}
