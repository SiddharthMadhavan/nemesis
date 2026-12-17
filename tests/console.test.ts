import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Console } from '../dashboard/App.js';
import { teamDemo } from '../dashboard/demo.js';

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
  return { document, click, render, size:(width:number,height:number) => act(() => resize(width,height)) };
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

test('inspector docking refits manual zoom only for a usable width change', t => {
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
