import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Cpu, Maximize2, Minus, Network, Plus, Radar, RotateCcw, Scale, Target, Wrench } from 'lucide-react';
import type { View } from './instruments.js';
import { arrivals, divisions, fit, network, wire, workerNode, zoomAt,
  type Agent, type Camera, type Circuit, type Division, type Point, type Positions } from './network.js';
import { Inspector } from './Inspector.js';
import { workerDuration } from './Workers.js';

function useReturns(view:View) {
  const previous = useRef(view);
  const [pulses,setPulses] = useState(new Set<string>());
  useEffect(() => {
    const ids = arrivals(previous.current,view);
    previous.current = view;
    if (ids.length) setPulses(old => new Set([...old,...ids]));
  },[view]);
  useEffect(() => {
    if (!pulses.size) return;
    const timeout = setTimeout(() => setPulses(new Set()),850);
    return () => clearTimeout(timeout);
  },[pulses]);
  return view.offline || view.stale || (!view.playing && view.frame.status === 'playback') ? new Set<string>() : pulses;
}

function Trace({ edge }:{ edge:Circuit }) {
  const d = wire(edge);
  const { to } = edge;
  return <g className={to.role ?? 'reference'} fill="none" stroke="currentColor">
    <path d={d} strokeWidth="2" opacity=".6"/>
    {edge.dispatch && <path d={d} strokeWidth="3" strokeDasharray="10 11" className="flow"/>}
    {edge.result && <path d={d} pathLength="100" strokeWidth="4" strokeDasharray="12 100" className="return-signal"/>}
  </g>;
}

