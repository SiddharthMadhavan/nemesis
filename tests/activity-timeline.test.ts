import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { activityTimeline, type TimelineEvent } from '../src/activity-timeline.js';

const epoch = Date.parse('2026-12-16T22:00:00Z');
const hour = 3_600_000;
function event(seq:number,kind:string,subject:string,offset:number,detail:TimelineEvent['detail'] = {},policy:string|null = null):TimelineEvent {
  return { seq,kind,subject,at:epoch+offset,detail,policy };
}
const render = (events:readonly TimelineEvent[]) => new JSDOM(activityTimeline('shift',events)).window.document;

test('UTC axis follows observation times across midnight, not insertion order, and does not mutate inputs',() => {
  const events = Object.freeze([
    event(1,'plan','trial',hour,{scenario:'orders'},'fixed'),
    event(2,'outcome','trial',5*hour,{before:2,after:3},'fixed'),
    event(3,'stop','shift',8*hour,{reason:'budget'}),
    event(4,'start','shift',0),
  ]);
  const doc = render(events);
  const ticks = [...doc.querySelectorAll('time')];
  assert.equal(ticks[0].dateTime,'2026-12-16T22:00:00.000Z');
  assert.equal(ticks[2].textContent,'00:00:00');
  assert.equal(ticks.at(-1)?.dateTime,'2026-12-17T06:00:00.000Z');
  const task = doc.querySelector<HTMLElement>('.task .bar')!;
  assert.equal(task.style.left,'12.5%');
  assert.equal(task.style.width,'50%');
  assert.match(task.title,/fixed \/ trial.*orders.*before: 2.*after: 3/);
  assert.match(doc.body.textContent!,/04:00:00\.000/);
});

test('session boundaries and heartbeats are isolated samples, even across restarts with a missing end',() => {
  const sample = { session:'first',pid:82,uptimeMs:1000,activeWorkers:['alpha'],scenarios:['inventory'],queueDepth:2,completedAssignments:4,checkpoint:null };
  const doc = render([
    event(1,'coordinator-start','first',0,{pid:82,uptimeMs:0,commit:'abc'}),
    event(2,'heartbeat','one',hour,sample),
    event(3,'heartbeat','two',2*hour,sample),
    event(4,'coordinator-start','second',5*hour,{pid:87,uptimeMs:5,commit:null}),
    event(5,'heartbeat','three',6*hour,{...sample,session:'second',pid:87}),
    event(6,'intervention','note',7*hour,{action:'pause'}),
    event(7,'coordinator-end','second',8*hour,{pid:87,uptimeMs:10000,reason:'interrupted'}),
  ]);
  assert.equal(doc.querySelectorAll('.process .dot').length,2);
  assert.deepEqual([...doc.querySelectorAll<HTMLElement>('.sample')].map(mark => mark.style.left),['12.5%','25%','75%']);
  assert.equal(doc.querySelector('.bar, .worker'),null);
  assert.match(doc.body.textContent!,/Longest gap between heartbeat samples: 04:00:00\.000/);
  assert.match(doc.body.textContent!,/Missing coordinator-end/);
  assert.match(doc.body.textContent!,/activeWorkers: alpha.*queueDepth: 2/);
  assert.match(doc.body.textContent!,/reason: interrupted/);
  assert.match(doc.body.textContent!,/action: pause/);
});

test('worker spans use starts over dispatch and keep legacy fallback separate from execution evidence',() => {
  const doc = render([
    event(1,'spawn','A',0),event(2,'worker-start','A',2*hour),event(3,'dispatch','A',hour),
    event(4,'finish','A',4*hour),event(5,'retire','A',8*hour),
    event(6,'dispatch','B',hour),event(7,'finish','B',4*hour),
    event(8,'spawn','C',hour),event(9,'retire','C',5*hour),
    event(10,'worker-start','D',3*hour),event(11,'finish','D',5*hour),
  ]);
  const workers = [...doc.querySelectorAll<HTMLElement>('.worker .bar')];
  assert.equal(workers.length,2);
  assert.equal(workers[0].style.left,'25%');
  assert.equal(workers[0].style.width,'25%');
  assert.notEqual(workers[0].style.top,workers[1].style.top);
  const fallback = doc.querySelector<HTMLElement>('.attention .bar')!;
  assert.equal(fallback.style.left,'12.5%');
  assert.match(fallback.title,/B · dispatch: .*03:00:00\.000/);
  assert.match(doc.body.textContent!,/not proof of execution/);
});

test('attempts pair by policy and full subject; missing or reversed endpoints never extend to the run boundary',() => {
  const doc = render([
    event(1,'attempt','A:red:0',hour,{},'fixed'),event(2,'response','A:red:0',2*hour,{exit:75},'fixed'),
    event(3,'attempt','A:red:1',3*hour,{},'fixed'),event(4,'response','A:red:1',4*hour,{},'adaptive'),
    event(5,'worker-start','A',2*hour),event(6,'finish','B',3*hour),
    event(7,'worker-start','C',4*hour),event(8,'finish','C',2*hour),
    event(9,'outcome','orphan',6*hour),event(10,'plan','pending',7*hour),event(11,'stop','shift',8*hour),
  ]);
  assert.equal(doc.querySelectorAll('.bar').length,1);
  assert.match(doc.querySelector<HTMLElement>('.attempt .bar')!.title,/A:red:0.*exit: 75/);
  assert.equal(doc.querySelectorAll('.missing').length,8);
  for (const kind of ['attempt','response','worker-start','finish','plan','outcome']) assert.ok(doc.body.textContent!.includes(`Missing ${kind}`));
  assert.match(doc.body.textContent!,/Reversed timestamps/);
  assert.match(doc.body.textContent!,/do not measure model inference time/);
});

test('empty and coincident records do not invent an observation window',() => {
  assert.match(render([]).body.textContent!,/No events recorded/);
  const doc = render([event(1,'heartbeat','one',0),event(2,'worker-start','x',0),event(3,'finish','x',0)]);
  assert.equal(doc.querySelectorAll('time').length,1);
  assert.equal(doc.querySelector('.bar'),null);
  assert.match(doc.body.textContent!,/No gap to measure/);
  assert.doesNotMatch(doc.documentElement.outerHTML,/NaN|Infinity/);
});

test('standalone document escapes labels, attributes and detail values without embedding scripts or resources',() => {
  const hostile = `</title><script>alert('x')</script>" onmouseover="bad & <img src=x>`;
  const html = activityTimeline(hostile,[event(1,'plan',hostile,0,{scenario:hostile},hostile),event(2,'outcome',hostile,100,{},hostile)]);
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelector('script,img,link,iframe,[onmouseover],[href],[src]'),null);
  assert.doesNotMatch(html,/https?:|url\(/i);
  assert.ok(doc.title.includes(hostile));
  assert.ok(doc.querySelector<HTMLElement>('.bar')!.title.includes(`scenario: ${hostile}`));
  assert.ok(doc.querySelector('tbody')!.textContent!.includes(`${hostile} / ${hostile}`));
});
