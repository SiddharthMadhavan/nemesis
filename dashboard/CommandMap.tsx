import { useEffect, useState } from 'react';
import { Maximize2, Minus, Pin, PinOff, Plus, RotateCcw } from 'lucide-react';
import { useSurface } from './AgentGraph.js';
import { Inspector } from './Inspector.js';
import { MapNode, Preview, Wire } from './MapNodes.js';
import { archive, focusCamera, framing, keepVisible, mapFrame, orientation, parentId, positioned, screen,
  shortName, tint, type Folds } from './map.js';
import { useForces, useReducedMotion, useSignals } from './mapMotion.js';
import { divisions, fit, zoomAt, type Agent, type Camera, type Point } from './network.js';
import type { View } from './instruments.js';

function useMap(view:View) {
  const [size,resize] = useState({ width:1280,height:640 });
  const [viewport,move] = useState<Camera>();
  const [pins,pin] = useState(new Map<string,Point>());
  const [folded,fold] = useState<Folds>({});
  const [selection,inspect] = useState('');
  const [hovered,hover] = useState('');
  const reduced = useReducedMotion();
  const { visible,active,signature } = mapFrame(view,folded);
  const { portrait,home,top,height,width,panel } = framing(size);
  const base = viewport ?? home;
  const selected = visible.find(n => n.id === selection);
  const record = selected ?? archive(view,selection);
  const positions = useForces(visible,signature,pins,selected?.id ?? '',size,base.zoom,reduced);
  const nodes = positioned(visible,positions,portrait);
  const anchor = nodes.find(n => n.id === selected?.id);
  const camera = focusCamera(base,anchor,size);
  const burst = useSignals(view,positions,portrait,reduced);
  const locate = (id:string,p:Point) => pin(old => new Map(old).set(id,orientation(p,portrait)));
  const surface = useSurface(nodes,camera,move,locate);
  useEffect(() => {
    let previousWidth = 0;
    const observer = new ResizeObserver(([entry]) => {
      const { width,height } = entry.contentRect;
      if (width < 60 || height < 60) return;
      if (previousWidth !== width) move(undefined);
      previousWidth = width;
      resize({ width,height });
    });
    observer.observe(surface.current!);
    return () => observer.disconnect();
  },[surface]);
  useEffect(() => {
    if (!selection) return;
    const dismiss = (e:Event) => {
      if (e.target instanceof Element && !e.target.closest('.map-card,[data-agent],.map-tools,.archives')) inspect('');
    };
    document.addEventListener('click',dismiss);
    return () => document.removeEventListener('click',dismiss);
  },[selection]);
  useEffect(() => { if (!record && selection) inspect(''); },[record,selection]);
  function reset() {
    pin(new Map());
    fold({});
    inspect('');
    move(undefined);
  }
  function fitAll() {
    const fitted = fit(nodes,width,height);
    move({ ...fitted,x:fitted.x+(size.width-width)/2,y:fitted.y+top });
  }
  function togglePin(n:Agent) {
    if (!pins.has(n.id)) return locate(n.id,n);
    const next = new Map(pins);
    next.delete(n.id);
    pin(next);
  }
  const zoom = (factor:number) => move(zoomAt(camera,home,factor));
  const peek = !record && nodes.find(n => n.id === hovered);
  return { size,panel,pins,folded,fold,record,anchor,inspect,hover,peek,camera,burst,active,nodes,surface,
    togglePin,reset,fitAll,zoom,home };
}

