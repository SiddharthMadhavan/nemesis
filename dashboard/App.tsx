import { useEffect, useState } from 'react';
import { ChevronDown, Cpu, FlaskConical, History, Pause, Play, Radar, Radio, RotateCcw, ShieldCheck, Signal, Target, Wrench } from 'lucide-react';
import { Mark } from './Art.js';
import { demo, teamDemo } from './demo.js';
import type { Feed, Run } from './schema.js';
import { clock, duration, frameAt, liveTime, pad } from './playback.js';
import { Command, Control, Omega, Quality, Strategy } from './stations.js';
import type { View } from './instruments.js';

const stations = [
  ['Shift control',Radar,Control], ['Red command',Target,(view:View) => <Command view={view} red/>],
  ['Blue command',Wrench,(view:View) => <Command view={view} red={false}/>], ['Strategy lab',FlaskConical,Strategy],
  ['Omega core',Cpu,Omega], ['Quality monitor',ShieldCheck,Quality],
] as const;

function useFeed() {
  const [selected, select] = useState('');
  const [feed, setFeed] = useState<Feed>();
  const [offline,setOffline] = useState(false);
  useEffect(() => {
    let disposed = false;
    let timeout:number;
    const controller = new AbortController();
    async function refresh() {
      try {
        const query = selected && !selected.startsWith(':') ? `?id=${encodeURIComponent(selected)}` : '';
        const response = await fetch(`/api/runs${query}`, { signal:AbortSignal.any([controller.signal,AbortSignal.timeout(5000)]) });
        if (!response.ok) throw Error('Telemetry unavailable');
        const data:Feed = await response.json();
        if (disposed) return;
        if (selected && !selected.startsWith(':') && !data.run) throw Error('Run unavailable');
        setFeed(data);
        setOffline(false);
        if (!selected && data.run) select(data.run.id);
      } catch { if (!disposed) setOffline(true); }
      finally { if (!disposed) timeout = window.setTimeout(refresh,2000); }
    }
    void refresh();
    return () => { disposed = true; controller.abort(); clearTimeout(timeout); };
  },[selected]);
  const example = selected.startsWith(':') || (!selected && feed && !feed.run);
  const run = selected === ':teams' ? teamDemo : example ? demo : feed?.run;
  return { run, example:!!example, offline, select, ids:feed?.ids ?? [] };
}

export function App() {
  const feed = useFeed();
  return feed.run ? <Console key={`${feed.example}:${feed.run.id}`} {...feed} run={feed.run}/> :
    <div className="boot"><Mark/><h1>Nemesis // {feed.offline ? 'Reconnecting' : 'Linking'}</h1>
      {feed.offline && <button onClick={() => feed.select(':demo')}>Open demo</button>}</div>;
}

const crtKey = 'nemesis.crt';
function useCrt() {
  const [enabled,setEnabled] = useState(() => {
    try { return globalThis.window?.localStorage.getItem(crtKey) !== 'off'; }
    catch { return true; }
  });
  function toggle() {
    setEnabled(!enabled);
    try { window.localStorage.setItem(crtKey,enabled ? 'off' : 'on'); }
    catch { /* Storage is optional in restricted browser profiles. */ }
  }
  return { enabled,toggle };
}

