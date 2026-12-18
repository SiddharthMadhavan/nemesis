import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { teamDemo } from '../dashboard/demo.js';
import { details } from '../dashboard/Inspector.js';
import { eventsFor, type View } from '../dashboard/instruments.js';
import { mapFrame } from '../dashboard/map.js';
import { network } from '../dashboard/network.js';
import { frameAt } from '../dashboard/playback.js';
import { parseRun, type Run } from '../dashboard/schema.js';
import { Command, Control, Omega, Strategy } from '../dashboard/stations.js';
import type { WorkerRecord } from '../src/team-telemetry.js';

const id = 'pipeline-test';
const at = (ms:number) => teamDemo.started+ms;
const trial = (n:number) => `${id}-0-adaptive-${n}`;
const red = (n:number) => `${trial(n)}-r0`;
const blue = (n:number) => `${trial(0)}-b${n}`;
const revision = 'e'.repeat(64);
const plan = { red:'boundaries',blue:'comparisons',index:0 } as const;
const arm = { scenario:'checkout',policy:'adaptive' } as const;
function probe(n:number,start:number):WorkerRecord {
  return { ...teamDemo.team!.workers[0],id:red(n),trialId:trial(n),spawned:at(start),dispatched:at(start+1),
    finished:undefined,retired:undefined,outcome:undefined,decision:undefined };
}
function snapshot() {
  const row = teamDemo.history[0];
  const workers:WorkerRecord[] = [
    { ...probe(0,10),finished:at(20),retired:at(20),outcome:'reproduced',decision:'credit' },
    { ...probe(1,12),finished:at(30),retired:at(30),outcome:'reproduced',decision:'credit' },
    { ...teamDemo.team!.workers[2],id:blue(0),trialId:trial(0),spawned:at(22),dispatched:at(25),finished:at(48),retired:at(100) },
    { ...teamDemo.team!.workers[3],id:blue(1),trialId:trial(0),spawned:at(48),dispatched:at(50),finished:at(80),retired:at(100) },
    probe(2,35),probe(3,40),
  ];
  const pipeline:NonNullable<Run['pipeline']> = { capacity:2,
    pending:[2,3].map((n,i) => ({ ...arm,trialId:trial(n),started:at(35+5*i),plan })),
    transfers:[{ producer:red(0),revision,queued:at(20),consumers:[blue(0),blue(1)],closed:at(100) },
      { producer:red(1),revision,queued:at(30),consumers:[],closed:at(70) }] };
  return { ...teamDemo,id,status:'running' as const,elapsedMs:110,pipeline,team:{ limits:{ red:2,blue:1 },workers },
    results:[{ ...arm,initial:10,passed:12,trials:2 }],history:[
      { ...row,trialId:trial(1),finished:at(70),elapsedMs:58,after:10,improved:false,candidate:null,snapshot:null },
      { ...row,trialId:trial(0),finished:at(100),elapsedMs:90 },
    ] };
}
const read = () => parseRun(snapshot(),id);
function viewAt(ms:number,run=read()):View {
  return { run,frame:frameAt(run,ms),stale:false,offline:false,demo:false,playing:true };
}
const render = (screen:(view:View) => React.ReactElement,view:View) => renderToStaticMarkup(createElement(screen,view));

test('resolution order is independent of issuance, assignment suffixes and terminal pending work', () => {
  const run = read();
  assert.equal(run.active,undefined);
  assert.equal(frameAt(run,75).results[0].passed,10);
  assert.equal(frameAt(run,100).results[0].passed,12);
  assert.equal(frameAt(run,100).repairs,1);
  for (const status of ['budget','human-review'] as const) {
    const stopped = parseRun({ ...run,status },id);
    const view = viewAt(110,stopped);
    assert.equal(view.frame.pipeline?.pending.length,2);
    assert.doesNotMatch(render(Control,view),/class="flow"/);
    assert.match(render(Omega,view),/Terminal snapshot/);
  }
  assert.ok(!eventsFor(viewAt(110)).some(e => e.text.includes('Portfolio closed')));
  const hidden = parseRun({ ...run,pipeline:{ ...run.pipeline,secret:'canary',
    transfers:run.pipeline!.transfers.map(t => ({ ...t,raw:'canary' })) } },id);
  assert.doesNotMatch(JSON.stringify(hidden),/canary/);
});

test('playback reconstructs open assignments, queue, dispatch, closure and retirement without future evidence', () => {
  const run = read();
  const before = frameAt(run,9);
  assert.deepEqual(before.pipeline?.pending,[]);
  assert.deepEqual(before.results,[]);
  assert.equal(frameAt(run,12).pipeline?.pending.length,2);
  assert.equal(frameAt(run,19).pipeline?.transfers.length,0);
  assert.equal(frameAt(run,20).pipeline?.backlog,1);
  const spawned = viewAt(22,run);
  assert.equal(spawned.frame.pipeline?.transfers[0].consumers.length,0);
  assert.doesNotMatch(render(Control,spawned),/Transfer ·|verified|rounding|winner/);
  assert.equal(frameAt(run,25).pipeline?.backlog,0);
  const waiting = frameAt(run,48);
  assert.equal(waiting.team?.workers.find(w => w.id === blue(0))?.gain,undefined);
  assert.equal(waiting.pipeline?.backlog,1);
  assert.equal(waiting.pipeline?.outstanding,2);
  assert.deepEqual(waiting.pipeline?.utilization,{ red:2,blue:0 });
  assert.deepEqual(waiting.pipeline?.transfers[0].consumers,[blue(0)]);
  assert.equal(waiting.pipeline?.transfers[0].closed,undefined);
  assert.deepEqual(frameAt(run,50).pipeline?.transfers[0].consumers,[blue(0),blue(1)]);
  assert.equal(frameAt(run,70).pipeline?.outstanding,1);
  assert.equal(frameAt(run,100).pipeline?.outstanding,0);
  const rewind = viewAt(15,run);
  assert.doesNotMatch(JSON.stringify(rewind.frame),/candidate|snapshot|eeeeeeee|verified|b0|closed/);
  assert.doesNotMatch(render(Control,rewind),/eeeeeeee|No Blue dispatch|Transfer ·|rounding/);
  assert.equal(frameAt(teamDemo,52000).pipeline,undefined);
  assert.doesNotMatch(render(Control,viewAt(52000,teamDemo)),/outstanding|Transfer ·|queued/);
});

