import { ArrowRight, ChartSpline, Cpu, ExternalLink, FlaskConical, GitBranch, History, Layers, Radar, ShieldCheck, Target, Wrench } from 'lucide-react';
import { FeedPanel, Gate, Meter, Metric, Panel, Stats, Topology, stateLabel, type View } from './instruments.js';
import { CommandMap } from './CommandMap.js';
import { Timer } from './Art.js';
import { clock, historicalDraft, pad, rewards, startOf, sum, utc, type Frame } from './playback.js';
import type { Row } from './schema.js';
import type { WorkerRecord } from '../src/team-telemetry.js';
import { Workers } from './Workers.js';
import { hourMs } from '../src/portfolio-limits.js';
import { Pipeline } from './Pipeline.js';

export function Control(view:View) {
  const { frame,run } = view;
  const arm = frame.arm;
  return <div className="shift">
    <CommandMap view={view}/>
    <Pipeline frame={frame}/>
    <div className="elapsed"><small>Shift elapsed / {(run.deadline-run.started)/hourMs}h</small><Timer ms={frame.elapsed}/></div>
    <div className="operations"><Stats frame={frame}/>
      <div className="checks">{arm ? <><small>{arm.scenario} · {arm.policy}</small>
        <span>Checks {arm.initial} → <b className="green">{arm.passed}/16</b></span></> : 'No benchmark baseline recorded.'}</div>
      <div className="cloud"><small>SonarQube</small>{run.cloud.replace('-', ' ')}</div>
    </div>
    <FeedPanel view={view}/>
  </div>;
}

function Trials({ frame, red=false }:{ frame:Frame; red?:boolean }) {
  if (frame.team) return <Panel title="Wave outcomes" icon={Wrench} extra={<span className="tag">{frame.history.length} waves</span>}>
    <div className="scroll"><table><thead><tr><th>UTC</th><th>Scenario</th><th>Policy</th><th>Winning worker</th><th>Patch digest</th><th>Checks</th><th>Validation</th></tr></thead>
      <tbody>{[...frame.history].reverse().map(t => <tr key={t.trialId}><td>{utc(t.finished)}</td><td>{t.scenario}</td><td>{t.policy}</td>
        <td>{frame.team?.workers.find(w => w.trialId === t.trialId && w.decision === 'retain')?.id ?? '—'}</td>
        <td title={t.candidate ?? ''}>{t.candidate?.slice(0,12) ?? '—'}</td><td>{t.before} → {t.after}</td><td>{validation(t)}</td>
      </tr>)}</tbody></table></div>{!frame.history.length && <p>Awaiting a completed wave.</p>}
  </Panel>;
  return <Panel title={red ? 'Discovery history' : 'Candidate validation'} icon={red ? Radar : Wrench} extra={<span className="tag">{frame.history.length} trials</span>}>
    <div className="scroll"><table><thead><tr><th>UTC</th><th>Scenario</th><th>Policy</th><th>Case</th><th>Strategy</th>
      <th>{red ? 'Baseline' : 'Patch digest'}</th><th>{red ? 'Lost checks' : 'Checks'}</th><th>{red ? 'Red reward' : 'Validation'}</th></tr></thead>
      <tbody>{[...frame.history].reverse().map(t => <tr key={t.trialId}><td>{utc(t.finished)}</td><td>{t.scenario}</td><td>{t.policy}</td><td>{pad(t.index+1)}</td>
        <td className={red ? 'red' : 'blue'}>{red ? t.red : t.blue}</td>
        {red ? <><td>{t.reproduced ? 'Reproduced ×2' : t.falsePositive ? 'False positive' : 'Unconfirmed'}</td><td>{t.regressions}</td><td>{Number(t.reproduced)}</td></>
          : <><td title={t.candidate ?? ''}>{t.candidate?.slice(0,12) ?? '—'}</td><td>{t.before} → {t.after}</td>
            <td className={t.improved ? 'green' : ''}>{validation(t)}</td></>}
      </tr>)}</tbody></table></div>{!frame.history.length && <p>Awaiting a completed trial.</p>}
  </Panel>;
}
function validation(t:Row) {
  if (t.review) return 'Review';
  if (t.improved) return 'Retained locally';
  if (t.suiteFailure) return 'Suite failure';
  if (t.regressions) return `${t.regressions} checks lost`;
  if (!t.candidate) return 'No candidate';
  return t.snapshot ? 'No gain' : 'Not scored';
}
function Frequency({ rows, role }:{ rows:Row[]; role:'red' | 'blue' }) {
  const options = role === 'red' ? ['boundaries','money'] : ['comparisons','rounding'];
  return <div className={`frequency ${role}`}>{options.map(option => {
    const selected = rows.filter(t => t[role] === option);
    const score = rewards(selected,role);
    return <div key={option}><div className="pair"><b>{option}</b><span>{selected.length} {selected.length === 1 ? 'plan' : 'plans'} · {score.wins}/{score.attempts} wins</span></div>
      <Meter max={30} value={rows.length ? Math.round(selected.length * 30 / rows.length) : 0}/></div>;
  })}</div>;
}
function Allocation({ workers, role }:{ workers:WorkerRecord[]; role:WorkerRecord['role'] }) {
  const rows = workers.filter(w => w.role === role);
  const reasons = [...new Set(rows.map(w => w.reason))];
  return <div className={`frequency ${role}`}>
    <div className="pair"><b>{role} allocation</b><span>{rows.length} assigned</span></div>
    {!!rows.length && <span>{reasons.map(reason => `${reason} ${rows.filter(w => w.reason === reason).length}`).join(' · ')}</span>}
    {[...new Set(rows.map(w => w.strategy))].map(strategy => {
      const assigned = rows.filter(w => w.strategy === strategy);
      const credited = assigned.filter(w => w.decision === 'credit').length;
      const verified = assigned.filter(w => w.outcome === 'verified').length;
      const retained = assigned.filter(w => w.decision === 'retain').length;
      return <div key={strategy}><div className="pair"><b>{strategy}</b><span>{assigned.length} assigned · {role === 'red' ? `${credited} credited` : `${verified} verified · ${retained} retained`}</span></div>
        <Meter max={30} value={Math.round(assigned.length * 30 / rows.length)}/></div>;
    })}
  </div>;
}

