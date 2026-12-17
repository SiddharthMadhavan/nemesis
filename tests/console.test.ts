import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Console } from '../dashboard/App.js';
import { teamDemo } from '../dashboard/demo.js';
import { Control } from '../dashboard/stations.js';
import { frameAt } from '../dashboard/playback.js';
import type { View } from '../dashboard/instruments.js';

function mount(t:TestContext, storage=true) {
  // An opaque origin exercises browsers that deny even reading localStorage.
  const { window } = new JSDOM('<div id="root"></div>',storage ? { url:'http://127.0.0.1:4173/' } : {});
  const { document, Element, HTMLElement, AbortController } = window;
  let resize:(width:number,height:number) => void;
  class ResizeObserver {
    constructor(notify:(entries:{ contentRect:{ width:number; height:number } }[]) => void) {
      resize = (width,height) => notify([{ contentRect:{ width,height } }]);
    }
    observe(target:Element) { assert.ok(target.matches('.map-surface')); }
    disconnect() { /* No native layout observer in jsdom. */ }
  }
  const globals = { window,document,Element,HTMLElement,AbortController,ResizeObserver,IS_REACT_ACT_ENVIRONMENT:true };
  const original = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis,globals);
  const root = createRoot(document.getElementById('root')!);
  t.after(() => {
    act(() => root.unmount());
    window.close();
    for (const key of Object.keys(globals)) {
      if (Object.hasOwn(original,key)) Object.defineProperty(globalThis,key,original[key]);
      else Reflect.deleteProperty(globalThis,key);
    }
  });
  function render(key:string) {
    act(() => root.render(createElement(Console,{ key, run:teamDemo, example:true, offline:false, ids:[], select:() => {} })));
  }
  render('initial');
  function click(label:string) {
    const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    assert.ok(button,label);
    act(() => button.click());
  }
  function project(ms:number,flags:Partial<View>={}) {
    const view:View = { run:teamDemo, frame:frameAt(teamDemo,ms), stale:false, offline:false, demo:true, playing:true, ...flags };
    act(() => root.render(createElement(Control,view)));
  }
  return { window, document, click, render, project, size:(width:number,height:number) => act(() => resize(width,height)) };
}

test('CRT preference survives a remount without changing the run or its playback position', t => {
  const { document,click,render } = mount(t);
  const enabled = () => document.querySelector('.switch')?.getAttribute('aria-pressed');
  const clock = () => document.querySelector('.digits')?.getAttribute('aria-label');
  const end = clock();
  assert.equal(enabled(),'true');
  click('Rewind');
  click('CRT effects');
  assert.equal(enabled(),'false');
  assert.equal(document.querySelector('main.crt'),null);
  assert.equal(clock(),'00:00:00');
  render('reopened');
  assert.equal(enabled(),'false');
  assert.equal(clock(),end);
  click('CRT effects');
  render('restored');
  assert.ok(document.querySelector('main.crt'));
  assert.equal(enabled(),'true');
});

test('CRT switch remains operable when browser storage is unavailable', t => {
  const { document,click } = mount(t,false);
  assert.ok(document.querySelector('main.crt'));
  click('CRT effects');
  assert.equal(document.querySelector('main.crt'),null);
  click('CRT effects');
  assert.ok(document.querySelector('main.crt'));
});

test('inline inspection preserves manual zoom until the map width changes', t => {
  const { document,click,size } = mount(t);
  const zoom = () => Number.parseInt(document.querySelector('output')!.value,10);
  size(900,350);
  const fitted = zoom();
  click('Zoom in');
  const manual = zoom();
  assert.ok(manual > fitted);
  click('Inspect Blue Shift Manager');
  assert.match(document.querySelector('.inspector')!.textContent,/Blue Shift Manager/);
  size(0,350);
  size(900,0);
  size(900,340);
  assert.equal(zoom(),manual);
  size(624,340);
  assert.ok(zoom() < fitted);
  assert.ok(document.querySelector('[data-agent="blue"][aria-pressed="true"]'));
  click('Close inspector');
  size(900,350);
  assert.equal(zoom(),fitted);
  assert.equal(document.querySelector('.inspector'),null);
});

test('hover and inline selection reveal only recorded details; outside click and Escape collapse', t => {
  const { document,window,click,project,size } = mount(t);
  project(70000);
  size(1280,640);
  const worker = document.querySelector<HTMLButtonElement>('[data-agent$="-b0"]')!;
  act(() => worker.focus());
  const preview = document.querySelector('[role="tooltip"]')!.textContent;
  assert.match(preview,/inventory \/ case 01/);
  assert.match(preview,/comparisons · confirmed/);
  assert.match(preview,/Since dispatch · 00:00:19.000/);
  act(() => worker.click());
  assert.ok(document.querySelector('.map-card .inspector'));
  assert.equal(document.querySelectorAll('.linked').length,1);
  assert.ok(document.querySelector('[data-agent="red"].dim'));
  assert.doesNotMatch(document.querySelector('.inspector')!.textContent,/verified|retained locally/i);
  act(() => { document.dispatchEvent(new window.KeyboardEvent('keydown',{ key:'Escape' })); });
  assert.equal(document.querySelector('.inspector'),null);
  click('Inspect Omega Coordinator');
  assert.match(document.querySelector('.inspector')!.textContent,/Run elapsed/);
  act(() => document.querySelector<HTMLElement>('.map-surface')!.click());
  assert.equal(document.querySelector('.map-card'),null);
});

