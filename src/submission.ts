import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { activityTimeline, type TimelineEvent } from './activity-timeline.js';
import { Attempt, Digest, Id } from './contracts.js';
import { attemptLimit } from './endurance.js';
import { hourMs, shiftHours } from './portfolio-limits.js';

const count = z.int().nonnegative();
const time = count.max(8e15);
const score = count.max(16);
const slot = count.min(1).max(4);
const commit = z.string().regex(/^[0-9a-f]{40}$/).nullable();
const config = z.object({mode:z.enum(['offline','tirion']),rehearsal:z.boolean(),commit,
  image:z.string().regex(/^sha256:[0-9a-f]{64}$/),red:slot.optional(),blue:slot.optional(),capacity:score.positive().optional()});
const session = {pid:count.positive(),uptimeMs:count};
const assignment = z.enum(['reproduced','unconfirmed','duplicate','verified','rejected','failed','budget','review']);
const scenario = z.string().regex(/^(?:checkout|wholesale|clearance|limited-stock|calibration|commerce-\d{3})$/);
const revision = z.object({revision:Digest});
const start = z.object({binding:Digest,maximum:attemptLimit,deadline:time,config:config.optional()});
const heartbeat = z.object({...session,session:z.uuid(),activeWorkers:z.array(Id).max(8),scenarios:z.array(scenario).max(16),
  queueDepth:score,completedAssignments:count,checkpoint:z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/).nullable()});

// Project only controller-owned fields. No Omega payloads, prompts, provider output,
// environment, workspaces, or dashboard data are needed to reconstruct this report.
const details = {
  start,stop:z.object({reason:z.enum(['rehearsed','exhausted','human-review','attempt-budget','budget'])}),
  'coordinator-start':z.object({...session,commit}),
  'coordinator-end':z.object({...session,reason:z.enum(['terminal','incomplete','interrupt'])}),
  intervention:z.object({action:z.literal('SIGINT')}),heartbeat,
  baseline:z.object({hash:Digest,passed:score}),plan:z.object({scenario}),
  spawn:z.object({module:z.enum(['inventory','pricing','orders']),index:count.max(15),
    strategy:z.enum(['boundaries','money','comparisons','rounding'])}),
  dispatch:z.object({}),'worker-start':revision,queued:revision,consume:revision.extend({producer:Id}),
  finish:z.object({outcome:assignment,gain:score.optional()}),
  retire:z.object({outcome:assignment,decision:z.enum(['retain','discard','credit','no-credit'])}),
  attempt:z.object({}),response:z.object(Attempt.shape),
  outcome:z.object({scenario,before:score,after:score,improved:z.boolean(),reproduced:z.boolean(),regressions:score,
    review:z.boolean(),candidate:Digest.nullable(),snapshot:Digest.nullable(),
    omega:z.object({total:count,journaled:count,replayed:count}).optional()}),
};
const row = z.object({seq:count.positive(),at:time,kind:z.string(),policy:z.enum(['adaptive','fixed']).nullable(),
  subject:z.string().regex(/^[a-zA-Z0-9_-]{1,64}(?::(?:red|blue):[01])?$/),detail:z.string()});

function readEvents(directory:string,id:string):TimelineEvent[] {
  const db = new DatabaseSync(join(directory,'portfolio-omega.sqlite'),{readOnly:true});
  try {
    const rows = db.prepare('SELECT seq,at,kind,policy,subject,detail FROM portfolio_events WHERE run=? ORDER BY seq').all(id);
    return rows.map(input => {
      try {
        const e = row.parse(input);
        if (!Object.hasOwn(details,e.kind)) throw Error('Unknown event');
        const detail = details[e.kind as keyof typeof details].parse(JSON.parse(e.detail));
        return {...e,detail};
      } catch { throw Error('Unsupported or malformed ledger event; export aborted'); }
    });
  } finally { db.close(); }
}

