import assert from 'node:assert/strict';
import test from 'node:test';
import { ForceLayout, radius } from '../dashboard/forces.js';
import type { Agent, Point } from '../dashboard/network.js';

function node(id:string, kind:Agent['kind'], role?:Agent['role']):Agent {
  return { id,kind,role,title:id,status:'',x:10,y:20,width:100,height:100 };
}
const core = [node('omega','omega'),node('red','manager','red'),node('blue','manager','blue'),node('arbiter','arbiter')];
function child(role:'red'|'blue', slot:number, index=slot):Agent {
  const id = role[0]+slot;
  const record = { id,index,trialId:'wave',module:'inventory',reason:'fixed',spawned:0,dispatched:0 } as const;
  return { ...node(id,'worker',role), worker:role === 'red' ? { ...record,role,strategy:'boundaries' }
    : { ...record,role,strategy:'comparisons' } };
}
const full = [...core,...[0,1,2,3].flatMap(slot => [child('red',slot),child('blue',slot)])];
const distance = (a:Point,b:Point) => Math.hypot(a.x-b.x,a.y-b.y);
const at = (layout:ForceLayout,id:string) => layout.positions.get(id)!;

function assertSeparated(layout:ForceLayout, nodes:Agent[]) {
  for (const [i,a] of nodes.entries()) {
    for (const b of nodes.slice(0,i)) {
      assert.ok(distance(at(layout,a.id),at(layout,b.id)) >= radius(a)+radius(b),`${a.id} overlaps ${b.id}`);
    }
  }
}

test('core forms a wide centered diamond; stepping and settling are deterministic and go idle', () => {
  const layout = new ForceLayout();
  assert.equal(layout.step(),false);
  assert.deepEqual([...core,child('blue',0)].map(radius),[68,54,54,48,35]);
  for (const nodes of [core,full]) {
    const compare = new ForceLayout();
    compare.sync([...nodes].reverse(),new Map());
    compare.settle();
    const stepped = new ForceLayout();
    stepped.sync(nodes,new Map());
    let ticks = 0;
    while (stepped.step()) assert.ok(++ticks < 150);
    assert.deepEqual(stepped.positions,compare.positions);
    assertSeparated(stepped,nodes);
    const before = structuredClone(stepped.positions);
    assert.equal(stepped.step(),false);
    stepped.settle();
    assert.deepEqual(stepped.positions,before);
    const xs = [...before.values()].map(p => p.x);
    const span = Math.max(...xs)-Math.min(...xs);
    const omega = at(stepped,'omega'), arbiter = at(stepped,'arbiter');
    assert.ok(span >= 750 && span <= 980);
    assert.ok(arbiter.y-omega.y >= 430 && arbiter.y-omega.y <= 520);
    assert.ok(Math.abs(omega.x) < 1 && Math.abs(arbiter.x) < 1);
    assert.ok(at(stepped,'red').x < -250 && at(stepped,'blue').x > 250);
  }
});

test('new workers spring out of current manager centers, stay outboard, and disappear on retirement', () => {
  const layout = new ForceLayout();
  layout.sync(core,new Map());
  layout.settle();
  const red = at(layout,'red');
  const original = structuredClone(full);
  layout.sync(full,new Map());
  assert.deepEqual(at(layout,'r0'),red);
  assert.deepEqual(at(layout,'r1'),red);
  assert.equal(layout.step(),true);
  const first = distance(at(layout,'r0'),red);
  assert.ok(first > 0 && first < 90);
  layout.settle();
  for (const agent of full.slice(core.length)) {
    const p = at(layout,agent.id), manager = at(layout,agent.role!);
    assert.ok(agent.role === 'red' ? p.x < manager.x : p.x > manager.x);
    assert.ok(distance(p,manager) < 210);
  }
  layout.sync(core,new Map());
  assert.equal(layout.positions.size,4);
  assert.ok(!layout.positions.has('r0'));
  layout.settle();
  assert.ok(distance(at(layout,'red'),red) < 1);
  layout.sync([],new Map());
  assert.equal(layout.step(),false);
  assert.equal(layout.positions.size,0);
  assert.deepEqual(full,original);
});

