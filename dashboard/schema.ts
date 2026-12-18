import { armCapacity, commerceName, hourMs, shiftHours, maximumAttempts, scenarioCapacity, trialCapacity, trialsPerPolicy } from '../src/portfolio-limits.js';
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
const pipeline = z.object({
  capacity:count.min(1).max(16),
  pending:z.array(z.object({ ...identity, plan, started:count })).max(20),
  transfers:z.array(z.object({ producer:Id, revision:Digest, queued:count, consumers:z.array(Id).max(2), closed:count.optional() })).max(trialCapacity),
});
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
  active:z.object({ ...identity, plan }).optional(), pipeline:pipeline.optional(),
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
  const pending = new Set(run.pipeline?.pending.map(t => t.trialId));
  for (const w of workers) {
    const row = rows.get(w.trialId);
    if (!row && w.trialId !== run.active?.trialId && !pending.has(w.trialId)) return false;
    const slot = Number(w.id.at(-1));
    const positions = run.pipeline ? (w.role === 'red' ? 1 : 2) : limits[w.role];
    if (ids.has(w.id) || slot >= positions || w.id !== `${w.trialId}-${w.role[0]}${slot}`) return false;
    ids.add(w.id);
    if (!lifecycle(w,run.started,row?.finished ?? run.started + run.elapsedMs,!!row)) return false;
    if (w.decision === 'retain') {
      if (winners.has(w.trialId) || (row && (!row.improved || w.gain !== row.after-row.before))) return false;
      winners.add(w.trialId);
    }
  }
  return run.history.every(t => winners.has(t.trialId) === t.improved);
}

// Half-open intervals: a receipt can free a slot at the exact time it is reused.
function withinLimit(intervals:[number,number | undefined][], limit:number) {
  const changes = new Map<number,number>();
  for (const [start,end] of intervals) {
    changes.set(start,(changes.get(start) ?? 0)+1);
    if (end !== undefined) changes.set(end,(changes.get(end) ?? 0)-1);
  }
  let current = 0;
  for (const [,delta] of [...changes].sort(([a],[b]) => a-b)) {
    current += delta;
    if (current > limit) return false;
  }
  return true;
}

type Transfer = z.infer<typeof pipeline>['transfers'][number];
function validTransfer(red:WorkerRecord, blue:WorkerRecord[], transfer?:Transfer, row?:Row) {
  if (red.decision !== 'credit') return !transfer && !blue.length && !(red.retired !== undefined && red.outcome === 'reproduced');
  if (!transfer || transfer.queued !== red.retired || transfer.closed !== row?.finished || (row && !row.reproduced)) return false;
  const consumers = new Set(transfer.consumers);
  if (consumers.size !== transfer.consumers.length || consumers.size !== blue.length) return false;
  return blue.every((w,i) => w.id === `${red.trialId}-b${i}` && consumers.has(w.id) && w.spawned >= transfer.queued &&
    w.index === red.index && w.module === red.module && (row || w.decision !== 'retain'));
}

function validPipelineWorker(w:WorkerRecord) {
  if (w.dispatched === undefined) return false;
  if (w.role === 'red') return w.gain === undefined && w.outcome !== 'verified' && w.outcome !== 'rejected';
  return w.outcome !== 'reproduced' && w.outcome !== 'duplicate' && w.outcome !== 'unconfirmed';
}

function validPipeline(run:Run, arms:Set<string>) {
  const { transfers,capacity } = run.pipeline!;
  const { workers,limits } = run.team!;
  if (!workers.every(validPipelineWorker)) return false;
  for (const role of ['red','blue'] as const) {
    const jobs = workers.filter(w => w.role === role);
    if (!withinLimit(jobs.map(w => [w.spawned,w.finished]),limits[role])) return false;
  }
  if (!withinLimit(transfers.map(t => [t.queued,t.closed]),capacity)) return false;
  const jobs = new Map(workers.map(w => [w.id,w]));
  const queue = new Map(transfers.map(t => [t.producer,t]));
  if (queue.size !== transfers.length || transfers.some(t => jobs.get(t.producer)?.decision !== 'credit')) return false;

  return validIssuance(run,arms,jobs,queue);
}

function validIssuance(run:Run, arms:Set<string>, jobs:Map<string,WorkerRecord>, queue:Map<string,Transfer>) {
  // Score changes follow resolution order. Identity instead follows Red issuance,
  // including unresolved assignments and ties within a single clock tick.
  const trials = [...run.history,...run.pipeline!.pending];
  const start = (id:string) => jobs.get(`${id}-r0`)?.spawned ?? 0;
  trials.sort((a,b) => start(a.trialId)-start(b.trialId) || Number(a.trialId.at(-1))-Number(b.trialId.at(-1)));
  const issued = new Map<string,{ red:number; blue:number }>();
  for (const t of trials) {
    const arm = `${t.scenario}:${t.policy}`;
    const counts = issued.get(arm) ?? { red:0,blue:0 };
    if (!arms.has(arm) || t.trialId !== `${run.id}-${scenarioIndices.get(t.scenario)}-${t.policy}-${counts.red}`) return false;
    const red = jobs.get(`${t.trialId}-r0`);
    const plan = 'plan' in t ? t.plan : t;
    const started = 'started' in t ? t.started : t.finished-t.elapsedMs;
    if (!red || red.strategy !== plan.red || red.index !== plan.index || started !== red.spawned) return false;
    const blue = [jobs.get(`${t.trialId}-b0`),jobs.get(`${t.trialId}-b1`)].filter(w => w !== undefined);
    if (!validTransfer(red,blue,queue.get(red.id),'finished' in t ? t : undefined)) return false;
    counts.red++;
    counts.blue += blue.length;
    if (Math.max(counts.red,counts.blue) > trialsPerPolicy) return false;
    issued.set(arm,counts);
  }
  return true;
}

function consistent(run:Run) {
  shiftHours((run.deadline-run.started)/hourMs);
  if (run.pipeline ? run.active || !run.team : Boolean(run.active) !== (run.status === 'running')) return false;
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
    if (!arm || (!run.pipeline && !matchesTrial(row)) || arm.score !== row.before || !validOutcome(row)) return false;
    if (row.finished < time || (run.status !== 'budget' && row.finished > run.started + run.elapsedMs) || row.elapsedMs > row.finished - run.started) return false;
    time = row.finished;
    arm.score = row.after;
    arm.n++;
  }
  if (run.active && !matchesTrial(run.active)) return false;
  if (run.pipeline && !validPipeline(run,new Set(arms.keys()))) return false;
  return [...arms.values()].every(arm => arm.score === arm.passed && arm.n === arm.trials);
}

export function parseRun(input:unknown, id:string):Run {
  const run = dashboard.parse(input);
  if (run.id !== id || !consistent(run) || !validTeam(run)) throw Error('Inconsistent portfolio snapshot');
  return run;
}
