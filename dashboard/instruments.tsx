import { useState, type ReactNode } from 'react';
import { Activity, ArrowRight, Bug, ChevronDown, Cpu, Crosshair, ListFilter, ShieldCheck, Terminal, Timer as Watch, TriangleAlert, Wrench, type LucideIcon } from 'lucide-react';
import { Globe, Timer, Unit } from './Art.js';
import { historicalDraft, pad, startOf, utc, type Frame } from './playback.js';
import type { Run } from './schema.js';
import { transmitting, workerEvents, Workers } from './Workers.js';

export type View = { run:Run; frame:Frame; stale:boolean; offline:boolean; demo:boolean; playing?:boolean };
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
  if (f.active && f.status === 'playback') return 'Replay';
  if (f.active) return f.team ? 'Wave open' : 'Dispatched';
  if (f.status === 'human-review') return 'Review';
  return f.status === 'playback' ? 'Standby' : 'Stand down';
}
function Manager({ view, red }:{ view:View; red:boolean }) {
  const { active, last, team } = view.frame;
  const role = red ? 'red' : 'blue';
  return <div className={`agent ${role}`}>
    <span className="unit-code">{red ? 'R–01' : 'B–02'} / {red ? 'Discovery' : 'Repair'}</span>
    <Unit red={red}/><h3>{red ? 'Red' : 'Blue'} Shift Manager</h3>
    <b>{team ? `Cap / ${team.limits[role]}` : active?.plan[role] ?? last?.[role] ?? '—'}</b><span className="state"><i/>{stateLabel(view)}</span>
  </div>;
}
export function Topology({ view, omega=false }:{ view:View; omega?:boolean }) {
  return <Panel title={omega ? 'Worker topology' : 'Mission topology'} icon={Crosshair} extra={<span className="tag">Ω &nbsp; Omega core</span>} styleName="topology">
    <div className="plot">
      <svg className="links" viewBox="0 0 800 320" preserveAspectRatio="none" aria-hidden="true">
        {['red','blue'].map((color,i) => <g key={color} className={color} transform={i ? 'translate(800 0) scale(-1 1)' : ''} fill="none" stroke="currentColor">
          <path d="M151 116H206L255 165H330M180 116V86L200 66H280M196 135H214L242 163V201L260 219H296" strokeOpacity=".5"/>
          {view.frame.team?.workers.some(w => w.role === color && transmitting(view,w)) &&
            <path d="M151 116H206L255 165H330" strokeDasharray="12 9" strokeWidth="2" className="flow"/>}
          <circle cx="205" cy="116" r="4"/><path d="M195 86h42M202 91h34M220 96h16"/>
        </g>)}
      </svg>
      <Manager view={view} red/><div className="world"><Globe/><span>Ω &nbsp; Coordinator</span></div><Manager view={view} red={false}/>
    </div>
    {view.frame.team && <div className="worker-grid"><Workers view={view} role="red"/><Workers view={view} role="blue"/></div>}
    {!omega && <Stats frame={view.frame}/>}
  </Panel>;
}

export function ShiftClock({ frame, run } :View) {
  const percent = Math.min(100,100 * frame.elapsed / (run.deadline - run.started));
  return <Panel title="Shift elapsed" icon={Watch} extra={<span className="tag">{percent.toFixed(1)}% &nbsp; / &nbsp; 6H</span>} styleName="timer">
    <div className="padded"><Timer ms={frame.elapsed}/><Meter value={Math.floor(percent * .6)} max={60}/>
      <div className="scale"><span>00:00</span><span>03:00</span><span>06:00</span></div></div>
  </Panel>;
}
export function Correctness({ frame:{ arm, active, team } }:View) {
  return <Panel title="Correctness" icon={Activity} extra={<span className="tag">Public checks</span>} styleName="score">
    {arm ? <div className="padded"><div className="score-meta"><b>{arm.scenario} / {arm.policy}</b><span>{team ? 'Wave' : 'Trial'} {pad(arm.trials + Number(!!active))}</span></div>
      <div className="scores"><span><small>Initial</small>{arm.initial}<em>/16</em></span><ArrowRight/>
        <span className="green"><small>Current</small>{arm.passed}<em>/16</em></span>
        <b className="green">+{arm.passed - arm.initial}</b></div><div className="green"><Meter value={arm.passed}/></div></div>
      : <p>No benchmark baseline recorded.</p>}
  </Panel>;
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
  if (!active && frame.status !== 'playback') events.push({ at:run.started + frame.elapsed, source:'Omega', text:`Portfolio closed · ${frame.status} · ${frame.history.length} ${frame.team ? 'waves' : 'trials'} recorded` });
  return events.reverse().sort((a,b) => b.at-a.at);
}
export function FeedPanel({ view }:{ view:View }) {
  const [filter, setFilter] = useState('All');
  const events = eventsFor(view).filter(e => filter === 'All' || filter === e.source);
  const select = <label className="filter"><ListFilter size={14}/><select value={filter} aria-label="Filter events" onChange={e => setFilter(e.target.value)}>
    {['All','Red','Blue','Omega','Quality'].map(s => <option key={s} value={s}>{s} events</option>)}</select><ChevronDown size={13}/></label>;
  return <Panel title="Event feed" icon={Terminal} extra={select} styleName="feed">
    <div className="log" role="region" aria-label="Recorded events">{events.map((e,i) => <div className="event" key={`${e.at}-${i}`}>
      <time>{utc(e.at)} UTC</time><b className={e.source.toLowerCase()}>{e.source === 'Omega' && <Cpu size={12}/>} {e.source}</b><span>{e.text}</span>
    </div>)}{!events.length && <p>No matching events at this point.</p>}</div>
  </Panel>;
}

export function Gate({ run, frame }:View) {
  return <div className="gate"><ShieldCheck size={32}/><div><small>SonarQube gate</small><h3>{run.cloud.replace('-', ' ')}</h3></div>
    {historicalDraft(run,frame) && <span className="red">Draft #1<br/>Gate error</span>}</div>;
}