test('concurrent nodes and the transfer ledger follow actual dispatches in both layouts', () => {
  const view = viewAt(55);
  for (const compact of [false,true]) {
    const { nodes,edges } = network(view,{}, {},new Set(),compact);
    assert.equal(new Set(nodes.map(n => `${n.x}:${n.y}`)).size,nodes.length);
    assert.equal(nodes.filter(n => n.worker).length,4); // one Blue awaiting retirement
    assert.equal(edges.filter(e => e.dispatch).length,5);
    const producer = details(nodes.find(n => n.id === blue(1))!,view);
    assert.equal(producer['Source digest'],revision);
    assert.match(producer['Red → Blue'],/adaptive-0-r0 → pipeline-test-0-adaptive-0-b0/);
  }
  const map = mapFrame(view,{});
  assert.equal(map.active.has(blue(0)),false);
  for (const id of [red(2),red(3),blue(1)]) assert.ok(map.active.has(id));
  assert.equal(map.signature,mapFrame(viewAt(56),{}).signature);
  const transfers = eventsFor(view).filter(e => e.text.startsWith('Transfer ·'));
  assert.deepEqual(transfers.map(e => e.at),[at(50),at(25)]);
  for (const screen of [Control,Omega]) {
    const html = render(screen,view);
    assert.match(html,/Red 2\/2/);
    assert.match(html,/Blue 1\/1/);
    assert.match(html,/1 queued/);
    assert.match(html,/2\/2 outstanding/);
    assert.match(html,/4 open/);
    assert.match(html,/1 awaiting retirement/);
    assert.ok(html.replace(/<[^>]+>/g,'').includes(`${red(0)} → ${blue(0)}, ${blue(1)}`));
    for (const id of [red(2),red(3),blue(0),blue(1)]) assert.ok(html.includes(`data-agent="${id}"`));
    for (const flags of [{ stale:true },{ offline:true },{ playing:false }]) {
      assert.doesNotMatch(render(screen,{ ...view,...flags }),/class="flow"/);
    }
  }
  assert.match(renderToStaticMarkup(createElement(Command,{ view,red:true })),/2 dispatched · cap 2/);
  assert.match(render(Strategy,view),/4 assigned/);
});

test('reject inconsistent pipeline identities, schedules, handoffs, evidence and score changes', () => {
  const source = snapshot();
  for (const change of [{ active:source.pipeline.pending[0] },{ team:undefined },{ pipeline:undefined }]) {
    assert.throws(() => parseRun({ ...source,...change },id));
  }
  const invalid:((s:ReturnType<typeof snapshot>) => void)[] = [
    s => s.pipeline.capacity = 0, s => s.pipeline.capacity = 17, s => s.pipeline.capacity = 1,
    s => s.team.limits.red = 1, s => s.team.workers[3].spawned--,
    s => s.team.workers[2].spawned = at(19), s => s.team.workers[0].dispatched = undefined,
    s => s.team.workers[0].id = `${trial(0)}-r1`, s => s.team.workers[2].id = `${trial(0)}-b2`,
    s => s.team.workers.shift(), s => s.team.workers.push(s.team.workers[0]),
    s => s.team.workers[0].outcome = 'duplicate', s => s.team.workers[2].gain = 1,
    s => s.team.workers[3].outcome = 'unconfirmed', s => s.history[1].elapsedMs--,
    s => s.pipeline.pending.push(s.pipeline.pending[0]), s => s.pipeline.pending[0].started++,
    s => s.pipeline.pending[0].trialId = trial(7), s => s.pipeline.pending[0].plan.index = 4,
    s => s.pipeline.pending[0].policy = 'fixed', s => s.pipeline.transfers[0].queued++,
    s => s.pipeline.transfers[0].consumers = [blue(0),blue(0)], s => s.pipeline.transfers[0].consumers.pop(),
    s => s.pipeline.transfers[1].consumers.push(blue(0)), s => s.pipeline.transfers[1].closed = at(80),
    s => s.pipeline.transfers[0].revision = 'invalid', s => s.pipeline.transfers.pop(),
    s => s.pipeline.transfers.push(s.pipeline.transfers[0]), s => s.history.reverse(),
    s => s.history[1].before++, s => s.history[0].trialId = trial(0), s => s.results[0].passed++,
  ];
  for (const mutate of invalid) {
    const run = structuredClone(source);
    mutate(run);
    assert.throws(() => parseRun(run,id),String(mutate));
  }
});
