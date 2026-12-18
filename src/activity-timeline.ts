export type TimelineEvent = {
  seq:number; at:number; kind:string; policy:string|null; subject:string; detail:Record<string,unknown>;
};

type Pair = { start?:TimelineEvent; end?:TimelineEvent };
type Position = (at:number) => number;

const escape = (text:string) => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;');
const utc = (at:number) => new Date(at).toISOString();
const stamp = (e:TimelineEvent) => `${utc(e.at)} · #${e.seq}`;
const name = (e:TimelineEvent) => e.policy === null ? e.subject : `${e.policy} / ${e.subject}`;

function elapsed(ms:number) {
  const pad = (n:number) => String(Math.floor(n)).padStart(2,'0');
  return `${pad(ms/3600000)}:${pad(ms/60000%60)}:${pad(ms/1000%60)}.${String(ms%1000).padStart(3,'0')}`;
}

function notes(e:TimelineEvent) {
  return ['session','pid','uptimeMs','commit','reason','action','activeWorkers','scenarios','queueDepth',
    'completedAssignments','checkpoint','scenario','module','strategy','producer','decision','outcome','exit','before','after']
    .filter(key => e.detail[key] != null).map(key => {
      const value = e.detail[key];
      return `${key}: ${Array.isArray(value) ? value.join(', ') || 'none' : value}`;
    }).join(' · ');
}

// Ledger insertion order need not follow event time. Prefer worker-start over dispatch in either order.
function pairs(events:readonly TimelineEvent[],from:string,to:string) {
  const grouped = new Map<string,Pair>();
  for (const event of events) {
    if (event.kind !== from && event.kind !== to && !(from === 'worker-start' && event.kind === 'dispatch')) continue;
    const key = JSON.stringify([event.policy,event.subject]);
    const pair = grouped.get(key) ?? {};
    if (event.kind === to) pair.end = event;
    else if (event.kind === from || !pair.start) pair.start = event;
    grouped.set(key,pair);
  }
  return [...grouped.values()];
}

function point(position:Position,event:TimelineEvent,title:string,shape:string) {
  return `<i class="${shape}" style="left:${position(event.at)}%" title="${escape(title)}"></i>`;
}

function lane(label:string,tone:string,marks:string[],levels = 0) {
  if (!marks.length) return '';
  const height = Math.max(32,levels*8+8);
  return `<div class="lane ${tone}"><b>${label} <small>${marks.length}</small></b><div class="track" style="height:${height}px">${marks.join('')}</div></div>`;
}

function table(title:string,headings:string[],rows:string[]) {
  if (!rows.length) return '';
  return `<details><summary>${title} · ${rows.length}</summary><div class="scroll"><table><thead><tr>${headings.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div></details>`;
}

function row(...cells:string[]) {
  return `<tr>${cells.map(text => `<td>${escape(text)}</td>`).join('')}</tr>`;
}

function span(start?:TimelineEvent,end?:TimelineEvent) {
  if (!start || !end) return 'Unknown';
  return end.at < start.at ? 'Reversed timestamps' : elapsed(end.at-start.at);
}

function intervals(position:Position,label:string,tone:string,data:Pair[],from:string,to:string) {
  const rows:string[] = [];
  // Separate concurrent intervals; cap chart height for dense runs. Tables retain every pair.
  const freeAt:number[] = [];
  const marks = data.map(({start,end}) => {
    const subject = name((start ?? end)!);
    const left = start ? stamp(start) : `Missing ${from}`;
    const right = end ? stamp(end) : `Missing ${to}`;
    const result = span(start,end);
    const info = [start && notes(start),end && notes(end)].filter(Boolean).join(' · ');
    rows.push(row(subject,left,right,result,info));
    const title = `${subject} · ${from}: ${left} → ${to}: ${right} · ${result} · ${info}`;
    if (!start || !end) return point(position,(start ?? end)!,title,'missing');
    if (end.at < start.at) return point(position,start,title,'missing')+point(position,end,title,'missing');
    if (end.at === start.at) return point(position,start,title,'dot');
    const x = position(start.at);
    const available = freeAt.findIndex(at => at <= start.at);
    const slot = available < 0 ? Math.min(freeAt.length,7) : available;
    freeAt[slot] = Math.max(freeAt[slot] ?? end.at,end.at);
    return `<i class="bar" style="left:${x}%;width:${position(end.at)-x}%;top:${slot*8+5}px" title="${escape(title)}"></i>`;
  });
  return { chart:lane(label,tone,marks,freeAt.length), records:table(label,['Policy / subject',from+' · UTC',to+' · UTC','Elapsed','Details'],rows) };
}

