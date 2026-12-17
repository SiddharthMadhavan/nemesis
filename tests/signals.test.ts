import assert from 'node:assert/strict';
import test from 'node:test';
import { demo, teamDemo } from '../dashboard/demo.js';
import type { View } from '../dashboard/instruments.js';
import { frameAt } from '../dashboard/playback.js';
import type { Run } from '../dashboard/schema.js';
import { signals, type Signal } from '../dashboard/signals.js';

function playback(ms:number, run:Run = teamDemo):View {
  return { run, frame:frameAt(run,ms), playing:true, offline:false, stale:false, demo:true };
}
function live(ms:number):View {
  const view = playback(ms);
  const run:Run = { ...teamDemo, status:'running', elapsedMs:ms, history:[], team:view.frame.team, active:view.frame.active };
  return { ...view, run, frame:frameAt(run,ms), playing:false };
}
const [red,other,blue,rival] = teamDemo.team!.workers;
const routes = (events:Signal[]) => events.map(e => `${e.kind}:${e.reverse ? 'from' : 'to'}:${e.target}`);
const step = (from:number,to:number) => signals(playback(from),playback(to));

test('spawn, dispatch and receipt follow worker records; credit waits for deduplication', () => {
  assert.deepEqual(routes(step(0,5000)),[`spawn:to:${red.id}`]);
  assert.deepEqual(routes(step(5500,8000)),['dispatch:to:red',`dispatch:to:${red.id}`]);
  assert.deepEqual(routes(step(9000,40000)),[`result:from:${red.id}`,'result:from:red']);
  assert.deepEqual(routes(step(44000,46000)),['discovery:from:red',`retire:to:${red.id}`,`retire:to:${other.id}`]);
  const blocked = playback(46000);
  blocked.frame.team!.workers = [{ ...red, dispatched:undefined, outcome:'budget', decision:'no-credit' }];
  assert.deepEqual(routes(signals(playback(0),blocked)),[`spawn:to:${red.id}`,`retire:to:${red.id}`]);
});

test('candidate evaluation includes rejection and is distinct from local retention', () => {
  const results = step(52000,96000);
  assert.deepEqual(routes(results),[`result:from:${blue.id}`,'evaluation:from:blue',`result:from:${rival.id}`,'evaluation:from:blue']);
  assert.match(results[1].label,/verified/);
  assert.match(results[3].label,/rejected/);
  const retired = step(96000,100000);
  assert.deepEqual(routes(retired),['retention:from:blue',`retire:to:${blue.id}`,`retire:to:${rival.id}`]);
  assert.match(retired[0].label,/locally/);
  assert.deepEqual(step(100000,105000),[]); // No duplicate manager events at wave close.
});

test('fast playback projects all crossed events once in time order, including past waves', () => {
  const whole = step(0,105000);
  const times = [0,5500,9000,40000,46000,51000,96000,105000];
  assert.deepEqual(whole,times.slice(1).flatMap((t,i) => step(times[i],t)));
  assert.equal(new Set(whole.map(e => e.key)).size,whole.length);
  assert.doesNotMatch(JSON.stringify(whole),/arbiter|accept|cloud/i);
  const later = playback(112000,{ ...teamDemo, history:[...teamDemo.history,demo.history[1]], elapsedMs:210000 });
  assert.notEqual(later.frame.active?.trialId,red.trialId);
  assert.deepEqual(signals(playback(0),later),whole);
});

test('initial, repeated, paused, disconnected, stale, seek, rewind and run transitions are silent', () => {
  const a = playback(0), b = playback(105000);
  assert.deepEqual(signals(b,b),[]);
  assert.deepEqual(signals(b,a),[]);
  for (const change of [{ playing:false },{ offline:true },{ stale:true },{ seekRevision:1 },{ run:demo },{ demo:false }]) {
    assert.deepEqual(signals({ ...a,...change },b),[]);
    assert.deepEqual(signals(a,{ ...b,...change }),[]);
  }
});

test('live polls can publish new evidence at the same clock reading or on the first terminal snapshot', () => {
  const before = live(9000), after = live(40000);
  before.frame.elapsed = after.frame.elapsed;
  assert.deepEqual(signals(before,after),step(9000,40000));
  assert.deepEqual(signals(after,live(40000)),[]);
  after.frame.elapsed = 106000; // Live extrapolation past the recorded end.
  const end = { ...playback(105000), playing:false };
  assert.deepEqual(signals(after,end),step(40000,105000));
  assert.deepEqual(signals(end,end),[]);
});

test('legacy plans never dispatch; completed trials pulse managers and reported Omega totals only', () => {
  const start = playback(0,demo), plan = playback(5000,demo), end = playback(315000,demo);
  assert.deepEqual(signals(start,plan),[]);
  const events = signals(plan,end);
  assert.ok(events.every(e => ['red','blue','omega'].includes(e.target)));
  assert.deepEqual(routes(events.slice(0,4)),['discovery:from:red','evaluation:from:blue','retention:from:blue','checkpoint:to:omega']);
  assert.deepEqual(events.filter(e => e.target === 'omega').map(e => e.label),[
    '15 journaled','15 journaled','15 journaled','4 replayed',
  ]);
  assert.equal(events.at(-1)?.kind,'recovery');
  assert.equal(new Set(events.map(e => e.key)).size,events.length);
  assert.deepEqual(signals(end,playback(420000,demo)).map(e => e.kind),['checkpoint']);
});

test('an unscored proposal and zero counters do not imply evaluation, retention or recovery', () => {
  const row = { ...demo.history[0], after:10, improved:false, snapshot:null, omega:{ total:15, journaled:0, replayed:0 } };
  const run = { ...demo, history:[row] };
  const before = playback(0,run);
  assert.deepEqual(routes(signals(before,playback(105000,run))),['discovery:from:red']);
  const failed = { ...run, history:[{ ...row, suiteFailure:true }] };
  assert.deepEqual(routes(signals(before,playback(105000,failed))),['discovery:from:red','evaluation:from:blue']);
});
