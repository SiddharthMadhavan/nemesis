import type { WorkerRecord } from '../src/team-telemetry.js';
import type { View } from './instruments.js';
import { currentWorkers, transmitting } from './Workers.js';
import { callSign } from './Pipeline.js';

export type Point = { x:number; y:number };
export type Camera = Point & { zoom:number };
export type Positions = Record<string,Point>;
export type Division = WorkerRecord['role'];
export type Agent = Point & {
  id:string; title:string; status:string; width:number; height:number; callSign?:string;
  kind:'omega'|'arbiter'|'manager'|'worker'; role?:Division; worker?:WorkerRecord;
};
export type Circuit = { from:Agent; to:Agent; dispatch:boolean; result:boolean };
export const divisions = ['red','blue'] as const;
export const managerName = (role:Division) => role === 'red' ? 'Red Shift Manager' : 'Blue Shift Manager';
export const unavailable = 'Unavailable';

export function workerState(w:WorkerRecord) {
  if (w.retired !== undefined) return `Retired · ${w.outcome}`;
  return w.outcome ?? (w.dispatched === undefined ? 'Spawned' : 'Dispatched');
}

export function workerNode(w:WorkerRecord, cap:number, slot=Number(w.id.at(-1))):Agent {
  const origin = w.role === 'red' ? 190 : 650;
  const offset = cap === 1 ? 0 : (slot % 2 ? 91 : -91);
  return { id:w.id, kind:'worker', role:w.role, worker:w, width:166, height:62,
    x:origin + offset, y:300 + Math.floor(slot/2)*90,
    title:`${w.id.slice(-2)} / ${w.module}`, status:workerState(w) };
}

function divisionStatus({ frame,offline,stale }:View, role:Division, active:number, jobs:WorkerRecord[]) {
  if (offline || stale) return 'Last known';
  if (!frame.team) return frame.active?.plan[role] ?? frame.last?.[role] ?? 'No worker log';
  if (jobs.length && jobs.every(w => w.retired !== undefined)) return `${jobs.length} retired`;
  return `${active}/${frame.team.limits[role]} dispatched`;
}

function narrow(node:Agent,slot=Number(node.id.at(-1))):Agent {
  const x = node.role === 'red' ? 104 : 318;
  if (node.worker) return { ...node, x, y:260+slot*82 };
  if (node.role) return { ...node, width:196, x, y:158 };
  return { ...node, width:196, x:node.kind === 'omega' ? 104 : 318, y:45 };
}

export function network(view:View, positions:Positions, folded:Partial<Record<Division,boolean>>, results:ReadonlySet<string>, compact=false) {
  const { frame, offline, stale } = view;
  const place = (node:Agent,slot?:number) => ({ ...(compact ? narrow(node,slot) : node), ...positions[node.id] });
  const coordinator = place({ id:'omega', kind:'omega', title:'Omega Coordinator', width:254, height:80, x:420,y:58,
    status:offline ? 'Disconnected' : stale ? 'Last known' : frame.status });
  const arbiter = place({ id:'arbiter', kind:'arbiter', title:'Independent Arbiter', status:'No telemetry',
    width:208, height:70, x:420, y:frame.team ? 183 : 287 });
  const nodes = [coordinator,arbiter];
  const edges:Circuit[] = [{ from:coordinator, to:arbiter, dispatch:false, result:false }];
  for (const role of divisions) {
    const jobs = currentWorkers(frame,role);
    const dispatch = jobs.some(w => transmitting(view,w));
    const active = jobs.filter(w => w.dispatched !== undefined && w.finished === undefined).length;
    const manager = place({ id:role, kind:'manager', role, title:managerName(role), width:236, height:78,
      x:role === 'red' ? 190 : 650, y:176,
      status:divisionStatus(view,role,active,jobs) });
    nodes.push(manager);
    edges.push({ from:coordinator, to:manager, dispatch, result:jobs.some(w => results.has(w.id)) });
    if (folded[role] || !frame.team) continue;
    for (const [index,w] of jobs.entries()) {
      // Pipeline suffixes are trial-local positions, not unique drawing slots.
      const slot = frame.pipeline ? index : undefined;
      const worker = place(workerNode(w,Math.max(jobs.length,frame.team.limits[role]),slot),slot);
      if (frame.pipeline) {
        worker.callSign = callSign(w.id);
        worker.title = `${worker.callSign} / ${w.module}`;
      }
      nodes.push(worker);
      edges.push({ from:manager, to:worker, dispatch:transmitting(view,w), result:results.has(w.id) });
    }
  }
  return { nodes, edges };
}

// One return pulse per newly observed completion, never on page load, rewind, seek or reconnect.
export function arrivals(before:View, after:View) {
  const ready = (v:View) => !v.offline && !v.stale && (v.run.status === 'running' || v.playing);
  if (!ready(before) || after.offline || after.stale || before.run.id !== after.run.id ||
      before.seekRevision !== after.seekRevision || after.frame.elapsed < before.frame.elapsed) return [];
  if (before.run.status !== 'running' && !after.playing) return [];
  const seen = new Set(before.frame.team?.workers.filter(w => w.finished !== undefined).map(w => w.id));
  return after.frame.team?.workers.filter(w => w.dispatched !== undefined && w.finished !== undefined &&
    w.outcome && !seen.has(w.id)).map(w => w.id) ?? [];
}

export function fit(nodes:Agent[], width:number, height:number):Camera {
  const left = Math.min(...nodes.map(n => n.x-n.width/2));
  const right = Math.max(...nodes.map(n => n.x+n.width/2));
  const top = Math.min(...nodes.map(n => n.y-n.height/2));
  const bottom = Math.max(...nodes.map(n => n.y+n.height/2));
  const zoom = Math.min(1.4,(width-36)/(right-left),(height-38)/(bottom-top));
  return { x:(width-(left+right)*zoom)/2, y:(height-(top+bottom)*zoom)/2, zoom };
}

export function zoomAt(camera:Camera, anchor:Point, factor:number):Camera {
  const zoom = Math.max(.1,Math.min(3,camera.zoom*factor));
  return { zoom, x:anchor.x-(anchor.x-camera.x)*zoom/camera.zoom, y:anchor.y-(anchor.y-camera.y)*zoom/camera.zoom };
}

export function wire({ from, to }:Circuit) {
  if (to.worker && from.x === to.x && to.y-from.y > 140) {
    const side = from.x + (to.role === 'red' ? -94 : 94);
    return `M${from.x} ${from.y} H${side} V${to.y} H${to.x}`;
  }
  const mid = to.worker && to.y-from.y > 185 ? to.y-45 : (from.y+to.y)/2;
  const bend = Math.min(16,Math.abs(to.x-from.x)/2,Math.abs(to.y-from.y)/4);
  const dx = Math.sign(to.x-from.x)*bend;
  const dy = Math.sign(to.y-from.y)*bend;
  return `M${from.x} ${from.y} V${mid-dy} l${dx} ${dy} H${to.x-dx} l${dx} ${dy} V${to.y}`;
}