test('running playback spawns and retires workers, keeps archives, and silences jumps and pauses', t => {
  const { document,window,project } = mount(t);
  const count = (selector:string) => document.querySelectorAll(selector).length;
  project(0);
  assert.equal(count('.map-node'),4);
  project(5000);
  assert.equal(count('.map-node.worker'),1);
  assert.equal(count('.pulse.spawn'),1);
  project(9000);
  assert.equal(count('.map-node.worker.busy'),2);
  assert.equal(count('.pulse.dispatch'),4);
  project(40000);
  assert.equal(count('.pulse.inbound.result'),2);
  project(46000);
  assert.equal(count('.map-node.worker'),0);
  assert.equal(count('.departed'),2);
  assert.equal(count('.pulse.discovery'),1);
  const archive = document.querySelector<HTMLSelectElement>('[aria-label="red retired worker logs"]')!;
  act(() => {
    archive.selectedIndex = 1;
    archive.dispatchEvent(new window.Event('change',{ bubbles:true }));
  });
  assert.match(document.querySelector('.inspector')!.textContent,/Retired · reproduced/);
  project(52000,{ seekRevision:1 });
  assert.equal(count('.pulse,.departed'),0);
  assert.equal(count('.map-node.worker.blue'),2);
  project(96000,{ seekRevision:1 });
  assert.equal(count('.pulse.evaluation'),2);
  project(96000,{ playing:false,seekRevision:1 });
  assert.equal(count('.pulse'),0);
  project(0,{ seekRevision:2 });
  assert.equal(count('.inspector,.archives select,.worker,.pulse'),0);
});

test('division folding, pin/release and fit/reset affect only the map', t => {
  const { document,click,project,size } = mount(t);
  project(25000);
  size(390,700);
  const action = (i:number) => act(() => document.querySelectorAll<HTMLButtonElement>('.node-actions button')[i].click());
  click('Inspect Red Shift Manager');
  action(0);
  assert.ok(document.querySelector('[data-agent="red"] .pin'));
  action(1);
  assert.equal(document.querySelectorAll('.map-node.worker').length,0);
  action(1);
  assert.equal(document.querySelectorAll('.map-node.worker').length,2);
  action(0);
  assert.equal(document.querySelector('.pin'),null);
  click('Close inspector');
  const initial = document.querySelector('output')!.value;
  click('Zoom out');
  assert.notEqual(document.querySelector('output')!.value,initial);
  click('Fit to view');
  assert.ok(Number.parseInt(document.querySelector('output')!.value,10)>0);
  click('Reset layout');
  assert.equal(document.querySelector('output')!.value,initial);
  assert.equal(document.querySelector('.digits')!.getAttribute('aria-label'),'00:00:25');
});

test('dragging pins an agent in world space; pan, wheel and reset leave the run untouched', t => {
  const { document,window,click } = mount(t);
  const surface = document.querySelector<HTMLElement>('.map-surface')!;
  const node = document.querySelector<HTMLElement>('[data-agent="red"]')!;
  const scene = document.querySelector<HTMLElement>('.scene')!;
  const original = node.style.transform;
  const camera = scene.style.transform;
  const capture = t.mock.fn();
  surface.setPointerCapture = capture;
  function send(target:HTMLElement,type:string,x:number) {
    const event = new window.MouseEvent(type,{ bubbles:true,buttons:1,clientX:x,clientY:80 });
    Object.assign(event,{ pointerId:1,isPrimary:true });
    act(() => { target.dispatchEvent(event); });
  }
  send(node,'pointerdown',200);
  send(surface,'pointermove',202);
  assert.equal(node.style.transform,original);
  send(surface,'pointermove',320);
  send(surface,'pointerup',320);
  assert.equal(capture.mock.callCount(),1);
  assert.ok(node.querySelector('.pin'));
  assert.notEqual(node.style.transform,original);
  send(surface,'pointerdown',300);
  send(surface,'pointermove',350);
  send(surface,'pointerup',350);
  assert.notEqual(scene.style.transform,camera);
  const zoom = document.querySelector('output')!.value;
  act(() => { surface.dispatchEvent(new window.WheelEvent('wheel',{ deltaY:-1 })); });
  assert.notEqual(document.querySelector('output')!.value,zoom);
  click('Reset layout');
  assert.equal(scene.style.transform,camera);
  assert.equal(node.querySelector('.pin'),null);
  assert.equal(document.querySelector('.digits')!.getAttribute('aria-label'),'00:01:45');
});

test('spawn animation starts at its manager, cools to idle and stops under reduced motion', t => {
  const { window,document,project } = mount(t);
  const media = new window.EventTarget();
  let reduce = false;
  Object.defineProperty(media,'matches',{ get:() => reduce });
  Object.assign(window,{ matchMedia:() => media });
  const frames = new Map<number,FrameRequestCallback>();
  let sequence = 0;
  window.requestAnimationFrame = fn => { frames.set(++sequence,fn); return sequence; };
  window.cancelAnimationFrame = id => { frames.delete(id); };
  project(0);
  project(5000);
  const worker = document.querySelector<HTMLElement>('.map-node.worker')!;
  const origin = worker.style.transform;
  let time = 0;
  while (frames.size) {
    const [id,frame] = [...frames][0];
    frames.delete(id);
    time += 17;
    assert.ok(time < 3000);
    act(() => frame(time));
  }
  assert.notEqual(worker.style.transform,origin);
  project(9000);
  assert.ok(frames.size);
  reduce = true;
  act(() => { media.dispatchEvent(new window.Event('change')); });
  assert.equal(frames.size,0);
  project(46000);
  assert.equal(document.querySelector('.pulse,.departed,.map-node.worker'),null);
});
