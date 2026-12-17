import { renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Attempt } from './contracts.js';
import type { Trial } from './demo.js';
import type { WorkerRecord } from './team-telemetry.js';
import type { runProjectShift } from './project-shift.js';
import { policies, type Policy } from './strategy.js';

export type Proof = NonNullable<Awaited<ReturnType<typeof runProjectShift>>['demo']>;
function usage(attempts: Attempt[], live: boolean) {
  const reported = live ? attempts.filter(a => a.modelSteps !== undefined) : [];
  return {
    attempts: live ? attempts.length : 0,
    reportedSteps: reported.reduce((sum, a) => sum + a.modelSteps!, 0),
    unreported: live ? attempts.length - reported.length : 0,
    durationMs: live ? attempts.reduce((sum, a) => sum + a.durationMs, 0) : 0,
    error: attempts.at(-1)?.error ?? null,
  };
}

export function metrics(proof: Proof, before: boolean[], live: boolean) {
  const lost = before.filter((passed,i) => passed && proof.score?.checks[i] === false).length;
  const redUsage = usage(proof.redAttempts, live);
  const blueUsage = usage(proof.blueAttempts, live);
  return {
    falsePositive: proof.observed?.probe === 'passed' && proof.observed.build && proof.observed.regressions,
    regressions: lost,
    // A failed protected suite can be a guest failure. Do not label it a proven semantic regression.
    suiteFailure: !!proof.verified?.build && !proof.verified.regressions,
    redUsage, blueUsage,
    review: proof.uncertain || [redUsage,blueUsage].some(u => u.error &&
      ['auth','permission','config','spawn','timeout','uncertain','unreachable'].includes(u.error)),
  };
}

export type Observation = Trial & ReturnType<typeof metrics> & {
  scenario: string; policy: Policy; trialId: string; elapsedMs: number; finished: number;
  before: number; after: number; candidate: string | null; snapshot: string | null;
  // Older journaled outcomes predate these optional public counters.
  omega?: Pick<Awaited<ReturnType<typeof runProjectShift>>['omega'], 'journaled' | 'replayed' | 'total'>;
};

export function summarize(rows: Observation[], workers?:WorkerRecord[]) {
  return policies.map(policy => {
    const trials = rows.filter(t => t.policy === policy);
    const usage = trials.flatMap(t => [t.redUsage,t.blueUsage]);
    const completed = new Set(trials.map(t => t.trialId));
    const team = workers?.filter(w => completed.has(w.trialId) && w.dispatched !== undefined);
    const rewards = (role: 'red' | 'blue', strategy: string) => {
      if (team) {
        const jobs = team.filter(w => w.role === role && w.strategy === strategy);
        const wins = jobs.filter(w => w.decision === (role === 'red' ? 'credit' : 'retain')).length;
        return { strategy, attempts:jobs.length, wins, mean:jobs.length ? wins / jobs.length : null };
      }
      const eligible = trials.filter(t => t[role] === strategy && (role === 'red' || t.reproduced));
      const wins = eligible.filter(t => role === 'red' ? t.reproduced : t.improved).length;
      return { strategy, attempts:eligible.length, wins, mean:eligible.length ? wins / eligible.length : null };
    };
    return {
      policy, trials: trials.length, verifiedRepairs: trials.filter(t => t.improved).length,
      falsePositives: trials.filter(t => t.falsePositive).length,
      regressions: trials.reduce((n,t) => n + t.regressions, 0), suiteFailures: trials.filter(t => t.suiteFailure).length,
      checksGained: trials.reduce((n,t) => n + t.after - t.before, 0),
      elapsedMs: trials.reduce((n,t) => n + t.elapsedMs, 0),
      modelAttempts: usage.reduce((n,u) => n + u.attempts, 0), reportedSteps: usage.reduce((n,u) => n + u.reportedSteps, 0),
      unreportedAttempts: usage.reduce((n,u) => n + u.unreported, 0),
      red: ['boundaries','money'].map(s => rewards('red',s)),
      blue: ['comparisons','rounding'].map(s => rewards('blue',s)),
    };
  });
}

// Integrate half-open dispatch intervals. Three Red jobs overlapping one Blue
// count once towards shared wall time, not three times.
export function pipelineReport(workers:WorkerRecord[],elapsedMs:number) {
  const changes = workers.flatMap(w => w.dispatched === undefined || w.finished === undefined ? [] : [
    {role:w.role,at:w.dispatched,delta:1},{role:w.role,at:w.finished,delta:-1},
  ]).sort((a,b) => a.at-b.at || a.delta-b.delta);
  const active = {red:0,blue:0};
  const peak = {red:0,blue:0};
  const workerMs = {red:0,blue:0};
  let prior = 0;
  let overlapMs = 0;
  for (const {role,at,delta} of changes) {
    const dt = at-prior;
    if (active.red && active.blue) overlapMs += dt;
    workerMs.red += active.red*dt;
    workerMs.blue += active.blue*dt;
    active[role] += delta;
    peak[role] = Math.max(peak[role],active[role]);
    prior = at;
  }
  return {elapsedMs,overlapMs,peak,workerMs};
}

// Measure overlap from recorded dispatch intervals, never from configured capacity.
export function calibrationReport(rows:Observation[], workers:WorkerRecord[], elapsedMs:number) {
  const waves = rows.map(row => {
    const jobs = workers.filter(w => w.trialId === row.trialId && w.dispatched !== undefined && w.finished !== undefined);
    const overlap = (role:WorkerRecord['role']) => {
      const group = jobs.filter(w => w.role === role);
      return group.length === 2 && Math.max(...group.map(w => w.dispatched!)) < Math.min(...group.map(w => w.finished!));
    };
    return { policy:row.policy,redOverlap:overlap('red'),blueOverlap:overlap('blue') };
  });
  const usage = rows.flatMap(r => [r.redUsage,r.blueUsage]);
  const attempts = usage.reduce((n,u) => n+u.attempts,0);
  const full = waves.length === 2 && waves.every(w => w.redOverlap && w.blueOverlap) && !rows.some(r => r.review);
  const perHour = (n:number) => full && elapsedMs > 0 ? n*3_600_000/elapsedMs : null;
  return { full,waves,elapsedMs,attempts,reportedSteps:usage.reduce((n,u) => n+u.reportedSteps,0),
    unreported:usage.reduce((n,u) => n+u.unreported,0),wavesPerHour:perHour(rows.length),attemptsPerHour:perHour(attempts) };
}

/** Only the explicit dashboard projection, never worker outputs, cases, credentials or source. */
export function publishDashboard(directory: string, id: string, data: object) {
  const target = join(directory, `dashboard-${id}.json`);
  const temp = `${target}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(data), { flag:'wx', mode:0o600 });
  renameSync(temp, target);
}
