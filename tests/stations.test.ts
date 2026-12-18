import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Console } from '../dashboard/App.js';
import { demo } from '../dashboard/demo.js';
import { eventsFor, stateLabel, type View } from '../dashboard/instruments.js';
import { parseRun } from '../dashboard/schema.js';
import { frameAt } from '../dashboard/playback.js';
import { Command, Control, Omega, Quality, Strategy } from '../dashboard/stations.js';

function display(elapsed:number):View {
  return { run:demo, frame:frameAt(demo,elapsed), stale:false, offline:false, demo:true };
}
const render = (screen:(v:View) => React.ReactElement, view:View) => renderToStaticMarkup(createElement(screen,view));

test('all six instruments share the same cursor, with no future patch or gate at first dispatch', () => {
  const view = display(5000);
  const panels = [Control, Strategy, Quality, Omega, ...[true,false].map(red => (v:View) => createElement(Command,{ view:v,red }))];
  for (const screen of panels) {
    const markup = render(screen,view);
    assert.doesNotMatch(markup,/wholesale|Retained locally|Testbed draft|>000000000000</);
  }
  assert.equal(eventsFor(view)[0].text,'checkout / adaptive · plan dispatched · boundaries → comparisons');
  assert.equal(stateLabel(view),'Replay');
  assert.equal(stateLabel({ ...view, offline:true }),'Disconnected');
  assert.equal(stateLabel({ ...view, stale:true }),'Last dispatch');
});

test('completed instruments distinguish local retention, replay and conditional rewards from acceptance', () => {
  const view = display(demo.elapsedMs);
  assert.match(render(Control,view),/00:12:15/);
  assert.match(render(Strategy,view),/adaptive policy/i);
  assert.match(render(Omega,view),/4 replayed/);
  const quality = render(Quality,view);
  assert.match(quality,/No matching draft/);
  assert.match(quality,/Retained locally/);
  assert.match(renderToStaticMarkup(createElement(Command,{ view,red:true })),/False positive/);
  assert.match(renderToStaticMarkup(createElement(Command,{ view,red:false })),/0 Cloud accepted/);
  assert.equal(eventsFor(view).filter(e => e.source === 'Blue').length,6);
});

test('source badge and transport distinguish demo, history, stale and disconnected dispatches', () => {
  function consoleFor(run:View['run'], example=false, offline=false) {
    return renderToStaticMarkup(createElement(Console,{ run, example, offline, ids:[run.id], select:() => {} }));
  }
  const historical = consoleFor(demo);
  assert.match(historical,/>Historical</);
  assert.match(historical,/aria-label="CRT effects" aria-pressed="true"/);
  assert.match(historical,/class="digits"[^>]+aria-label="00:12:15"/);
  assert.match(historical,/<polygon[^>]+class="unlit"/);
  assert.match(historical,/Playback position/);
  assert.match(consoleFor(demo,true),/>Demo</);
  const first = demo.history[0];
  const active = { policy:first.policy, scenario:first.scenario, trialId:first.trialId, plan:first };
  const running = { ...demo, status:'running' as const, active, history:[], elapsedMs:0 };
  const stale = consoleFor(running);
  assert.match(stale,/Stale dispatch/);
  assert.doesNotMatch(stale,/Playback position|Live snapshot/);
  const current = { ...running, started:Date.now(), deadline:Date.now()+21600000 };
  assert.match(consoleFor(current),/>Live snapshot</);
  assert.match(consoleFor(current,false,true),/Telemetry disconnected/);
});

test('timers follow the persisted duration and reject unsupported deadline windows', () => {
  const elapsedMs = 28_800_000;
  const run = parseRun({...demo,rehearsal:false,elapsedMs,deadline:demo.started+elapsedMs},demo.id);
  const markup = render(Control,{ ...display(0),run,frame:frameAt(run,elapsedMs) });
  assert.match(markup,/Shift elapsed \/ 8h/);
  assert.match(markup,/08:00:00/);
  assert.match(render(Control,display(0)),/Shift elapsed \/ 6h/);
  for (const delta of [0,1,elapsedMs+1,9*3_600_000]) {
    assert.throws(() => parseRun({...demo,deadline:demo.started+delta},demo.id));
  }
});

test('empty budget stop and older receipts do not manufacture verification or activity counts', () => {
  const run = { ...demo, history:[], results:[], status:'budget' as const, elapsedMs:21600000 };
  const view = { ...display(0), run, frame:frameAt(run,run.elapsedMs) };
  assert.match(render(Control,view),/No benchmark baseline/);
  assert.match(render(Omega,view),/Missing counts are unknown/);
  assert.match(render(Quality,view),/No baseline recorded/);
});
