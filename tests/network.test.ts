import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demo, teamDemo } from '../dashboard/demo.js';
import { Inspector } from '../dashboard/Inspector.js';
import type { View } from '../dashboard/instruments.js';
import { arrivals, fit, network, wire, zoomAt, type Agent } from '../dashboard/network.js';
import { frameAt } from '../dashboard/playback.js';

function playback(ms:number):View {
  return { run:teamDemo, frame:frameAt(teamDemo,ms), playing:true, offline:false, stale:false, demo:true };
}
const scene = (view:View) => network(view,{}, {},new Set());
const inspect = (agent:Agent,view:View) => renderToStaticMarkup(createElement(Inspector,{ agent,view,close:() => {} }));
const workers = teamDemo.team!.workers;

test('frame-only graph preserves dragged positions on completion, collapse, expansion and rewind', () => {
  const start = playback(0);
  assert.deepEqual(scene(start).nodes.map(n => n.id),['omega','arbiter','red','blue']);
  const positions = { [workers[0].id]:{ x:555,y:365 }, red:{ x:100,y:150 } };
  const run = JSON.stringify(teamDemo);
  for (const ms of [8100,42500,105000,8100]) {
    const view = playback(ms);
    const { nodes,edges } = network(view,positions,{},new Set());
    const child = nodes.find(n => n.id === workers[0].id)!;
    assert.equal(child.x,555);
    assert.equal(child.y,365);
    const link = edges.find(e => e.to.id === child.id)!;
    assert.equal(link.from.x,100);
    assert.match(wire(link),/^M100 150/);
    assert.equal(link.dispatch,ms < 40000);
    assert.equal(edges.find(e => e.to.id === 'arbiter')?.dispatch,false);
    const hidden = network(view,positions,{ red:true },new Set());
    assert.ok(hidden.nodes.every(n => n.worker?.role !== 'red'));
    assert.ok(hidden.edges.every(e => e.to.worker?.role !== 'red'));
    assert.equal(hidden.nodes.length,nodes.length-2);
  }
  assert.equal(JSON.stringify(teamDemo),run);
});

test('result signals occur only on newly recorded receipts, not on pauses, seeks or repeat polls', () => {
  const before = playback(39000);
  const completed = playback(40000);
  const ids = arrivals(before,completed);
  assert.deepEqual(ids,[workers[0].id]);
  const result = network(completed,{}, {},new Set(ids));
  assert.deepEqual(result.edges.filter(e => e.result).map(e => e.to.id),['red',workers[0].id]);
  assert.deepEqual(arrivals(completed,completed),[]);
  assert.deepEqual(arrivals(completed,before),[]);
  for (const change of [{ offline:true },{ stale:true },{ playing:false },{ seekRevision:1 }]) {
    assert.deepEqual(arrivals(before,{ ...completed,...change }),[]);
    assert.deepEqual(arrivals({ ...before,...change },completed),[]);
  }
  const live = { ...before, run:{ ...before.run, status:'running' as const }, playing:false };
  assert.deepEqual(arrivals(live,{ ...live, frame:completed.frame }),ids);
});

test('narrow graph keeps all four slots per division distinct and fits long branches without telemetry changes', () => {
  const view = playback(105000);
  const jobs = [workers[0],workers[2]].flatMap(w => [0,1,2,3].map(i => ({ ...w,id:`${w.trialId}-${w.role[0]}${i}` })));
  view.frame.team = { limits:{ red:4,blue:4 }, workers:jobs };
  for (const compact of [true,false]) {
    const { nodes,edges } = network(view,{}, {},new Set(),compact);
    assert.equal(nodes.length,12);
    assert.equal(new Set(nodes.map(n => `${n.x}:${n.y}`)).size,12);
    assert.ok(edges.every(edge => !wire(edge).includes('NaN')));
    const red = nodes.find(n => n.id === 'red')!;
    assert.equal(red.status,'4 retired');
    assert.equal(network({ ...view,offline:true },{}, {},new Set(),compact).nodes.find(n => n.id === 'red')!.status,'Last known');
  }
});

test('fit includes moved nodes; zoom keeps the chosen anchor fixed', () => {
  const { nodes } = network(playback(104000),{ omega:{ x:-280,y:490 } },{},new Set());
  const camera = fit(nodes,720,360);
  for (const n of nodes) {
    assert.ok(camera.x + (n.x-n.width/2)*camera.zoom >= 0);
    assert.ok(camera.y + (n.y-n.height/2)*camera.zoom >= 0);
    assert.ok(camera.x + (n.x+n.width/2)*camera.zoom <= 720);
    assert.ok(camera.y + (n.y+n.height/2)*camera.zoom <= 360);
  }
  const anchor = { x:55,y:190 };
  const zoomed = zoomAt(camera,anchor,1.25);
  for (const key of ['x','y'] as const) {
    assert.ok(Math.abs((anchor[key]-camera[key])/camera.zoom-(anchor[key]-zoomed[key])/zoomed.zoom)<1e-6);
  }
});

test('inspector separates wave usage and retention from worker evidence and unavailable Arbiter decisions', () => {
  const current = playback(70000);
  const worker = inspect(scene(current).nodes.find(n => n.id === workers[2].id)!,current);
  assert.match(worker,/Blue Shift Manager/);
  assert.match(worker,/inventory \/ case 01/);
  assert.match(worker,/Since dispatch · 00:00:19.000/);
  assert.match(worker,/Unavailable per worker/);
  assert.doesNotMatch(worker,/Retained locally|Patch digest|winner|verified/);
  const end = playback(teamDemo.elapsedMs);
  const markup = (id:string) => inspect(scene(end).nodes.find(n => n.id === id)!,end);
  assert.match(markup(workers[2].id),/Patch digest/);
  assert.match(markup(workers[2].id),/verified · \+2 checks/);
  assert.match(markup(workers[3].id),/rejected/);
  assert.doesNotMatch(markup(workers[3].id),/Patch digest/);
  assert.match(markup('red'),/1 credited/);
  assert.match(markup('blue'),/1 retained locally/);
  assert.match(markup('omega'),/reported steps/);
  assert.match(markup('arbiter'),/no Arbiter receipt/);
  assert.doesNotMatch(markup('arbiter'),/Retained locally|accepted/);
  const legacy = { ...end,run:demo,frame:frameAt(demo,demo.elapsedMs) };
  assert.equal(scene(legacy).nodes.length,4);
  assert.match(inspect(scene(legacy).nodes.find(n => n.id === 'red')!,legacy),/Reproduced/);
});
