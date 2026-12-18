import { Pin } from 'lucide-react';
import { workerDuration } from './Workers.js';
import { details } from './Inspector.js';
import { adjacent, parentId, shortName, tint } from './map.js';
import type { Agent } from './network.js';
import type { Signal } from './signals.js';
import type { View } from './instruments.js';

export function Preview({ agent,view }:{ agent:Agent; view:View }) {
  const fields = details(agent,view);
  return <div className={`peek ${tint(agent)}`} role="tooltip" id="agent-preview">
    <h3>{agent.worker ? `${agent.worker.role} worker · ${agent.title}` : agent.title}</h3>
    <b>{agent.status}</b>
    <dl><dt>{fields['Last scope'] ? 'Last scope' : 'Assignment'}</dt><dd>{fields.Assignment ?? fields['Last scope']}</dd>
      <dt>Strategy</dt><dd>{fields.Strategy}</dd>
      <dt>{fields.Timing ? 'Timing' : 'Duration'}</dt><dd>{fields.Timing ?? fields.Duration ?? fields['Run elapsed']}</dd></dl>
  </div>;
}

function Ring({ active }:{ active:boolean }) {
  return <svg className="activity" viewBox="0 0 100 100" aria-hidden="true">
    <circle cx="50" cy="50" r="48"/>
    <circle cx="50" cy="50" r="43" pathLength="100" strokeDasharray={active ? '100' : '1 3'}/>
  </svg>;
}

type NodeProps = {
  agent:Agent; view:View; selected?:Agent; active:boolean; pinned:boolean; preview:boolean;
  hover:(id:string) => void; inspect:(id:string) => void; events:Signal[];
};
export function MapNode({ agent:n,view,selected,active,pinned,preview,hover,inspect,events }:NodeProps) {
  const open = selected?.id === n.id;
  const label = n.worker ? `Activity log for ${n.id}` : `Inspect ${n.title}`;
  const role = n.role === 'red' ? 'Discovery' : 'Repair';
  return <button className={`map-node ${n.kind} ${tint(n)}${active ? ' busy' : ''}${adjacent(selected,n) ? '' : ' dim'}`}
    data-agent={n.id} aria-label={label} aria-pressed={open} aria-description={n.worker ? workerDuration(view,n.worker) : n.status} aria-describedby={preview ? 'agent-preview' : undefined}
    onPointerEnter={() => hover(n.id)} onPointerLeave={() => hover('')} onFocus={() => hover(n.id)} onBlur={() => hover('')}
    onPointerDown={() => hover('')} onClick={() => inspect(n.id)}
    style={{ width:n.width,height:n.height,transform:`translate(${n.x-n.width/2}px,${n.y-n.height/2}px)` }}>
    <Ring active={active}/><strong className={n.callSign ? 'call-sign' : undefined}>{shortName(n)}</strong>
    {n.kind === 'manager' && <small>{role}</small>}
    <span className="node-state"><i/>{n.status}</span>
    {pinned && <Pin className="pin" size={15} aria-label="Pinned"/>}
    {events.map(e => <span aria-hidden="true" key={e.key} className={`flash ${e.kind}`}/>)}
    {!n.worker && !!events.length && <span className="receipt-label">{[...new Set(events.map(e => e.label))].join(' · ')}</span>}
  </button>;
}

export function Wire({ from,to,active,selected,events }:{ from:Agent; to:Agent; active:boolean; selected?:Agent; events:Signal[] }) {
  const linked = selected && (selected.id === to.id || selected.id === parentId(to));
  const path = `M${from.x} ${from.y} L${to.x} ${to.y}`;
  return <g className={`${tint(to)} ${linked ? 'linked' : selected ? 'dim' : ''}`}>
    <path d={path} className={active ? 'flow' : 'link'} strokeDasharray={to.kind === 'arbiter' ? '3 6' : undefined}/>
    {events.map(e => <path key={e.key} d={path} className={`pulse ${e.kind}${e.reverse ? ' inbound' : ''}`} pathLength="100">
      <title>{e.label}</title></path>)}
  </g>;
}
