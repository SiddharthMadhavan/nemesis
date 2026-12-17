import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demo } from '../dashboard/demo.js';
import { eventsFor, stateLabel, type View } from '../dashboard/instruments.js';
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

test('empty budget stop and older receipts do not manufacture verification or activity counts', () => {
  const run = { ...demo, history:[], results:[], status:'budget' as const, elapsedMs:21600000 };
  const view = { ...display(0), run, frame:frameAt(run,run.elapsedMs) };
  assert.match(render(Control,view),/No benchmark baseline/);
  assert.match(render(Omega,view),/Missing counts are unknown/);
  assert.match(render(Quality,view),/No baseline recorded/);
});