const iso = (at:number) => new Date(at).toISOString();
const seconds = (ms:number) => `${(ms/1000).toFixed(3)} s`;
const endpoint = (e?:TimelineEvent) => e ? iso(e.at) : 'not recorded';
const nonWork = new Set(['start','stop','heartbeat','coordinator-start','coordinator-end','intervention']);

function longestGap(events:TimelineEvent[]) {
  if (events.length < 2) return 'unknown (fewer than two observations)';
  const ordered = events.map(e => e.at).sort((a,b) => a-b);
  let left = ordered[0], right = ordered[1];
  for (let i=2;i<ordered.length;i++) {
    if (ordered[i]-ordered[i-1] > right-left) [left,right] = [ordered[i-1],ordered[i]];
  }
  return `${seconds(right-left)} (${iso(left)} → ${iso(right)})`;
}

function workerRows(events:TimelineEvent[]) {
  const jobs = new Map<string,{start?:TimelineEvent; finish?:TimelineEvent}>();
  for (const e of events) {
    if (!['worker-start','finish','dispatch'].includes(e.kind)) continue;
    const job = jobs.get(e.subject) ?? {};
    if (e.kind === 'finish') job.finish = e;
    else if (!job.start || e.kind === 'worker-start') job.start = e;
    jobs.set(e.subject,job);
  }
  return [...jobs].map(([id,{start,finish}]) => {
    const duration = start && finish && finish.at >= start.at ? seconds(finish.at-start.at) : 'unknown';
    return `| ${id} | ${start?.kind ?? 'unknown'} | ${endpoint(start)} | ${endpoint(finish)} | ${duration} | ${finish?.detail.outcome ?? 'unknown'} |`;
  });
}