test('matching active assignments draw together; completion and reassignment release the spring', () => {
  const layout = new ForceLayout();
  function gap(second:Agent) {
    layout.sync([...core,child('blue',0),second],new Map());
    layout.settle();
    return distance(at(layout,'b0'),at(layout,'b1'));
  }
  const apart = gap(child('blue',1));
  const pair = child('blue',1,0);
  const closer = gap(pair);
  assert.ok(closer < apart-20 && closer > 2*radius(pair));
  assert.ok(gap({ ...pair,worker:{ ...pair.worker!,finished:1 } }) > closer+20);
  gap(pair);
  assert.ok(gap(child('blue',1)) > closer+20);
  const previous = at(layout,'b1');
  layout.sync([...core,{ ...child('red',1),id:'b1' }],new Map());
  assert.deepEqual(at(layout,'b1'),previous);
  layout.settle();
  assert.ok(at(layout,'b1').x < at(layout,'red').x);
});

test('pins take precedence over collisions and spawn locations, and release restores free motion', () => {
  const layout = new ForceLayout();
  const pin = Object.freeze({ x:45,y:12 });
  const pins = new Map([['red',pin],['omega',pin]]);
  const nodes = [...core,child('red',0),child('red',1)];
  layout.sync(nodes,pins);
  assert.deepEqual(at(layout,'r0'),pin);
  while (layout.step()) {
    assert.deepEqual(at(layout,'red'),pin);
    assert.deepEqual(at(layout,'omega'),pin);
  }
  assert.deepEqual(at(layout,'omega'),pin);
  pins.delete('omega');
  layout.sync(nodes,pins);
  layout.settle();
  assert.deepEqual(at(layout,'red'),pin);
  assertSeparated(layout,nodes);
  layout.sync(nodes,new Map());
  layout.settle();
  assert.ok(at(layout,'red').x < -250);
  assert.deepEqual(pins,new Map([['red',{ x:45,y:12 }]]));
});

test('the expanded center stays put while circles clear the panel corners and return after closing', () => {
  const layout = new ForceLayout();
  layout.sync(core,new Map());
  layout.settle();
  const initial = structuredClone(layout.positions);
  const omega = initial.get('omega')!;
  const panel = { id:'omega',width:700,height:390 };
  const corner = { x:omega.x+panel.width/2,y:omega.y+panel.height/2 };
  const blue = initial.get('blue')!;
  assert.ok(blue.x > corner.x && blue.y > corner.y && distance(blue,corner) < radius(core[2]));
  layout.sync(core,new Map(),panel);
  while (layout.step()) assert.deepEqual(at(layout,'omega'),omega);
  assert.deepEqual(at(layout,'omega'),omega);
  assert.ok(distance(at(layout,'blue'),corner) > radius(core[2]));
  layout.sync(core,new Map());
  layout.settle();
  assert.ok(distance(at(layout,'blue'),blue) < 1);
});

test('crowded expansion clears both axes without disturbing the selected node or overlapping siblings', () => {
  const layout = new ForceLayout();
  layout.sync(full,new Map());
  layout.settle();
  for (const id of ['red','b2','arbiter']) {
    const center = at(layout,id);
    const panel = { id,width:390,height:410 };
    layout.sync(full,new Map(),panel);
    layout.settle();
    assert.deepEqual(at(layout,id),center);
    assertSeparated(layout,full);
    for (const node of full.filter(n => n.id !== id)) {
      const p = at(layout,node.id);
      assert.ok(Math.abs(p.x-center.x) >= panel.width/2+radius(node) ||
        Math.abs(p.y-center.y) >= panel.height/2+radius(node),`${node.id} overlaps ${id} panel`);
    }
  }
});
