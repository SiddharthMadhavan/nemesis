import { network, workerNode, type Agent, type Camera, type Division, type Point } from './network.js';
import { radius } from './forces.js';
import type { View } from './instruments.js';

export type Size = { width:number; height:number };
export type Folds = Partial<Record<Division,boolean>>;
export const orientation = (p:Point, portrait:boolean) => portrait ? { x:p.y, y:p.x } : p;
export const parentId = (n:Agent) => n.worker?.role ?? 'omega';
export const shortName = (n:Agent) => n.callSign ?? n.worker?.id.slice(-2) ?? n.role ?? n.id;
export const tint = (n:Agent) => n.role ?? (n.kind === 'arbiter' ? 'green' : 'omega');

export function mapFrame(view:View, folded:Folds) {
  const { nodes,edges } = network(view,{},folded,new Set());
  const visible = nodes.filter(n => n.worker?.retired === undefined);
  const active = new Set(edges.filter(e => e.dispatch).map(e => e.to.id));
  if (active.size) active.add('omega');
  // A new poll or clock tick alone must not restart a settled simulation.
  const signature = visible.map(n => [n.id,n.status,n.worker?.index,n.worker?.strategy,n.worker?.module].join(':')).join('|');
  return { visible,active,signature };
}

export function archive(view:View,id:string) {
  const team = view.frame.team;
  const job = team?.workers.find(w => w.id === id && w.retired !== undefined);
  return team && job ? workerNode(job,team.limits[job.role]) : undefined;
}

export function positioned(nodes:Agent[],positions:Map<string,Point>,portrait:boolean) {
  return nodes.map(n => {
    const point = positions.get(n.id) ?? positions.get(parentId(n)) ?? n;
    return { ...n, ...orientation(point,portrait), width:2*radius(n), height:2*radius(n) };
  });
}

export function adjacent(selected:Agent | undefined,n:Agent) {
  return !selected || selected.id === n.id || parentId(n) === selected.id || parentId(selected) === n.id;
}

// Reserve the top HUD and the bottom map tools. World coordinates don't change on resize.
export function framing(size:Size) {
  const portrait = size.height > size.width;
  const top = size.width < 720 ? 100 : 68;
  const bottom = 50;
  const height = Math.max(120,size.height-top-bottom);
  const width = Math.max(160,size.width-52);
  const zoom = Math.min(1.6,width/(portrait ? 560 : 1050),height/(portrait ? 1050 : 535));
  const home:Camera = { x:size.width/2,y:top+height/2,zoom };
  const panel = { width:Math.min(342,size.width-24),height:Math.min(386,height) };
  return { portrait,top,height,width,home,panel };
}

export function screen(point:Point,camera:Camera) {
  return { x:point.x*camera.zoom+camera.x,y:point.y*camera.zoom+camera.y };
}

export function keepVisible(point:Point,box:Size,size:Size) {
  const { top,height } = framing(size);
  const x = Math.max(box.width/2+10,Math.min(size.width-box.width/2-10,point.x));
  const y = Math.max(top+box.height/2,Math.min(top+height-box.height/2,point.y));
  return { x,y };
}

export function focusCamera(camera:Camera,node:Point | undefined,size:Size) {
  if (!node) return camera;
  const start = screen(node,camera);
  const end = keepVisible(start,framing(size).panel,size);
  return { ...camera, x:camera.x+end.x-start.x,y:camera.y+end.y-start.y };
}