const glyphs = { omega:Cpu, manager:Radar, worker:Target, arbiter:Scale };
function Vertex({ node, inspect, toggle, collapsed, selected, view }:{ node:Agent; inspect:() => void; toggle?:() => void;
  collapsed:boolean; selected:boolean; view:View }) {
  const { id, title, kind, status, width, height, role, worker } = node;
  const Icon = role === 'blue' && kind === 'manager' ? Wrench : glyphs[kind];
  const detail = worker ? `${worker.strategy} · ${worker.reason}` : status;
  const tooltip = `${title} · ${status}${worker ? ` · ${detail}` : ''}`;
  return <div className={`vertex ${kind} ${role ?? ''} ${selected ? 'selected' : ''}`}
    style={{ width, height, left:node.x-width/2, top:node.y-height/2 }}>
    <button className="node-face" data-agent={id} onClick={inspect} aria-pressed={selected}
      aria-label={worker ? `Activity log for ${id}` : `Inspect ${title}`} title={tooltip}>
      <span className="insignia"><Icon size={kind === 'worker' ? 18 : 26}/></span>
      <span className="node-label"><b>{title}</b><span><i/>{status}</span></span>
      {worker && <span className="sr-text">{workerDuration(view,worker)}</span>}
    </button>
    {toggle && <button className="fold" onClick={toggle} aria-expanded={!collapsed}
      aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${role} division`}>{collapsed ? <Plus size={15}/> : <Minus size={15}/>}</button>}
  </div>;
}

type Drag = { pointer:number; start:Point; origin:Point; id?:string; camera:Camera; moved:boolean };
export function useSurface(nodes:Agent[], camera:Camera, move:(p:Camera) => void, locate:(id:string,p:Point) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const current = useRef({ nodes,camera,move,locate });
  useLayoutEffect(() => { current.current = { nodes,camera,move,locate }; });
  useEffect(() => {
    const el = ref.current!;
    const listeners = new AbortController();
    const signal = listeners.signal;
    el.addEventListener('wheel',e => {
      if (e.target instanceof Element && e.target.closest('.inspector')) return;
      e.preventDefault();
      const { camera,move } = current.current;
      const box = el.getBoundingClientRect();
      move(zoomAt(camera,{ x:e.clientX-box.left, y:e.clientY-box.top },e.deltaY < 0 ? 1.12 : 1/1.12));
    },{ passive:false,signal });
    el.addEventListener('pointerdown',e => {
      if (!e.isPrimary || e.button !== 0 || !(e.target instanceof Element) || e.target.closest('.fold,.inspector')) return;
      const { nodes,camera } = current.current;
      const id = e.target.closest<HTMLElement>('[data-agent]')?.dataset.agent;
      const node = nodes.find(n => n.id === id);
      drag.current = { pointer:e.pointerId, start:{ x:e.clientX,y:e.clientY }, origin:node ?? camera, id:node?.id, camera, moved:false };
      if (!node) el.setPointerCapture(e.pointerId);
    },{ signal });
    el.addEventListener('pointermove',e => {
      const d = drag.current;
      if (!d || d.pointer !== e.pointerId || !e.buttons) return;
      const dx = e.clientX-d.start.x;
      const dy = e.clientY-d.start.y;
      if (!d.moved && Math.hypot(dx,dy) < 4) return;
      d.moved = true;
      el.setPointerCapture(e.pointerId);
      const { move,locate } = current.current;
      if (d.id) locate(d.id,{ x:d.origin.x+dx/d.camera.zoom,y:d.origin.y+dy/d.camera.zoom });
      else move({ ...d.camera, x:d.origin.x+dx,y:d.origin.y+dy });
    },{ signal });
    const finish = () => { drag.current = null; };
    el.addEventListener('pointerup',finish,{ signal });
    el.addEventListener('pointercancel',finish,{ signal });
    return () => listeners.abort();
  },[]);
  return ref;
}

export function AgentGraph({ view }:{ view:View }) {
  const [positions,setPositions] = useState<Positions>({});
  const [folded,fold] = useState<Partial<Record<Division,boolean>>>({});
  const [selected,inspect] = useState('');
  const [viewport,move] = useState<Camera>();
  const [size,resize] = useState({ width:870,height:375 });
  const signals = useReturns(view);
  const compact = size.width < 540;
  const { nodes,edges } = network(view,positions,folded,signals,compact);
  const team = view.frame.team;
  const archived = team?.workers.find(w => w.id === selected && w.retired !== undefined);
  const agent = nodes.find(n => n.id === selected) ?? (team && archived ? workerNode(archived,team.limits[archived.role]) : undefined);
  const camera = viewport ?? fit(nodes,size.width,size.height);
  const surface = useSurface(nodes,camera,move,(id,p) => {
    move(camera);
    setPositions(old => ({ ...old,[id]:p }));
  });
  useEffect(() => {
    let previousWidth = 0;
    const observer = new ResizeObserver(([entry]) => {
      const { width,height } = entry.contentRect;
      if (width <= 50 || height <= 50) return;
      // Docking the inspector changes the viewport, not the user's node positions.
      if (width !== previousWidth) move(undefined);
      previousWidth = width;
      resize({ width,height });
    });
    observer.observe(surface.current!);
    return () => observer.disconnect();
  },[surface]);
  const zoom = (factor:number) => move(zoomAt(camera,{ x:size.width/2,y:size.height/2 },factor));
  function reset() {
    setPositions({});
    fold({});
    move(undefined);
  }
  function toggle(role:Division) {
    fold(old => ({ ...old,[role]:!old[role] }));
    if (agent?.worker?.role === role) inspect('');
  }
  const slots = team ? Math.max(team.limits.red,team.limits.blue) : 0;
  return <div className={`agent-graph${compact ? ' compact' : ''}`}>
    <header className="map-tools">
      <Network size={18}/><h2>Agent network</h2>
      <span>{nodes.length} nodes · Read only</span>
      <button aria-label="Zoom out" title="Zoom out" onClick={() => zoom(.8)}><Minus/></button>
      <output aria-label="Graph zoom">{Math.round(camera.zoom*100)}%</output>
      <button aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1.25)}><Plus/></button>
      <button aria-label="Fit to view" title="Fit to view" onClick={() => move(undefined)}><Maximize2/>Fit</button>
      <button aria-label="Reset layout" title="Reset layout" onClick={reset}><RotateCcw/>Reset</button>
    </header>
    <div ref={surface} className="map-surface" role="group" aria-label="Read-only agent network" style={{
      minHeight:compact ? 212+slots*69 : undefined,
      backgroundPosition:`${camera.x}px ${camera.y}px`,backgroundSize:`${32*camera.zoom}px ${32*camera.zoom}px` }}>
      <div className="scene" style={{ transform:`translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})` }}>
        <svg aria-hidden="true" className="circuits" width="840" height="440">
          {edges.map(edge => <Trace key={edge.to.id} edge={edge}/>)}
        </svg>
        {nodes.map(node => {
          const role = node.role;
          return <Vertex key={node.id} node={node} selected={node.id === selected} view={view} inspect={() => inspect(node.id)}
            collapsed={!!role && !!folded[role]} toggle={node.kind === 'manager' && role && team ? () => toggle(role) : undefined}/>;
        })}
      </div>
    </div>
    <div className="map-strip"><span>Drag to arrange · Select to inspect</span>
      {!team && <span>Worker data unavailable</span>}
      {team && divisions.map(role => {
        const logs = team.workers.filter(w => w.role === role && w.retired !== undefined);
        return logs.length ? <label key={role} className={role}>{role}
          <select aria-label={`${role} retired worker logs`} value={logs.some(w => w.id === selected) ? selected : ''} onChange={e => inspect(e.target.value)}>
            <option value="">Retired logs ({logs.length})</option>
            {logs.map(w => <option key={w.id} value={w.id}>{w.id} · {w.outcome}</option>)}
          </select></label> : null;
      })}
    </div>
    {agent && <Inspector agent={agent} view={view} close={() => inspect('')}/>}
  </div>;
}
