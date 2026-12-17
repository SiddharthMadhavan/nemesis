import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ForceLayout } from './forces.js';
import { framing, orientation, type Size } from './map.js';
import type { View } from './instruments.js';
import { workerNode, type Agent, type Point } from './network.js';
import { signals, type Signal } from './signals.js';

export function useReducedMotion() {
  const [media] = useState(() => globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)'));
  const [reduced,set] = useState(media?.matches ?? false);
  useEffect(() => {
    const change = () => set(!!media?.matches);
    media?.addEventListener('change',change);
    return () => media?.removeEventListener('change',change);
  },[media]);
  return reduced;
}

export function useForces(nodes:Agent[],signature:string,pins:Map<string,Point>,selected:string,
  size:Size,zoom:number,reduced:boolean) {
  const [layout] = useState(() => {
    const world = new ForceLayout();
    world.sync(nodes,pins);
    world.settle();
    return world;
  });
  const [positions,paint] = useState(() => new Map(layout.positions));
  const { portrait,panel } = framing(size);
  const width = selected ? (portrait ? panel.height : panel.width)/zoom : 0;
  const height = selected ? (portrait ? panel.width : panel.height)/zoom : 0;
  useLayoutEffect(() => {
    layout.sync(nodes,pins,selected ? { id:selected,width,height } : undefined);
    const frame = () => paint(new Map(layout.positions));
    if (reduced || !window.requestAnimationFrame) {
      layout.settle();
      frame();
      return;
    }
    frame();
    let request:number;
    let last = 0;
    function tick(now:number) {
      // Bound catch-up after a background tab resumes, and stop as soon as forces cool.
      let moving = true;
      if (!last) last = now-17;
      last = Math.max(last,now-66);
      while (moving && now-last >= 1000/60) {
        moving = layout.step();
        last += 1000/60;
      }
      frame();
      if (moving) request = window.requestAnimationFrame(tick);
    }
    request = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(request);
  },[layout,signature,pins,selected,width,height,reduced]);
  return positions;
}

export type Burst = { events:Signal[]; departed:Agent[] };
const quiet:Burst = { events:[],departed:[] };

// Keep only a short-lived visual trace of workers that really retired. Scrubbing
// and reconnecting reconstruct the frame without playing the intervening traffic.
export function useSignals(view:View,positions:Map<string,Point>,portrait:boolean,reduced:boolean) {
  const last = useRef(view);
  const [bursts,set] = useState<Burst[]>([]);
  const timers = useRef(new Set<number>());
  useEffect(() => () => {
    for (const timer of timers.current) window.clearTimeout(timer);
  },[]);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = view;
    if (reduced || view.stale || view.offline || before.seekRevision !== view.seekRevision ||
        (!view.playing && view.frame.status === 'playback')) {
      set(old => old.length ? [] : old);
      return;
    }
    const events = signals(before,view);
    if (!events.length) return;
    const retired = new Set(events.filter(e => e.kind === 'retire').map(e => e.target));
    const departed = before.frame.team?.workers.flatMap(w => {
      const point = positions.get(w.id);
      if (!point || !retired.has(w.id)) return [];
      return [{ ...workerNode(w,before.frame.team!.limits[w.role]), ...orientation(point,portrait) }];
    }) ?? [];
    const batch = { events,departed };
    set(old => [...old,batch]);
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      set(old => old.filter(b => b !== batch));
    },850);
    timers.current.add(timer);
  },[view,reduced]);
  if (!bursts.length) return quiet;
  return { events:bursts.flatMap(b => b.events), departed:bursts.flatMap(b => b.departed) };
}
