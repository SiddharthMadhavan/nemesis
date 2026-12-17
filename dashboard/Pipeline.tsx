import { ChevronDown } from 'lucide-react';
import type { Frame } from './playback.js';
import { pad, utc } from './playback.js';

// Use the same assignment key on both ends of a handoff, even when the
// producer has long since retired. Worker suffixes alone repeat across trials.
export function callSign(id:string) {
  const [scenario,policy,trial,worker] = id.split('-').slice(-4);
  return `${policy[0].toUpperCase()}${scenario}.${trial}${worker.startsWith('b') ? `:${worker[1]}` : ''}`;
}

export function Pipeline({ frame }:{ frame:Frame }) {
  const { pipeline,team } = frame;
  if (!pipeline || !team) return null;
  const { pending,transfers,backlog,capacity,outstanding,utilization } = pipeline;
  const open = transfers.filter(t => t.closed === undefined);
  const latest = transfers.at(-1);
  const workers = team.workers.filter(w => w.retired === undefined);
  return <details className="pipeline">
    <summary>
      <b className="red">Red {utilization.red}/{team.limits.red}</b>
      <b className="blue">Blue {utilization.blue}/{team.limits.blue}</b>
      <span>{pending.length} open</span><span>{backlog} queued</span>
      <span>{outstanding}/{capacity} outstanding</span>
      {latest && <span className="handoff">Last finding · <b className="red">{callSign(latest.producer)}</b> → <b className="blue">
        {latest.consumers.map(callSign).join(', ') || (latest.closed === undefined ? 'queued' : 'closed without dispatch')}</b></span>}
      <ChevronDown size={15}/>
    </summary>
    <div className="manifest">
      <small>Open assignments · dispatched / role limit · {workers.filter(w => w.finished !== undefined).length} awaiting retirement</small>
      {pending.map(t => <div key={t.trialId}>
        <b>{t.scenario} / {t.policy} · case {pad(t.index+1)}</b> <code>{t.trialId}</code>
        {workers.filter(w => w.trialId === t.trialId).map(w => <span className={w.role} key={w.id}>
          {w.id} · {w.strategy} · {w.finished !== undefined ? 'finished' : w.dispatched !== undefined ? 'dispatched' : 'spawned'}
        </span>)}
      </div>)}
      {!pending.length && <div>No open assignments</div>}
      <small>Red → Blue transfers · outstanding and most recent closure · all receipts in Events</small>
      {[...open,...transfers.filter(t => t.closed !== undefined).sort((a,b) => b.closed!-a.closed!).slice(0,1)].map(t => <div key={t.producer}>
        <time>{utc(t.queued)} UTC</time> <code title={t.revision}>source {t.revision.slice(0,12)}</code>
        <span className="red">{t.producer}</span> → <span className="blue">{t.consumers.join(', ') || (t.closed === undefined ? 'Queued for Blue' : 'No Blue dispatch')}</span>
        {t.closed !== undefined && <span>Closed {utc(t.closed)} UTC</span>}
      </div>)}
      {!latest && <div>No confirmed transfers recorded</div>}
    </div>
  </details>;
}
