import type { Agent, Point } from './network.js';

const radii = { omega:68, manager:54, arbiter:48, worker:35 };
export function radius(agent:Agent):number { return radii[agent.kind]; }

type Panel = { id:string; width:number; height:number };
type Body = {
  id:string; p:Point; v:Point; home:Point; manager?:string; assignment?:string;
  r:number; fixed:boolean; panel?:Panel;
};
const cooldown = 150; // 2.5 seconds at 60 Hz, even for conflicting constraints.
const center = { x:0,y:0 };

// Core springs use world anchors. Worker springs use a fan in their manager's frame.
function home(node:Agent, siblings:Agent[], active:boolean):Point {
  if (node.kind === 'omega') return { x:0,y:-212 };
  if (node.kind === 'arbiter') return { x:0,y:220 };
  const side = node.role === 'red' ? -1 : 1;
  if (node.kind === 'manager') return { x:side*(siblings.length ? 298 : 378),y:0 };
  const angle = (siblings.indexOf(node)-(siblings.length-1)/2)*Math.PI/(siblings.length+.5);
  const length = active ? 154 : 180;
  return { x:side*length*Math.cos(angle),y:length*Math.sin(angle) };
}

function advance(body:Body, bodies:Body[], positions:ReadonlyMap<string,Point>) {
  const parent = body.manager ? positions.get(body.manager)! : center;
  const coordinator = positions.get('omega');
  const { p,v } = body;
  let x = .73*v.x + .042*(parent.x+body.home.x-p.x);
  let y = .73*v.y + .042*(parent.y+body.home.y-p.y);
  // The primary branches follow a displaced coordinator without losing their lanes.
  if (!body.manager && body.id !== 'omega' && coordinator) {
    x += .014*coordinator.x;
    y += .014*(coordinator.y+212);
  }
  for (const other of bodies) {
    if (body === other) continue;
    const q = positions.get(other.id)!;
    const dx = p.x-q.x, dy = p.y-q.y;
    const d = Math.hypot(dx,dy) || 1;
    const paired = body.assignment && body.assignment === other.assignment;
    const pull = paired ? Math.min(2.4,.04*Math.max(0,d-100)) : 0;
    const force = (6000/(d*d+6000)-pull)/d;
    x += dx*force;
    y += dy*force;
  }
  body.p = { x:p.x+x,y:p.y+y };
}

function separate(a:Body, b:Body, strength:number) {
  if (a.fixed && b.fixed) return;
  const dx = a.p.x-b.p.x, dy = a.p.y-b.p.y;
  const d = Math.hypot(dx,dy);
  const overlap = a.r+b.r+22-d;
  if (overlap <= 0) return;
  const x = (d ? dx/d : 1)*overlap*strength;
  const y = (d ? dy/d : 0)*overlap*strength;
  const share = a.fixed ? 0 : b.fixed ? 1 : .5;
  a.p.x += x*share;
  a.p.y += y*share;
  b.p.x -= x*(1-share);
  b.p.y -= y*(1-share);
}

// Inflate both panel axes by the entire node radius, clearing the corners too.
function clearPanel(body:Body, selected:Body, panel:Panel, strength:number) {
  const dx = body.p.x-selected.p.x, dy = body.p.y-selected.p.y;
  const x = panel.width/2+body.r+18-Math.abs(dx);
  const y = panel.height/2+body.r+18-Math.abs(dy);
  if (x <= 0 || y <= 0) return;
  if (x < y) body.p.x += (dx < 0 ? -x : x)*strength;
  else body.p.y += (dy < 0 ? -y : y)*strength;
}

export class ForceLayout {
  readonly positions = new Map<string,Point>();
  private bodies:Body[] = [];
  private remaining = 0;

  sync(nodes:Agent[], pins:ReadonlyMap<string,Point>, expanded?:Panel):void {
    const previous = new Map(this.bodies.map(b => [b.id,b]));
    this.positions.clear();
    // Managers must have their current (possibly pinned) centers before any spawns.
    const sorted = [...nodes].sort((a,b) => Number(a.kind === 'worker')-Number(b.kind === 'worker') ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    this.bodies = sorted.map(node => {
      const { id,role,worker } = node;
      const siblings = sorted.filter(n => n.kind === 'worker' && n.role === role);
      const manager = node.kind === 'worker' ? sorted.find(n => n.kind === 'manager' && n.role === role)?.id : undefined;
      const active = worker?.dispatched !== undefined && worker.finished === undefined;
      const assignment = active ? `${worker.trialId}:${role}:${worker.module}:${worker.index}` : undefined;
      const target = home(node,siblings,active);
      const old = previous.get(id);
      const panel = expanded?.id === id ? { ...expanded } : undefined;
      const fixed = !!panel || pins.has(id);
      const p = { ...(pins.get(id) ?? old?.p ?? (manager ? this.positions.get(manager)! : target)) };
      this.positions.set(id,p);
      return { id,p, v:fixed || !old ? { ...center } : old.v, home:target, manager, assignment, r:radius(node), fixed, panel };
    });
    this.remaining = cooldown;
  }

  step():boolean {
    if (!this.remaining) return false;
    // Read all forces against one snapshot, then project the predicted centers.
    for (const body of this.bodies) {
      if (!body.fixed) advance(body,this.bodies,this.positions);
    }
    const selected = this.bodies.find(b => b.panel);
    // Ramp contact pressure so siblings can spring out of a common spawn point.
    const strength = Math.min(1,((cooldown-this.remaining+1)/10)**2);
    for (let pass=0;pass<3;pass++) {
      for (const [i,a] of this.bodies.entries()) {
        for (let j=0;j<i;j++) separate(a,this.bodies[j],strength);
      }
      if (selected?.panel) {
        for (const body of this.bodies) {
          if (!body.fixed) clearPanel(body,selected,selected.panel,strength);
        }
      }
    }
    let motion = 0;
    for (const body of this.bodies) {
      const before = this.positions.get(body.id)!;
      // A spring's turning point can look stationary for one frame.
      const v = { x:body.p.x-before.x,y:body.p.y-before.y };
      motion = Math.max(motion,Math.hypot(v.x,v.y),Math.hypot(body.v.x,body.v.y));
      body.v = v;
      this.positions.set(body.id,body.p);
    }
    this.remaining = motion < .01 ? 0 : this.remaining-1;
    return this.remaining > 0;
  }

  settle():void {
    while (this.step()) { /* Consume the same fixed steps without rendering. */ }
  }
}
