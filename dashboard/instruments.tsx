import { useState, type ReactNode } from 'react';
import { Bug, ChevronDown, Cpu, ListFilter, ShieldCheck, Terminal, TriangleAlert, Wrench, type LucideIcon } from 'lucide-react';
import { AgentGraph } from './AgentGraph.js';
import { historicalDraft, pad, startOf, utc, type Frame } from './playback.js';
import type { Run } from './schema.js';
import { workerEvents } from './Workers.js';
import { Pipeline } from './Pipeline.js';

export type View = { run:Run; frame:Frame; stale:boolean; offline:boolean; demo:boolean; playing?:boolean; seekRevision?:number };
export function Panel({ title, icon:Icon, extra, children, styleName = '' }:{ title:string; icon:LucideIcon; extra?:ReactNode; children:ReactNode; styleName?:string }) {
  return <section className={`panel ${styleName}`}><header><Icon size={18}/><h2>{title}</h2><span className="rule"/>{extra}</header>{children}</section>;
}
export function Meter({ value, max=16 }:{ value:number; max?:number }) {
  return <div className="meter" aria-hidden="true">{Array.from({ length:max },(_,i) => <i key={i} className={i < value ? 'lit' : ''}/>)}</div>;
}
export function Metric({ label, value, tint='', icon:Icon }:{ label:string; value:ReactNode; tint?:string; icon?:LucideIcon }) {
  return <div className={`metric ${tint}`}>{Icon && <Icon size={25}/>}<div><small>{label}</small><strong>{value}</strong></div></div>;
}
export function Stats({ frame:f }:{ frame:Frame }) {
  return <div className="stats"><Metric icon={Bug} tint="red" label={f.team ? 'Unique findings' : 'Defects reproduced'} value={pad(f.defects)}/>
    <Metric icon={Wrench} tint="blue" label={f.team ? 'Retained repairs' : 'Verified repairs'} value={pad(f.repairs)}/>
    <Metric icon={TriangleAlert} tint={f.regressions ? 'red' : 'green'} label="Regressions" value={pad(f.regressions)}/></div>;
}

export function stateLabel({ frame:f, offline, stale }:View) {
  if (offline) return 'Disconnected';
  if (stale) return 'Last dispatch';
  if (f.pipeline && f.status === 'running') return 'Pipeline open';
  if ((f.active || f.pipeline?.pending.length) && f.status === 'playback') return 'Replay';
  if (f.active) return f.team ? 'Wave open' : 'Dispatched';
  if (f.status === 'human-review') return 'Review';
  return f.status === 'playback' ? 'Standby' : 'Stand down';
}
export function Topology({ view, omega=false }:{ view:View; omega?:boolean }) {
  return <section className="panel topology">
    <AgentGraph view={view}/>
    <Pipeline frame={view.frame}/>
    {!omega && <Stats frame={view.frame}/>}
  </section>;
}

export function eventsFor({ run, frame }:View) {
  const events = [{ at:run.started, source:'Omega', text:`Portfolio opened · ${run.mode} / ${run.rehearsal ? 'rehearsal' : 'shift'}` }];
  for (const t of frame.history) {
    const scope = `${t.scenario} / ${t.policy}`;
    if (frame.team) {
      events.push({ at:t.finished, source:'Omega', text:`${scope} · wave closed · ${t.improved ? 'patch retained' : 'no gain retained'} · ${t.before} → ${t.after} / 16` });
    } else {
      events.push({ at:startOf(t), source:'Omega', text:`${scope} · case ${pad(t.index + 1)} · ${t.red} → ${t.blue}` },
        { at:t.finished, source:'Red', text:`${scope} · ${t.reproduced ? 'defect reproduced twice' : t.falsePositive ? 'baseline probe passed' : 'not reproduced'}` });
      if (t.reproduced) events.push({ at:t.finished, source:'Blue', text:`${scope} · ${t.improved ? 'patch retained' : 'no gain retained'} · ${t.before} → ${t.after} / 16` });
    }
    if (t.regressions || t.suiteFailure || t.review) events.push({ at:t.finished, source:'Quality', text:`${scope} · ${t.regressions} lost checks${t.suiteFailure ? ' · suite failure' : ''}${t.review ? ' · review' : ''}` });
  }
  const active = frame.active;
  for (const w of frame.team?.workers ?? []) {
    for (const e of workerEvents(w)) events.push({ at:e.at, source:w.role === 'red' ? 'Red' : 'Blue', text:`${w.id} · ${e.text}` });
  }
  if (active && !frame.team) events.push({ at:frame.status === 'playback' ? startOf(run.history[frame.history.length]) : run.started + run.elapsedMs,
    source:'Omega', text:`${active.scenario} / ${active.policy} · plan dispatched · ${active.plan.red} → ${active.plan.blue}` });
  if (frame.pipeline) {
    const workers = new Map(frame.team?.workers.map(w => [w.id,w]));
    for (const t of frame.pipeline.transfers) {
      events.push({ at:t.queued, source:'Red', text:`${t.producer} · finding queued · source ${t.revision.slice(0,12)}` });
      for (const id of t.consumers) {
        events.push({ at:workers.get(id)!.dispatched!, source:'Blue', text:`Transfer · ${t.producer} → ${id} · source ${t.revision.slice(0,12)}` });
      }
      if (t.closed !== undefined) events.push({ at:t.closed, source:'Omega', text:`${t.producer} · transfer closed · ${t.consumers.length} Blue dispatches` });
    }
  }
  if (frame.status !== 'running' && frame.status !== 'playback') events.push({ at:run.started + frame.elapsed, source:'Omega', text:`Portfolio closed · ${frame.status} · ${frame.history.length} ${frame.team ? 'waves' : 'trials'} recorded` });
  return events.reverse().sort((a,b) => b.at-a.at);
}
export function FeedPanel({ view }:{ view:View }) {
  const [filter, setFilter] = useState('All');
  const events = eventsFor(view).filter(e => filter === 'All' || filter === e.source);
  const select = <label className="filter"><ListFilter size={14}/><select value={filter} aria-label="Filter events" onChange={e => setFilter(e.target.value)}>
    {['All','Red','Blue','Omega','Quality'].map(s => <option key={s} value={s}>{s} events</option>)}</select><ChevronDown size={13}/></label>;
  const latest = events[0];
  return <details className="ticker"><summary><Terminal size={17}/><b>Events · {events.length}</b>
    {latest && <><time>{utc(latest.at)} UTC</time><span className={latest.source.toLowerCase()}>{latest.source}</span></>}
    <span>{latest?.text ?? 'No matching events'}</span><ChevronDown size={18}/></summary>
    <Panel title="Event feed" icon={Terminal} extra={select} styleName="feed">
    <div className="log" role="region" aria-label="Recorded events">{events.map((e,i) => <div className="event" key={`${e.at}-${i}`}>
      <time>{utc(e.at)} UTC</time><b className={e.source.toLowerCase()}>{e.source === 'Omega' && <Cpu size={12}/>} {e.source}</b><span>{e.text}</span>
    </div>)}{!events.length && <p>No matching events at this point.</p>}</div>
  </Panel></details>;
}

export function Gate({ run, frame }:View) {
  return <div className="gate"><ShieldCheck size={32}/><div><small>SonarQube gate</small><h3>{run.cloud.replace('-', ' ')}</h3></div>
    {historicalDraft(run,frame) && <span className="red">Draft #1<br/>Gate error</span>}</div>;
}