type MapState = ReturnType<typeof useMap>;
function Tools({ map,view }:{ map:MapState; view:View }) {
  const workers = view.frame.team?.workers ?? [];
  return <>
    <div className="map-tools">
      <button aria-label="Zoom out" title="Zoom out" onClick={() => map.zoom(.8)}><Minus/></button>
      <output aria-label="Graph zoom">{Math.round(map.camera.zoom*100)}%</output>
      <button aria-label="Zoom in" title="Zoom in" onClick={() => map.zoom(1.25)}><Plus/></button>
      <button aria-label="Fit to view" title="Fit to view" onClick={map.fitAll}><Maximize2/></button>
      <button aria-label="Reset layout" title="Reset layout and release pins" onClick={map.reset}><RotateCcw/></button>
    </div>
    <div className="archives">{divisions.map(role => {
      const logs = workers.filter(w => w.role === role && w.retired !== undefined);
      return logs.length ? <label key={role} className={role}>{role}
        <select aria-label={`${role} retired worker logs`} value={logs.find(w => w.id === map.record?.id)?.id ?? ''}
          onChange={e => map.inspect(e.target.value)}>
          <option value="">Retired logs ({logs.length})</option>
          {logs.map(w => <option key={w.id} value={w.id}>{w.id} · {w.outcome}</option>)}
        </select></label> : null;
    })}</div>
  </>;
}

function Expansion({ map,view }:{ map:MapState; view:View }) {
  const { anchor,record,camera,home,panel,peek,size } = map;
  if (peek) {
    const p = screen(peek,camera);
    const offset = (peek.width*camera.zoom/2+147)*(p.x > home.x ? -1 : 1);
    const at = keepVisible({ x:p.x+offset,y:p.y },{ width:256,height:164 },size);
    return <div className="map-peek" style={{ left:at.x,top:at.y }}><Preview agent={peek} view={view}/></div>;
  }
  if (!record) return null;
  const at = anchor ? screen(anchor,camera) : home;
  const pinned = map.pins.has(record.id);
  const role = record.kind === 'manager' ? record.role : undefined;
  const actions = anchor && <div className="node-actions">
    <button onClick={() => map.togglePin(anchor)}>{pinned ? <PinOff/> : <Pin/>}{pinned ? 'Release' : 'Pin'}</button>
    {role && view.frame.team && <button aria-expanded={!map.folded[role]} onClick={() => map.fold(old => ({ ...old,[role]:!old[role] }))}>
      {map.folded[role] ? 'Expand' : 'Collapse'} {role} division</button>}
  </div>;
  return <div className={`map-card ${tint(record)}`} key={record.id} style={{ left:at.x,top:at.y,...panel }}>
    <Inspector agent={record} view={view} close={() => map.inspect('')} actions={actions}/>
  </div>;
}

export function CommandMap({ view }:{ view:View }) {
  const map = useMap(view);
  const { nodes,burst,camera,active,anchor } = map;
  const targets = [...nodes,...burst.departed];
  const byId = new Map(nodes.map(n => [n.id,n]));
  const activity = (n:Agent) => burst.events.filter(e => e.target === n.id && e.kind !== 'retire');
  const spacing = Math.max(18,48*camera.zoom);
  return <div className="command-map">
    <div className="map-surface" ref={map.surface} role="group" aria-label="Read-only agent network"
      style={{ backgroundPosition:`${camera.x}px ${camera.y}px`,backgroundSize:`${spacing}px ${spacing}px` }}>
      <div className="scene" style={{ transform:`translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})` }}>
        <svg className="circuits" aria-hidden="true" width="1" height="1">
          {targets.filter(n => n.kind !== 'omega').map(n => <Wire key={n.id} from={byId.get(parentId(n))!}
            to={n} active={active.has(n.id)} selected={anchor} events={activity(n)}/>)}
        </svg>
        {nodes.map(n => <MapNode key={n.id} view={view} agent={n} active={active.has(n.id)} pinned={map.pins.has(n.id)}
          preview={!!map.peek && map.peek.id === n.id} hover={map.hover} inspect={map.inspect} selected={anchor} events={activity(n)}/>)}
        {burst.departed.map(n => <span key={n.id} className={`departed ${tint(n)}`} aria-hidden="true"
          style={{ left:n.x,top:n.y }}>{shortName(n)}</span>)}
      </div>
      <Expansion map={map} view={view}/>
    </div>
    <Tools map={map} view={view}/>
  </div>;
}
