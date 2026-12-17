import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demo, teamDemo } from '../dashboard/demo.js';
import { parseRun } from '../dashboard/schema.js';
import { eventsFor, type View } from '../dashboard/instruments.js';
import { frameAt } from '../dashboard/playback.js';
import { Command, Control, Omega, Quality, Strategy } from '../dashboard/stations.js';
import type { Run } from '../dashboard/schema.js';
import type { WorkerRecord } from '../src/team-telemetry.js';

const wave = demo.history[0];
const { trialId } = wave;
const at = (ms:number) => demo.started + ms;
const probe = { trialId, role:'red', strategy:'boundaries', module:'inventory', index:0, reason:'explore',
  spawned:at(6000), dispatched:at(6500), finished:at(11000), retired:at(12000) } as const;
const repair = { trialId, role:'blue', strategy:'comparisons', module:'inventory', index:0, reason:'confirmed',
  spawned:at(15000), dispatched:at(16000), finished:at(24000), retired:at(30000) } as const;
const workers:WorkerRecord[] = [
  { ...probe, id:`${trialId}-r0`, outcome:'reproduced', decision:'credit' },
  { ...probe, id:`${trialId}-r1`, index:4, module:'pricing', reason:'exploit', outcome:'duplicate', decision:'no-credit' },
  { ...probe, id:`${trialId}-r2`, index:12, module:'orders', outcome:'failed', decision:'no-credit' },
  { ...repair, id:`${trialId}-b0`, outcome:'verified', gain:2, decision:'retain' },
  { ...repair, id:`${trialId}-b1`, reason:'compete', outcome:'verified', gain:1, decision:'discard' },
];
const run:Run = { ...demo, history:[wave], results:[{ ...demo.results[0], passed:wave.after, trials:1 }],
  elapsedMs:wave.finished-demo.started, team:{ limits:{ red:3, blue:2 }, workers } };
function playback(elapsed:number):View {
  return { run, frame:frameAt(run,elapsed), playing:true, stale:false, offline:false, demo:false };
}
const render = (screen:(view:View) => React.ReactElement, view:View) => renderToStaticMarkup(createElement(screen,view));

test('team demo is separately selectable and does not backfill older runs', () => {
  const example = parseRun(teamDemo,teamDemo.id);
  assert.equal(example.team?.workers.length,4);
  assert.equal(demo.team,undefined);
  assert.equal(frameAt(example,25000).team?.workers.length,2);
  assert.equal(frameAt(example,example.elapsedMs).repairs,1);
});

test('worker nodes, log entries and links follow recorded dispatch intervals, not the wave plan', () => {
  const initial = render(Control,playback(5000));
  assert.match(initial,/red Shift Manager/i);
  assert.match(initial,/blue Shift Manager/i);
  assert.doesNotMatch(initial,/worker-node|class="flow"|pricing/);
  const spawned = render(Control,playback(6000));
  assert.match(spawned,/Activity log for training-0-adaptive-0-r0/);
  assert.match(spawned,/exploit · boundaries · pricing \/ case 05/);
  assert.doesNotMatch(spawned,/class="flow"|duplicate|no credit|compete/);
  const dispatched = playback(6500);
  assert.equal(render(Control,dispatched).match(/class="flow"/g)?.length,4); // three links and one manager
  for (const flags of [{ offline:true },{ stale:true },{ playing:false }]) {
    assert.doesNotMatch(render(Omega,{ ...dispatched, ...flags }),/class="flow"/);
  }
  const finished = render(Control,playback(11000));
  assert.match(finished,/Finished · failed/);
  assert.match(finished,/Duration · 00:00:04.500/);
  assert.doesNotMatch(finished,/class="flow"|Retired|no credit|compete/);
  const candidates = render(Control,playback(24000));
  assert.match(candidates,/verified · \+2 checks/);
  assert.doesNotMatch(candidates,/winner|discard|class="flow"/);
  const events = eventsFor(playback(30000));
  assert.equal(events.find(e => e.text.includes('winner'))?.at,at(30000));
  assert.ok(events.every((e,i) => !i || e.at <= events[i-1].at));
});

test('team stations separate credited findings, verified candidates and the sole wave winner', () => {
  const view = playback(run.elapsedMs);
  const control = render(Control,view);
  assert.match(control,/red retired worker logs/);
  assert.match(control,/Retired logs \(3\)/);
  assert.match(control,/Retired · no credit/);
  assert.match(control,/Unique findings<\/small><strong>01/);
  assert.match(control,/Retained repairs<\/small><strong>01/);
  assert.doesNotMatch(control,/class="flow"/);
  const command = (red:boolean) => renderToStaticMarkup(createElement(Command,{ view,red }));
  assert.match(command(true),/3 assigned · 1 credited/);
  assert.match(command(false),/2 assigned · 2 verified · 1 retained/);
  const strategy = render(Strategy,view);
  assert.match(strategy,/explore 2 · exploit 1/);
  assert.match(strategy,/confirmed 1 · compete 1/);
  assert.doesNotMatch(strategy,/proxy|untried|plans ·/);
  assert.match(render(Quality,view),/<td>training-0-adaptive-0-b0<\/td>/);
});

test('live links require a current worker dispatch; historical receipts never synthesize nodes', () => {
  const view = playback(7000);
  const running:Run = { ...run, history:[], elapsedMs:7000, status:'running', active:view.frame.active, team:view.frame.team };
  const live = { ...view, run:running, frame:frameAt(running,7000), playing:false };
  assert.match(render(Omega,live),/class="flow"/);
  assert.doesNotMatch(render(Control,{ ...live, stale:true }),/class="flow"/);
  assert.doesNotMatch(render(Control,{ ...live, offline:true }),/class="flow"/);
  const next = { ...run, history:demo.history.slice(0,2), elapsedMs:210000 };
  const nextWave = render(Omega,{ ...view, run:next, frame:frameAt(next,112000) });
  assert.match(nextWave,/Retired logs \(3\)/);
  assert.doesNotMatch(nextWave,/worker-node|class="flow"/);
  const old = { ...view, run:demo, frame:frameAt(demo,7000) };
  assert.doesNotMatch(render(Control,old),/class="flow"|worker-node|retired worker logs/);
});
