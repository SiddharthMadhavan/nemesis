import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { currentWorkers, workerDuration, workerEvents } from './Workers.js';
import type { View } from './instruments.js';
import { managerName, unavailable, type Agent, type Division } from './network.js';
import { clock, pad, sum, utc, type Frame } from './playback.js';
import type { Row } from './schema.js';

function usage(frame:Frame, role?:Division) {
  if (!frame.history.length) return unavailable;
  const samples = frame.history.flatMap(t => role ? [role === 'red' ? t.redUsage : t.blueUsage] : [t.redUsage,t.blueUsage]);
  const missing = sum(samples,s => s.unreported);
  return `${sum(samples,s => s.attempts)} attempts · ${sum(samples,s => s.reportedSteps)} reported steps · ${missing} unreported`;
}

function evaluation(row?:Row) {
  if (!row) return unavailable;
  if (row.review) return 'Human review';
  if (row.suiteFailure) return 'Protected suite failed';
  if (row.regressions) return `${row.regressions} checks lost`;
  if (row.improved) return `${row.before} → ${row.after}/16 · retained locally`;
  return row.candidate ? 'No retained gain' : 'No candidate';
}

export function details(agent:Agent,view:View):Record<string,string> {
  const { frame } = view;
  const { role,worker:w } = agent;
  if (w) {
    const row = frame.history.find(t => t.trialId === w.trialId);
    const transfer = frame.pipeline?.transfers.find(t => t.producer === w.id || t.consumers.includes(w.id));
    const score = w.gain === undefined ? '' : ` · +${w.gain} checks`;
    const outcome = w.outcome ? `${w.outcome}${score}` : unavailable;
    return {
      'Agent ID':w.id, Parent:managerName(w.role), Assignment:`${w.module} / case ${pad(w.index+1)}`,
      Strategy:`${w.strategy} · ${w.reason}`, Timing:workerDuration(view,w),
      'Model usage':'Unavailable per worker', [role === 'red' ? 'Discovery' : 'Evaluation']:outcome,
      Decision:w.decision === 'retain' ? 'Retained locally' : w.decision ?? unavailable,
      ...(transfer && { 'Source digest':transfer.revision, 'Queued UTC':utc(transfer.queued),
        'Red → Blue':`${transfer.producer} → ${transfer.consumers.join(', ') || (transfer.closed === undefined ? 'queued' : 'no dispatch')}` }),
      ...(w.decision === 'retain' && row && { 'Wave result':evaluation(row), 'Patch digest':row.candidate ?? unavailable }),
    };
  }
  if (agent.kind === 'arbiter') return {
    'Agent ID':unavailable, Parent:'Independent', Assignment:'Acceptance review',
    Strategy:unavailable, Duration:unavailable, 'Model usage':unavailable, Verdict:'Unavailable · no Arbiter receipt in portfolio telemetry',
  };
  const { active, last, team } = frame;
  const wave = active ?? last;
  const jobs = team && role ? currentWorkers(frame,role) : undefined;
  const strategy = role ? active?.plan[role] ?? last?.[role] : wave?.policy;
  const scope = wave ? `${wave.scenario} / ${wave.policy}` : unavailable;
  return {
    'Agent ID':unavailable, Parent:role ? 'Omega Coordinator' : 'None · root', 'Run ID':view.run.id,
    ...(frame.pipeline ? { Assignment:`${frame.pipeline.pending.length} open trials`,
      Backlog:`${frame.pipeline.backlog} queued · ${frame.pipeline.outstanding}/${frame.pipeline.capacity} outstanding`,
      ...(role && { Dispatched:`${frame.pipeline.utilization[role]}/${team!.limits[role]}` }) } : { [active ? 'Assignment' : 'Last scope']:scope }),
    Strategy:(jobs ? [...new Set(jobs.map(job => job.strategy))].join(', ') : strategy) || unavailable,
    [role ? 'Duration' : 'Run elapsed']:role ? unavailable : clock(frame.elapsed),
    'Usage (closed)':usage(frame,role),
    ...(role !== 'blue' && { Discoveries:`${frame.defects} ${team ? 'credited' : 'reproduced'}` }),
    ...(role !== 'red' && { Repairs:`${frame.repairs} retained locally`, 'Last evaluation':evaluation(last) }),
  };
}

function recent({ frame,run }:View, agent:Agent) {
  if (agent.worker) return workerEvents(agent.worker).reverse();
  if (agent.kind === 'arbiter') return [];
  if (agent.role && frame.team) {
    return frame.team.workers.filter(w => w.role === agent.role).flatMap(w => workerEvents(w).map(e => ({
      at:e.at,text:`${w.id} · ${e.text}`,
    }))).reverse().sort((a,b) => b.at-a.at).slice(0,6);
  }
  const events = frame.history.map(row => {
    const result = row.reproduced ? 'Reproduced' : 'Not confirmed';
    const detail = agent.role === 'red' ? `${row.red} · ${result}` : evaluation(row);
    return { at:row.finished, text:`${row.scenario} / ${row.policy} · ${detail}` };
  });
  if (!agent.role) events.unshift({ at:run.started,text:'Portfolio opened' });
  return events.reverse().slice(0,6);
}

export function Inspector({ agent,view,close,actions }:{ agent:Agent; view:View; close:() => void; actions?:React.ReactNode }) {
  const dismiss = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    dismiss.current?.focus({ preventScroll:true });
    return () => { if (previous instanceof HTMLElement) previous.focus({ preventScroll:true }); };
  },[]);
  useEffect(() => {
    const escape = (e:KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown',escape);
    return () => document.removeEventListener('keydown',escape);
  },[close]);
  const entries = recent(view,agent);
  const fields = { ...details(agent,view), Model:unavailable, Reasoning:unavailable };
  return <aside className={`inspector ${agent.role ?? ''}`} aria-label="Agent inspector">
    <div className="inspector-bar">Agent inspector<button ref={dismiss} onClick={close} aria-label="Close inspector"><X size={16}/></button></div>
    <div className="inspector-body">
      <small>{view.offline || view.stale ? 'Last known · ' : ''}{agent.status}</small><h3>{agent.title}</h3>
      {actions}
      <dl>{Object.entries(fields).map(([key,value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
      <small>Recent activity</small>
      <ul>{entries.map(({ at,text }) => <li key={`${at}:${text}`}><time>{utc(at)} UTC</time>{text}</li>)}</ul>
      {!entries.length && 'No activity recorded'}
    </div>
  </aside>;
}
