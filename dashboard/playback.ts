import type { Row, Run } from './schema.js';

export const staleMs = 5 * 60_000;
export const duration = (run:Run) => Math.max(run.elapsedMs, (run.history.at(-1)?.finished ?? run.started) - run.started);
export const startOf = (row:Row) => row.finished - row.elapsedMs;
export const pad = (n:number) => String(n).padStart(2,'0');
export const clock = (ms:number) => [ms / 3600000, ms / 60000 % 60, ms / 1000 % 60].map(n => pad(Math.floor(n))).join(':');
export const utc = (ms:number) => new Date(ms).toISOString().slice(11,19);
export const sum = <T,>(items:T[], get:(item:T) => number) => items.reduce((total, item) => total + get(item), 0);

// Running files are dispatch snapshots, not heartbeats. Do not advance an old or disconnected clock.
export function liveTime(run:Run, now:number) {
  const age = now - run.started - run.elapsedMs;
  const stale = run.status === 'running' && (age > staleMs || age < -1000);
  return { stale, elapsed:run.status === 'running' && !stale ? Math.max(run.elapsedMs, now - run.started) : duration(run) };
}

export function frameAt(run:Run, elapsed:number) {
  const time = run.started + elapsed;
  const history = run.history.filter(t => t.finished <= time);
  const next = run.history[history.length];
  const end = elapsed >= duration(run);
  const active = next && startOf(next) <= time
    ? { scenario:next.scenario, policy:next.policy, trialId:next.trialId, plan:{ red:next.red, blue:next.blue, index:next.index } }
    : end ? run.active : undefined;
  const last = history.at(-1);
  const focus = active ?? last ?? run.results[0];
  const seen = new Set(history.map(t => t.scenario));
  if (focus) seen.add(focus.scenario);
  const results = run.results.filter(r => end || seen.has(r.scenario)).map(r => {
    const rows = history.filter(t => t.scenario === r.scenario && t.policy === r.policy);
    return { ...r, trials:rows.length, passed:rows.at(-1)?.after ?? r.initial };
  });
  const arm = results.find(r => r.scenario === focus?.scenario && r.policy === focus?.policy);
  const team = run.team && { limits:run.team.limits, workers:run.team.workers.filter(w => w.spawned <= time).map(worker => {
    const w = { ...worker };
    if (w.dispatched === undefined || w.dispatched > time) delete w.dispatched;
    if (w.finished === undefined || w.finished > time) { delete w.finished; delete w.outcome; delete w.gain; }
    if (w.retired === undefined || w.retired > time) { delete w.retired; delete w.decision; }
    return w;
  }) };
  return { history, results, team, arm, elapsed, active, last, status:end ? run.status : 'playback',
    defects:team ? team.workers.filter(w => w.decision === 'credit').length : history.filter(t => t.reproduced).length, repairs:history.filter(t => t.improved).length,
    regressions:sum(history, t => t.regressions), suites:history.filter(t => t.suiteFailure).length };
}
export type Frame = ReturnType<typeof frameAt>;

export function rewards(rows:Row[], role:'red' | 'blue') {
  const eligible = role === 'red' ? rows : rows.filter(t => t.reproduced);
  const wins = eligible.filter(t => role === 'red' ? t.reproduced : t.improved).length;
  return { wins, attempts:eligible.length, rate:eligible.length ? `${Math.round(100 * wins / eligible.length)}%` : '—' };
}

// Separate, historical public draft documented in docs/HANDOVER.md. Never infer a Git SHA from a digest.
export function historicalDraft(run:Run, frame:Frame) {
  return run.id === 'paired-live-01' && run.rehearsal && frame.status === 'rehearsed' &&
    frame.history.some(t => t.policy === 'fixed' && t.improved && t.snapshot === '6a3b132af242c1bd59d1982d061e8320bfefb0e529d8c96f29af091a9600eac0');
}