function samples(position:Position,events:TimelineEvent[]) {
  const rows:string[] = [];
  let widest = 1;
  const marks = events.map((event,index) => {
    const previous = events[index-1];
    const gap = previous ? event.at-previous.at : 0;
    if (previous && gap > events[widest].at-events[widest-1].at) widest = index;
    const info = notes(event);
    rows.push(row(stamp(event),previous ? elapsed(gap) : '—',info));
    return point(position,event,`${stamp(event)} · ${info}`,'sample');
  });
  const left = events[widest-1], right = events[widest];
  const gap = right ? `Longest gap between heartbeat samples: <strong>${elapsed(right.at-left.at)}</strong> (${utc(left.at)} → ${utc(right.at)}).`
    : `Heartbeat samples: ${events.length}. No gap to measure.`;
  return { chart:lane('Heartbeats','process',marks),records:table('Heartbeats',['UTC','Since previous','Sample'],rows),gap };
}

function axis(first:number,last:number) {
  const steps = Math.min(8,last-first);
  const ticks = Array.from({length:steps+1},(_,i) => {
    const at = first+Math.round((last-first)*i/(steps || 1));
    const time = utc(at).split('T')[1].slice(0, last-first < 8000 ? 12 : 8);
    return `<time style="left:${(at-first)/(last-first || 1)*100}%" datetime="${utc(at)}">${time}</time>`;
  });
  return `<div class="lane"><b>UTC</b><div class="axis">${ticks.join('')}</div></div>`;
}

function milestones(position:Position,label:string,tone:string,events:TimelineEvent[]) {
  const rows:string[] = [];
  const marks = events.map(event => {
    const cells = [stamp(event),event.kind,name(event),notes(event)];
    rows.push(row(...cells));
    return point(position,event,cells.join(' · '),'dot');
  });
  return { chart:lane(label,tone,marks),records:table(label,['UTC','Event','Subject','Details'],rows) };
}

function coordinator(position:Position,events:TimelineEvent[]) {
  const sessions = pairs(events,'coordinator-start','coordinator-end');
  const starts:string[] = [],ends:string[] = [],rows:string[] = [];
  for (const {start,end} of sessions) {
    const id = (start ?? end)!.subject;
    const left = start ? stamp(start) : 'Missing coordinator-start';
    const right = end ? stamp(end) : 'Missing coordinator-end';
    if (start) starts.push(point(position,start,`${id} · ${left} · ${notes(start)}`,'dot'));
    if (end) ends.push(point(position,end,`${id} · ${right} · ${notes(end)}`,'dot'));
    rows.push(row(id,left,start ? notes(start) : '—',right,end ? notes(end) : '—'));
  }
  const chart = lane('Starts / restarts','process',starts)+lane('Coordinator ends','attention',ends);
  return { chart,records:table('Coordinator sessions',['Session','Start · UTC','Start sample','End · UTC','End sample'],rows) };
}