function TeamCommand({ view, role, workers }:{ view:View; role:WorkerRecord['role']; workers:WorkerRecord[] }) {
  const red = role === 'red';
  const rows = workers.filter(w => w.role === role);
  return <div className="stack"><div className="two">
    <Panel title={`${role} Shift Manager`} icon={red ? Radar : Wrench} styleName={role} extra={<span className="tag">{stateLabel(view)}</span>}>
      <Workers view={view} role={role}/>
    </Panel>
    <Panel title="Worker results" icon={Target}>
      <Allocation workers={rows} role={role}/>
      <div className="stats"><Metric label={red ? 'Credited' : 'Verified'} value={rows.filter(w => red ? w.decision === 'credit' : w.outcome === 'verified').length}/>
        <Metric label={red ? 'Duplicates' : 'Retained'} value={rows.filter(w => red ? w.outcome === 'duplicate' : w.decision === 'retain').length}/>
        <Metric label="Failed" value={rows.filter(w => w.outcome === 'failed').length}/></div>
      <p>{red ? 'Only unique reproductions earn credit. Duplicate findings do not.' : 'Verified candidates compete for one local retention per wave. 0 Cloud accepted.'}</p>
    </Panel></div><Trials frame={view.frame}/></div>;
}

export function Command({ view, red }:{ view:View; red:boolean }) {
  const role = red ? 'red' : 'blue';
  const { frame:f } = view;
  if (f.team) return <TeamCommand view={view} role={role} workers={f.team.workers}/>;
  const rows = f.history;
  const r = rewards(rows,role);
  const usage = rows.map(t => red ? t.redUsage : t.blueUsage);
  return <div className="stack"><div className="two">
    <Panel title={`${role} command`} icon={red ? Radar : Wrench} styleName={role} extra={<span className="tag">{stateLabel(view)}</span>}>
      <div className="strategy-summary">{red ? <Radar size={68}/> : <Wrench size={68}/>}<div><small>{f.active ? 'Selected' : 'Last'} strategy</small><h3>{f.active?.plan[role] ?? f.last?.[role] ?? '—'}</h3>
        <b>{f.arm?.scenario ?? '—'} / {f.arm?.policy ?? '—'}</b><p>{red ? 'Reward: matching failure twice' : 'Reward: gain after reproduction'}</p></div></div>
      <div className="stats"><Metric label="Rewards" value={`${r.wins}/${r.attempts}`}/><Metric label="Win rate" value={r.rate}/>
        <Metric label={red ? 'False positives' : 'Proposed'} value={pad(rows.filter(t => red ? t.falsePositive : t.candidate).length)}/></div>
    </Panel>
    <Panel title="Strategy selection" icon={Target}><Frequency rows={rows} role={role}/>
      <div className="stats"><Metric label="Attempts" value={sum(usage,t => t.attempts)}/><Metric label="Steps reported" value={sum(usage,t => t.reportedSteps)}/><Metric label="Unreported" value={sum(usage,t => t.unreported)}/></div>
      <p>{red ? `Scored candidates lost ${f.regressions} public checks. Protected suite failures: ${f.suites}.` : `${f.repairs} locally retained · 0 Cloud accepted. The portfolio cannot publish.`}</p>
    </Panel></div><Trials frame={f} red={red}/></div>;
}