type ConsoleProps = ReturnType<typeof useFeed> & { run:Run };
export function Console({ run, example, offline, select, ids }:ConsoleProps) {
  const crt = useCrt();
  const [station,setStation] = useState(0);
  const [now,setNow] = useState(Date.now);
  const [cursor,seek] = useState<number | null>(null);
  const [seekRevision,markSeek] = useState(0);
  function scrub(ms:number) {
    markSeek(n => n+1);
    seek(ms);
  }
  const [speed,setSpeed] = useState(20);
  const [playing,play] = useState(false);
  const total = duration(run);
  const running = run.status === 'running';
  useEffect(() => {
    if (!running || offline) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()),500);
    return () => clearInterval(timer);
  },[running,offline]);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const tick = performance.now();
      const step = (tick-last)*speed;
      last = tick;
      seek(prev => Math.min(total,(prev ?? 0)+step));
    },100);
    return () => clearInterval(timer);
  },[playing,speed,total]);
  useEffect(() => { if (cursor === total) play(false); },[cursor,total]);
  const live = liveTime(run,now);
  const elapsed = running ? live.elapsed : cursor ?? total;
  const frame = frameAt(run,elapsed);
  const view:View = { run, frame, stale:live.stale, offline, demo:example, playing, seekRevision };
  const Screen = stations[station][2];
  const source = example ? 'Demo' : !running ? 'Historical' : offline || live.stale ? 'Last known' : 'Live snapshot';
  function toggle() {
    if (elapsed >= total) scrub(0);
    play(!playing);
  }
  const tactical = station === 0;
  return <main className={`${crt.enabled ? 'crt' : ''}${tactical ? ' tactical' : ''}`}>
    <header className="mast"><div className="brand"><Mark/><h1>Nemesis</h1><i aria-hidden="true">{'//'}</i><b>Night shift control</b></div>
      <button className="switch" aria-label="CRT effects" aria-pressed={crt.enabled} onClick={crt.toggle}>
        <span aria-hidden="true"/> CRT {crt.enabled ? 'On' : 'Off'}
      </button>
      <div className="source"><span className={`badge ${source === 'Live snapshot' ? 'green' : ''}`}>{running ? <Radio/> : <History/>}{source}</span>
        <label className="picker"><select aria-label="Run" value={example ? (run.team ? ':teams' : ':demo') : run.id} onChange={e => select(e.target.value)}>
          {ids.map(id => <option key={id}>{id}</option>)}<option value=":demo">Training demo</option><option value=":teams">Team demo</option></select><ChevronDown size={16}/></label>
        <Signal size={21} className={offline ? 'red' : 'green'} aria-label={offline ? 'Disconnected' : 'API connected'}/></div>
    </header>
    <nav aria-label="Stations">{tactical ? <label className="station-picker">
      <select aria-label="Station" value={station} onChange={e => setStation(Number(e.target.value))}>
        {stations.map(([title],i) => <option value={i} key={title}>{title}</option>)}
      </select><ChevronDown size={15}/></label> : stations.map(([title,Icon],i) => <button key={title} className={`tab tab-${i}`} aria-pressed={station === i} onClick={() => setStation(i)}>
      <Icon size={19}/>{title}<span>{pad(i+1)}</span></button>)}</nav>
    <div className="transport"><div className="run-state"><strong>{frame.status}</strong><em>/</em>{run.mode}<em>/</em>{new Date(run.started).toISOString().slice(0,10)}</div>
      {running ? <span>{live.stale ? 'Stale dispatch · last recorded time' : 'Dispatch snapshot · no heartbeat'}</span> :
        <div className="player"><button title="Rewind" aria-label="Rewind" onClick={() => { scrub(0); play(false); }}><RotateCcw/></button>
          <button title={playing ? 'Pause' : 'Play'} onClick={toggle} disabled={!total} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause/> : <Play/>}</button>
          <span>Playback</span><input aria-label="Playback position" type="range" min={0} step={1} max={total} value={Math.floor(elapsed)} onChange={e => scrub(Number(e.target.value))}/>
          <time>{clock(elapsed)} / {clock(total)}</time><select aria-label="Playback speed" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
            {[1,5,20,60,300].map(n => <option key={n} value={n}>{n}×</option>)}</select></div>}
    </div>
    {offline && <div className="warning" role="status">Telemetry disconnected · retrying automatically · {example ? 'synthetic demo' : 'last available snapshot'}</div>}
    <div className="station" key={station}><Screen {...view}/></div>
    <footer><span>Nemesis / {example ? 'Synthetic data' : run.rehearsal ? 'Paired rehearsal' : 'Public portfolio'}</span><div/><span>Read only &nbsp; // &nbsp; Telemetry v{run.version}</span></footer>
  </main>;
}
