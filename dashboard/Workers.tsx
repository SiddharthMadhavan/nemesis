import { useState } from 'react';
import type { WorkerRecord } from '../src/team-telemetry.js';
import type { View } from './instruments.js';
import { clock, pad, utc, type Frame } from './playback.js';

type Role = WorkerRecord['role'];
export function currentWorkers(frame:Frame,role:Role) {
  const wave = (frame.active ?? frame.last)?.trialId;
  return frame.team?.workers.filter(w => w.role === role &&
    (frame.pipeline ? w.retired === undefined : w.trialId === wave)) ?? [];
}

export function transmitting({ frame, run, stale, offline, playing }:View, worker:WorkerRecord) {
  return !offline && !stale && (frame.status === 'running' || (frame.status === 'playback' && playing === true)) &&
    (frame.pipeline ? frame.pipeline.pending.some(t => t.trialId === worker.trialId) : frame.active?.trialId === worker.trialId) &&
    worker.dispatched !== undefined && worker.dispatched <= run.started + frame.elapsed &&
    worker.finished === undefined && worker.retired === undefined && !worker.outcome;
}

function result(w:WorkerRecord) {
  const fields:string[] = [w.outcome ?? 'finished'];
  if (w.gain !== undefined) fields.push(`+${w.gain} checks`);
  return fields.join(' · ');
}

function retirement(w:WorkerRecord) {
  const decision = w.decision === 'retain' ? 'winner · retained locally' : w.decision?.replace('-', ' ');
  return decision ? `Retired · ${decision}` : 'Retired';
}

export function workerEvents(w:WorkerRecord) {
  const events = [{ at:w.spawned, text:`Spawned · ${w.reason} · ${w.strategy} · ${w.module} / case ${pad(w.index+1)}` }];
  if (w.dispatched !== undefined) events.push({ at:w.dispatched, text:'Dispatched' });
  if (w.finished !== undefined) events.push({ at:w.finished, text:`Finished · ${result(w)}` });
  if (w.retired !== undefined) events.push({ at:w.retired, text:retirement(w) });
  return events;
}

export function workerDuration(view:View,w:WorkerRecord) {
  const end = w.finished ?? w.retired ?? view.run.started + view.frame.elapsed;
  const ms = w.dispatched === undefined ? undefined : Math.max(0,Math.floor(end - w.dispatched));
  return `${w.finished === undefined ? 'Since dispatch' : 'Duration'} · ${ms === undefined ? 'Unavailable' : `${clock(ms)}.${String(ms % 1000).padStart(3,'0')}`}`;
}

function WorkerLog({ worker:w, view }:{ worker:WorkerRecord; view:View }) {
  return <div className="worker-log">
    <code>{w.id}</code>
    {workerEvents(w).map(e => <div key={e.text}><time>{utc(e.at)} UTC</time> {e.text}</div>)}
    <div>{workerDuration(view,w)}</div>
  </div>;
}

function WorkerNode({ worker:w, view }:{ worker:WorkerRecord; view:View }) {
  const flow = transmitting(view,w);
  const status = w.finished !== undefined ? result(w) : w.dispatched === undefined ? 'spawned' : 'dispatched';
  return <details className="worker-node">
    <summary title={w.id} aria-label={`Activity log for ${w.id}`}>
      <svg aria-hidden="true" className="worker-link" viewBox="0 0 28 12" stroke="currentColor">
        <path d="M0 6H24" opacity=".4"/>
        {flow && <path d="M0 6H24" strokeDasharray="4 3" strokeWidth="2" className="flow"/>}
        <circle cx="23" cy="6" r="3" fill={flow ? 'currentColor' : 'var(--panel)'}/>
      </svg>
      <b>{view.frame.pipeline ? w.id : w.id.slice(w.trialId.length+1)} / {w.strategy}</b><span>{w.module} · case {pad(w.index+1)}</span>
      <span className="worker-status">{w.reason} → {status}{w.retired !== undefined && ` · ${retirement(w)}`}</span>
    </summary>
    <WorkerLog view={view} worker={w}/>
  </details>;
}

export function Workers({ view, role }:{ view:View; role:Role }) {
  const [selection,select] = useState('');
  const { frame } = view;
  if (!frame.team) return null;
  const workers = frame.team.workers.filter(w => w.role === role);
  const current = currentWorkers(frame,role);
  const retired = workers.filter(w => w.retired !== undefined).sort((a,b) => (b.retired ?? 0) - (a.retired ?? 0));
  const selected = retired.find(w => w.id === selection);
  return <section className={`workers ${role}`} aria-label={`${role} workers`}>
    <div className="pair"><b>{role} / {frame.pipeline ? 'open assignments' : `${frame.active ? 'current' : 'last'} wave`}</b>
      <span>{frame.pipeline ? `${frame.pipeline.utilization[role]} dispatched` : `${current.length} assigned`} · cap {frame.team.limits[role]}</span></div>
    {current.map(w => <WorkerNode key={w.id} worker={w} view={view}/>)}
    {!current.length && <small>No assignments recorded</small>}
    {!!retired.length && <select aria-label={`${role} retired worker logs`} value={selected?.id ?? ''} onChange={event => select(event.target.value)}>
      <option value="">Retired logs ({retired.length})</option>
      {retired.map(w => <option value={w.id} key={w.id}>{w.id} · {w.outcome ?? 'retired'}</option>)}
    </select>}
    {selected && <WorkerLog view={view} worker={selected}/>}
  </section>;
}