const policies = ['adaptive','fixed'] as const;
function Benchmarks({ frame }:{ frame:Frame }) {
  return <Panel title="Benchmark correctness" icon={Layers}><div className="scroll"><table>
    <thead><tr><th>Scenario</th><th>Policy</th><th>{frame.team ? 'Waves' : 'Trials'}</th><th>Initial</th><th>Current</th><th>Gain</th><th>Public checks</th></tr></thead>
    <tbody>{frame.results.map(a => <tr key={a.scenario+a.policy}><td>{a.scenario}</td><td>{a.policy}</td><td>{a.trials}</td><td>{a.initial}/16</td><td>{a.passed}/16</td>
      <td>+{a.passed-a.initial}</td><td className="green"><Meter value={a.passed}/></td></tr>)}</tbody></table></div>
    {!frame.results.length && <p>No baseline recorded.</p>}</Panel>;
}

export function Strategy({ frame:f }:View) {
  const adaptive = f.history.filter(t => t.policy === 'adaptive');
  const first = new Set(adaptive.map(t => t.red)).size;
  const blueFirst = adaptive.filter((t,i) => !adaptive.slice(0,i).some(p => p.red === t.red && p.blue === t.blue && p.reproduced)).length;
  return <div className="stack"><div className="two">{policies.map(policy => {
    const rows = f.history.filter(t => t.policy === policy);
    const ids = new Set(rows.map(t => t.trialId));
    if (f.active?.policy === policy) ids.add(f.active.trialId);
    for (const t of f.pipeline?.pending ?? []) if (t.policy === policy) ids.add(t.trialId);
    const workers = f.team?.workers.filter(w => ids.has(w.trialId));
    return <Panel key={policy} title={`${policy} policy`} icon={policy === 'adaptive' ? FlaskConical : ChartSpline} extra={<span className="tag">{clock(sum(rows,t => t.elapsedMs))}</span>}>
      <div className="stats"><Metric label={workers ? 'Waves' : 'Trials'} value={rows.length}/><Metric label="Repairs" value={rows.filter(t => t.improved).length}/><Metric tint="green" label="Checks gained" value={`+${sum(rows,t => t.after - t.before)}`}/></div>
      {workers ? <><Curve rows={rows} workers={workers}/><Allocation workers={workers} role="red"/><Allocation workers={workers} role="blue"/></> :
        <><Curve rows={rows}/><Frequency rows={rows} role="red"/><Frequency rows={rows} role="blue"/></>}
    </Panel>;
  })}</div>
    {f.team ? <Panel title="Allocation decisions" icon={Target}>
      <p>Recorded assignments include {f.pipeline ? 'all open trials' : 'the current wave'}. Red earns credit for unique findings. Blue verification is distinct from winning the single retained patch. Wave scores include completed waves only.</p>
    </Panel> : <Panel title="Exploration vs exploitation" icon={Target} extra={<span className="tag">Adaptive · proxy</span>}>
      <p><b className="red">Red {first} untried / {adaptive.length-first} repeat</b> &nbsp; · &nbsp; <b className="blue">Blue {blueFirst} untried / {adaptive.length-blueFirst} repeat</b></p>
      <p>First vs previously rewarded or evaluated choices across scenarios. Blue history is conditional on reproduction within a Red strategy. Repeat choices can still explore. Partial comparisons do not establish superiority.</p>
    </Panel>}<Benchmarks frame={f}/></div>;
}