export function activityTimeline(id:string,events:readonly TimelineEvent[]):string {
  const title = `Activity timeline · ${escape(id)}`;
  const header = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${style}</style></head><body><main>
    <header><small>NEMESIS &nbsp; / &nbsp; LEDGER EVIDENCE</small><h1>${title}</h1>`;
  const footer = '</main></body></html>';
  if (!events.length) return `${header}</header><p>No events recorded.</p>${footer}`;
  const ordered = [...events].sort((a,b) => a.at-b.at || a.seq-b.seq);
  const first = ordered[0].at, last = ordered[ordered.length-1].at;
  const position = (at:number) => (at-first)/(last-first || 1)*100;
  const select = (...kinds:string[]) => ordered.filter(e => kinds.includes(e.kind));
  const heartbeats = samples(position,select('heartbeat'));
  const workers = pairs(ordered,'worker-start','finish');
  const lanes = [
    milestones(position,'Run boundaries','process',select('start','stop')),
    coordinator(position,ordered),heartbeats,
    milestones(position,'Interventions','attention',select('intervention')),
    intervals(position,'Tasks','task',pairs(ordered,'plan','outcome'),'plan','outcome'),
    milestones(position,'Task events','task',select('baseline','queued','consume')),
    milestones(position,'Assignments','worker',select('spawn','dispatch','retire')),
    intervals(position,'Workers','worker',workers.filter(p => p.start?.kind !== 'dispatch'),'worker-start','finish'),
    intervals(position,'Dispatch fallback','attention',workers.filter(p => p.start?.kind === 'dispatch'),'dispatch','finish'),
    intervals(position,'Attempts','attempt',pairs(ordered,'attempt','response'),'attempt','response'),
  ];
  return `${header}<p>${utc(first)} → ${utc(last)} &nbsp; · &nbsp; ${events.length} events</p></header>
    <section><h2>Recorded activity</h2><div class="scroll"><div class="chart">${axis(first,last)}${lanes.map(l => l.chart).join('')}</div></div>
    <p>${heartbeats.gap} Coordinator marks are discrete observations, not continuous uptime. A gap does not prove downtime.</p>
    <p>Bars connect recorded endpoints only: plan → outcome, worker-start → finish, attempt → response. Dispatch → finish is a fallback without a recorded worker start, not proof of execution. These intervals may overlap and do not measure model inference time.</p>
    <p>Dots mark single events or coincident endpoints. Open circles indicate missing or reversed endpoints. Hover for UTC times or expand the records below.</p></section>
    <h2>Records <small>UTC · # ledger sequence</small></h2>${lanes.map(l => l.records).join('')}${footer}`;
}

const style = `
*{box-sizing:border-box}
body{margin:0;background:#f0f3f6;color:#132b3d;font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1440px;margin:auto;padding:clamp(12px,3vw,40px)}
header{padding:24px;background:#112d40;color:white;border-left:7px solid #3dc4ac;overflow-wrap:anywhere}
header small{letter-spacing:.15em;color:#88ead8}h1{margin:6px 0;font-size:clamp(22px,3vw,34px)}header p{margin:0}
h2{font-size:19px}small{font-weight:600;font-size:12px}h2 small{color:#576875;margin-left:10px}
section,details{background:white;border:1px solid #d9e0e6;padding:0 20px;margin:8px 0}
section p{font-size:14px;color:#405568}.scroll{overflow:auto}.chart{min-width:980px;padding:0 47px 10px 0}
.lane{display:grid;grid-template-columns:200px 1fr;align-items:center;min-height:42px;color:var(--ink,#132b3d)}
.lane b{font-size:14px}.lane small{color:#576875;margin-left:5px}.axis,.track{position:relative;height:32px}
.axis time{position:absolute;transform:translateX(-50%);font:12px/32px monospace}
.track{background:repeating-linear-gradient(to right,#d8e1e8 0 1px,transparent 1px 12.5%),#f5f8fa}
.process{--ink:#126555}.attention{--ink:#b4490b}.worker{--ink:#185ca0}.task{--ink:#505d70}.attempt{--ink:#7048a0}
i{position:absolute;background:currentColor}.bar{height:6px;opacity:.85;min-width:1px}
.dot,.missing{top:12px;width:8px;height:8px;border-radius:50%;transform:translateX(-50%)}
.missing{background:white;border:2px solid;z-index:1}.sample{width:2px;height:5px;top:4px}.sample:nth-child(3n+2){top:13px}.sample:nth-child(3n){top:22px}
i:hover{outline:2px solid #112d40;z-index:2}summary{cursor:pointer;padding:14px 0;font-weight:650}
table{border-collapse:collapse;width:100%;font-size:13px;text-align:left;margin-bottom:14px}
th,td{border-top:1px solid #d9e0e6;padding:9px;vertical-align:top;overflow-wrap:anywhere;min-width:140px}
th{background:#f0f3f6}tr:nth-child(even){background:#f7f9fb}
@media print{body{print-color-adjust:exact}main{padding:0}.chart{min-width:0}.lane{grid-template-columns:155px 1fr}.axis time{font-size:9px}}
`;