function summary(id:string,events:TimelineEvent[]) {
  const select = (kind:string) => events.filter(e => e.kind === kind);
  const first = select('start')[0];
  if (!first || first.subject !== id) throw Error('No persisted start for this run');
  const {maximum,deadline,config,binding} = start.parse(first.detail);
  const hours = shiftHours((deadline-first.at)/hourMs);
  const stop = select('stop')[0];
  const last = events.reduce((a,b) => a.at > b.at ? a : b,first);
  const sessions = select('coordinator-start');
  const ends = new Map(select('coordinator-end').map(e => [e.subject,e]));
  const beats = select('heartbeat');
  const activity = events.filter(e => !nonWork.has(e.kind));
  const signals = select('intervention');
  const attempts = select('attempt');
  const replies = select('response');
  const answered = new Set(replies.map(e => e.subject));
  const missing = attempts.filter(e => !answered.has(e.subject));
  const outcomes = select('outcome');
  const secondsObserved = stop && stop.at >= first.at ? seconds(stop.at-first.at) : 'unknown';
  const rows = [
    `# Nemesis · ${id}`, '', `Start: ${endpoint(first)} · Deadline: ${iso(deadline)} (${hours}h)`,
    `Stop: ${endpoint(stop)} · Status: ${stop?.detail.reason ?? 'incomplete / no stop receipt'}`,
    `Recorded wall-clock duration: ${secondsObserved}. Last observation: ${endpoint(last)}.`,
    `Git HEAD at start: ${config?.commit ?? 'unknown'} · Binding: ${binding}`,
    config ? `Mode: ${config.mode} / ${config.rehearsal ? 'rehearsal' : 'shift'} · Red: ${config.red ?? 'n/a'} · Blue: ${config.blue ?? 'n/a'} · Queue capacity: ${config.capacity ?? 'n/a'} · Image: ${config.image}` : 'Execution configuration not recorded in this legacy ledger.',
    `Attempt ceiling: ${maximum} (${maximum/2} per policy). All times UTC.`,
    '', '## Coordinator continuity', '',
    `Coordinator starts recorded: ${sessions.length} · Restarts observed: ${sessions.length ? sessions.length-1 : 'unknown'}`,
    ...sessions.map(e => `- ${endpoint(e)} · PID ${e.detail.pid} · HEAD ${e.detail.commit ?? 'unknown'} · end: ${endpoint(ends.get(e.subject))} (${ends.get(e.subject)?.detail.reason ?? 'unknown'})`),
    `Recorded intervention signals: ${signals.length}. Signals do not identify a human; unrecorded interventions are unknown.`,
    ...signals.map(e => `- ${endpoint(e)} · ${e.detail.action} · session ${e.subject}`),
    `Heartbeats: ${beats.length} · Longest heartbeat gap: ${longestGap(beats)}`,
    `Longest task activity gap: ${longestGap(activity)}`,
    `Longest interval without a task event including run boundaries: ${longestGap([first,...activity,stop ?? last])}`,
    `Longest interval without a heartbeat including run boundaries: ${longestGap([first,...beats,stop ?? last])}`,
    'Uptime is monotonic process age, not agent work. Gaps are time between observations, not proof of idleness or continuous work. No backfill.',
    '', '## Work and usage', '',
    `Worker finishes: ${select('finish').length} · Queued findings: ${select('queued').length} · Transfers: ${select('consume').length}`,
    `Model attempts: ${attempts.length} · Responses: ${replies.length} · Missing replies: ${missing.length} · Response errors: ${replies.filter(e => e.detail.error !== null).length}`,
    `Reported model steps: ${replies.reduce((n,e) => n+Number(e.detail.modelSteps ?? 0),0)} · Replies without step counts: ${replies.filter(e => e.detail.modelSteps === undefined).length}`,
    `Verified candidates: ${select('finish').filter(e => e.detail.outcome === 'verified').length} · Retained local repairs: ${outcomes.filter(e => e.detail.improved).length} · Recorded regressions: ${outcomes.reduce((n,e) => n+Number(e.detail.regressions),0)}`,
    'Counts are recorded events only. Local retention is not Cloud acceptance. Attempts are claims, not billing records.', '',
    '| Policy | Attempts | Responses | Outcomes | Local repairs | Regressions |','|---|---:|---:|---:|---:|---:|',
    ...['adaptive','fixed'].map(policy => {
      const match = (e:TimelineEvent) => e.policy === policy;
      const trials = outcomes.filter(match);
      return `| ${policy} | ${attempts.filter(match).length} | ${replies.filter(match).length} | ${trials.length} | ${trials.filter(e => e.detail.improved).length} | ${trials.reduce((n,e) => n+Number(e.detail.regressions),0)} |`;
    }),
    '', '## Worker intervals', '', 'Intervals include waits and possible interruptions. Dispatch is a fallback, not proof of execution.', '',
    '| Worker | Start evidence | Start UTC | Finish UTC | Elapsed | Outcome |','|---|---|---|---|---|---|',...workerRows(events), '',
  ];
  return rows.join('\n');
}

export function exportSubmission(directory:string,run:string) {
  const id = Id.max(40).parse(run);
  const events = readEvents(directory,id);
  const report = summary(id,events);
  const timeline = activityTimeline(id,events);
  const dest = mkdtempSync(join(directory,`submission-${id}-`));
  const write = (file:string,data:string) => writeFileSync(join(dest,file),data,{flag:'wx',mode:0o600});
  const json = events.map(e => ({run:id,timestamp:iso(e.at),...e}));
  write('events.jsonl',json.map(e => JSON.stringify(e)+'\n').join(''));
  write('heartbeat.jsonl',json.filter(e => e.kind === 'heartbeat').map(e =>
    JSON.stringify({run:id,timestamp:e.timestamp,seq:e.seq,...e.detail})+'\n').join(''));
  write('run.log',json.map(e => `${e.timestamp} #${e.seq} ${id} ${e.kind} ${e.policy ?? '-'} ${e.subject} ${JSON.stringify(e.detail)}\n`).join(''));
  write('activity-timeline.html',timeline);
  write('summary.md',report);
  return dest;
}