export function Omega(view:View) {
  const { frame:f } = view;
  const receipts = f.history.flatMap(t => t.omega ? [t.omega] : []);
  return <div className="stack"><div className="core"><Topology view={view} omega/>
    <Panel title="Workflow state" icon={Cpu} extra={<span className="tag">{f.status}</span>}>
      <div className="stats"><Metric label="Outcomes" value={f.history.length}/><Metric label="Journaled" value={receipts.length ? sum(receipts,r => r.journaled) : '—'}/>
        <Metric label="Replayed" value={receipts.length ? sum(receipts,r => r.replayed) : '—'}/></div>
      <p>{f.team ? 'Wave' : 'Trial'} activity counts reported for {receipts.length}/{f.history.length} outcomes. Missing counts are unknown.</p>
      <p>Observer: {view.offline ? 'link down · retrying' : view.stale ? 'snapshot stale · awaiting update' : 'connected'}. Dispatch records do not confirm worker liveness.</p>
      {f.active && <p>{f.team ? 'Wave' : 'Trial'} ID: <code>{f.active.trialId}</code>{!f.team && ` · case ${pad(f.active.plan.index + 1)}`}</p>}
      <div className="drill"><small>Recovery drill · 16 Dec 2026 · separate run</small>
        <div>15 persisted <ArrowRight/> Stop <ArrowRight/> 15 replayed</div><span>public-proof-01-2 · one outcome counted</span></div>
    </Panel></div>
    <Panel title="Durable checkpoint timeline" icon={History} extra={<span className="tag">UTC</span>}>
      <div className="timeline"><div><time>{utc(view.run.started)}</time>Start · run binding</div>
      {f.history.map(t => <div key={t.trialId}><time>{utc(startOf(t))} → {utc(t.finished)}</time>{t.scenario} / {t.policy} · plan → outcome
        {t.omega && <b>{t.omega.journaled} journaled · {t.omega.replayed} replayed</b>}</div>)}
      {f.active && <div><time>{f.active.policy}</time>{f.active.scenario} · awaiting outcome</div>}
      {f.pipeline?.pending.map(t => <div key={t.trialId}><time>{utc(t.started)}</time>{t.scenario} / {t.policy} · {t.trialId} · unresolved</div>)}
      {f.status !== 'running' && f.status !== 'playback' && <div><time>{utc(view.run.started+f.elapsed)}</time>Terminal snapshot · {f.status}</div>}</div>
    </Panel></div>;
}

export function Quality(view:View) {
  const { run, frame:f } = view;
  return <div className="stack"><div className="two"><Panel title="Local verification" icon={ShieldCheck}>
    <Stats frame={f}/><p>{f.suites} protected suite failures · {f.history.filter(t => t.snapshot).length} {f.team ? 'waves with scores' : 'scored candidates'}</p>
    <p>{f.team ? 'Findings count credited workers. Repair and regression totals use wave outcomes.' : 'Counts are per trial, across both policies.'} Lost public checks are counted separately from suite failures. No portfolio patch is Cloud accepted.</p></Panel>
    <Panel title="Candidate evidence" icon={GitBranch}><Gate {...view}/>
      {historicalDraft(run,f) ? <div className="draft"><div className="pair"><a href="https://github.com/SiddharthMadhavan/nemesis-testbed/pull/1" target="_blank" rel="noreferrer">Testbed draft #1 <ExternalLink size={13}/></a>
        <a className="red" href="https://sonarcloud.io/dashboard?id=SiddharthMadhavan_nemesis-testbed&pullRequest=1" target="_blank" rel="noreferrer">SonarQube ERROR <ExternalLink size={13}/></a></div>
        <code>4fcf97352c6df258642af896b85342f31f9dd080</code>
        <div>New coverage 0.0% / 80% required</div><small>Historical · 17 Dec 2026 · separate fixed draft</small></div>
        : <p>No matching draft recorded. Commit SHA, PR and coverage unavailable. A patch digest is not a Git revision.</p>}
    </Panel></div><Benchmarks frame={f}/><Trials frame={f}/></div>;
}

function Curve({ rows, workers }:{ rows:Row[]; workers?:WorkerRecord[] }) {
  const n = Math.max(1,rows.length);
  const unit = workers ? 'Wave' : 'Trial';
  const credit = (t:Row) => workers ? workers.filter(w => w.trialId === t.trialId && w.decision === 'credit').length : Number(t.reproduced);
  const redWins = sum(rows,credit);
  const scale = Math.max(n,redWins);
  const traces = (['red','blue'] as const).map(role => {
    let wins = 0;
    const points = [{ x:12, y:94 }, ...rows.map((t,i) => {
      wins += role === 'red' ? credit(t) : Number(t.improved);
      return { x:12 + (i+1)*376/n, y:94 - wins*84/scale };
    })];
    return <g key={role} className={role} stroke="currentColor" fill="none">
      <polyline points={points.map(p => `${p.x},${p.y}`).join(' ')} strokeWidth={role === 'red' ? 4 : 2} strokeDasharray={role === 'blue' ? '6 4' : ''}/>
      {points.map(p => <circle key={p.x} cx={p.x} cy={p.y} r={role === 'red' ? 4 : 2} fill="#101112"/>)}</g>;
  });
  return <div className="curve"><div className="pair"><small>Cumulative reward</small><span><b className="red">Red {redWins}</b> / <b className="blue">Blue {rewards(rows,'blue').wins}</b></span></div>
    <svg viewBox="0 0 400 105" role="img" aria-label="Cumulative wins by completed trial">{traces}</svg><div className="pair"><span>{unit} 0</span><span>{unit} {rows.length}</span></div></div>;
}
