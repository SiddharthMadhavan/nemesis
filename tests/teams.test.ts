import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { frameAt } from '../dashboard/playback.js';
import { parseRun } from '../dashboard/schema.js';
import { scenarios } from '../fixtures/portfolio.js';
import { createStore } from '../fixtures/store.js';
import { runProjectShift } from '../src/project-shift.js';
import { inspectProject } from '../src/project.js';
import { canonical, shiftMs } from '../src/evaluation.js';
import { SqliteOmegaDurableTaskJournalStore } from '@future-agi/omega-core';
import { portfolioCheckpoints, runPortfolio } from '../src/portfolio.js';
import { allocate, teamWave } from '../src/teams.js';
import { propose, type Project } from '../src/project.js';
import { digest } from '../src/target.js';
import { calibrationReport } from '../src/telemetry.js';
import { teamLimits } from '../src/team-telemetry.js';

function fixture(t:TestContext) {
  const directory = mkdtempSync(join(tmpdir(),'teams-'));
  t.after(() => rmSync(directory,{ recursive:true,force:true }));
  const options = { directory, id:'squad', live:false, rehearsal:true, image:`sha256:${'a'.repeat(64)}`, team:teamLimits.parse({}) };
  const workspaces = new Map<string,Project>();
  const calls:string[] = [];
  const active = { red:0,blue:0 };
  const peak = { ...active };
  const flags = { standalone:false, duplicate:false, fail:false, expire:false, uncertain:false, drift:false, noGain:false, unconfirmed:false };
  const snapshots:ReturnType<typeof parseRun>[] = [];
  const read = () => parseRun(JSON.parse(readFileSync(join(directory,'dashboard-squad.json'),'utf8')),options.id);
  let now = Date.now();
  const api:NonNullable<Parameters<typeof runPortfolio>[1]> = {
    scenarios:scenarios.slice(0,1), now:() => ++now,
    createStore(sources,suite) {
      const root = join(directory,`workspace-${workspaces.size}`);
      const project:Project = { root, sources:{ ...sources }, revision:'a'.repeat(40), tests:{ 'tests/cart.test.ts':suite! },
        moduleType:'module',fingerprint:digest(root) };
      workspaces.set(root,project);
      return project;
    },
    inspectProject:root => workspaces.get(root)!,
    publicChecks:async (_image,files) => ({ digest:digest(canonical(files)),checks:Array.from({ length:16 },(_,i) => ![0,1,4,8,10,12].includes(i)) }),
    async runProjectShift(input) {
      const task = input.publicTask!;
      const role = task.role;
      const slot = Number(input.shiftId.at(-1));
      const project = workspaces.get(input.authorizedTarget)!;
      calls.push(input.shiftId);
      if (!flags.standalone) {
        const snapshot = read();
        const assignment = snapshot.team!.workers.find(w => w.id === input.shiftId)!;
        assert.ok(input.requirements.endsWith(`Assigned module: src/${assignment.module}.ts.`));
        snapshots.push(snapshot);
      }
      peak[role] = Math.max(peak[role],++active[role]);
      await delay(slot ? 10 : 20);
      active[role]--;
      if (input.publishDraft || input.evaluate || !input.publicDemo) throw Error('Not public');
      if (flags.expire) now += shiftMs;
      if (flags.fail && role === 'blue' && slot) throw Error('private diagnostic');
      const finding = { probe:'private probe', fingerprint:digest(flags.duplicate ? 'shared' : `${slot}`) };
      const patch = role === 'blue' ? propose(project,[{ path:'src/orders.ts',source:`export const isolated = ${slot};` }]) : null;
      const checks = Array.from({ length:16 },(_,i) => ![0,1,4,8,10,12].includes(i) || (!flags.noGain && (i === 0 || slot === 1)));
      const score = patch && { digest:flags.drift ? '0'.repeat(64) : digest(canonical({ ...project.sources,...patch.files })), checks };
      const attempts = [{ exit:0,durationMs:3,error:null,modelSteps:1 }];
      const verified = { build:true, regressions:true, probe:'passed' as const, fingerprint:null };
      return { id:input.shiftId, revision:project.revision, disposition:'human-review', candidate:patch?.digest ?? null, cloud:null,
        demo:{ reproduced:!flags.unconfirmed, uncertain:flags.uncertain, observed:null, patch, score, verified:patch && verified,
          finding:role === 'red' && !flags.unconfirmed ? finding : undefined,
          redAttempts:role === 'red' ? attempts : [], blueAttempts:role === 'blue' ? attempts : [] },
        omega:{ total:1,succeeded:1,journaled:1,replayed:0,failed:0 } };
    },
  };
  return { api, options, peak, calls, flags, workspaces, snapshots, read };
}

test('Omega dispatches bounded teams in distinct roots, keeps one verified winner, and replays without redelivery', async t => {
  const { api,options,peak,calls,workspaces,snapshots,read } = fixture(t);
  const result = await runPortfolio(options,api);
  assert.equal(result.status,'rehearsed');
  assert.deepEqual(peak,{ red:2,blue:2 });
  assert.equal(new Set(calls).size,8);
  assert.equal(workspaces.size,8);
  assert.equal(snapshots.length,8);
  assert.ok(snapshots.some(s => s.team?.workers.some(w => w.dispatched && !w.finished)));
  const run = read();
  assert.doesNotMatch(JSON.stringify(run),/workspace-|private probe|isolated =|private diagnostic/);
  const records = run.team!.workers;
  assert.ok(records.every(w => w.retired && w.finished && w.dispatched));
  assert.deepEqual(records.filter(w => w.role === 'red' && w.trialId.includes('adaptive')).map(w => w.strategy).sort(),['boundaries','money']);
  assert.equal(records.filter(w => w.decision === 'retain').length,2);
  assert.ok(records.filter(w => w.decision === 'retain').every(w => w.id.endsWith('b1') && w.gain === 6));
  assert.deepEqual(run.results.map(r => r.passed),[16,16]);
  const cursor = frameAt(run,records[0].dispatched! - run.started);
  assert.ok(cursor.team?.workers.some(w => w.dispatched));
  assert.ok(cursor.team?.workers.every(w => !w.finished && !w.outcome && !w.retired && !w.decision));
  assert.equal(frameAt(run,0).team?.workers.length,0);
  const replay = await runPortfolio(options,api);
  assert.deepEqual(replay,result);
  assert.equal(calls.length,8);
  await assert.rejects(runPortfolio({ ...options,team:{ red:3 } },api),/binding/);
  await assert.rejects(runPortfolio({ ...options,team:undefined },api),/binding/);
});

test('reopening Omega after interruption between Red retirement and Blue selection reuses the exact receipts', async t => {
  const { api,options,flags,calls,workspaces } = fixture(t);
  flags.standalone = true;
  const scenario = scenarios[0];
  const arm = { policy:'adaptive' as const, files:scenario.sources, checks:(await api.publicChecks(options.image,scenario.sources)).checks, local:[] };
  const team = { workers:[], limits:options.team };
  const allocation = allocate(team,arm,[],false,false);
  const started = api.now();
  const resume = async (interrupt:boolean) => {
    const journal = await SqliteOmegaDurableTaskJournalStore.open(join(options.directory,'wave.sqlite'));
    try {
      return await teamWave({ ...options, team, arm, api, scenario, started, deadline:started+shiftMs,
        seen:new Set(), trialId:'squad-0-adaptive-0', checkpoint:portfolioCheckpoints(journal,options.id),
        update:records => { if (interrupt && records.some(w => w.retired)) throw Error('power loss'); } },allocation);
    } finally { journal.close(); }
  };
  await assert.rejects(resume(true),/power loss/);
  assert.equal(calls.length,2);
  const completed = await resume(false);
  assert.equal(completed.row.improved,true);
  assert.equal(calls.length,4);
  assert.equal(new Set(calls).size,4);
  assert.equal(workspaces.size,4);
});

test('real Git workspaces and Omega project claims: Blue repeats the confirmed probe, never Red dispatch', async t => {
  const { api,options,read } = fixture(t);
  const roots = new Set<string>();
  const probes = new Set<string>();
  let blue = 0;
  let red = 0;
  api.createStore = (sources,suite) => {
    const project = createStore(sources,suite);
    roots.add(project.root);
    t.after(() => rmSync(project.root,{ recursive:true,force:true }));
    return project;
  };
  api.inspectProject = inspectProject;
  api.publicChecks = async (_image,files) => ({ digest:digest(canonical(files)),checks:Array.from({ length:16 },(_,i) => i !== 0 || files['src/inventory.ts'].includes('<=')) });
  api.runProjectShift = input => {
    const original = input.red;
    return runProjectShift({ ...input, red:{ async discoverProject(...args) {
      red++;
      return original.discoverProject(...args);
    } } },{
      async checkProject(project,patch,probe) {
        probes.add(probe);
        assert.ok(roots.has(project.root));
        if (patch) blue++;
        return { build:true, regressions:true, probe:patch ? 'passed' : 'assertion',fingerprint:patch ? null : digest(probe) };
      },
      coordinate:async () => { throw Error('No publication in portfolio'); },
    });
  };
  const result = await runPortfolio(options,api);
  assert.equal(result.status,'rehearsed');
  assert.equal(red,2);
  assert.equal(blue,4);
  assert.equal(roots.size,6);
  assert.equal(probes.size,1);
  assert.ok(read().history.every(t => t.improved && t.after === 16));
  for (const root of roots) assert.deepEqual(inspectProject(root).sources,scenarios[0].sources);
});

test('review, workspace drift, lost dispatch, unconfirmed probes and deadline cannot produce a winner', async t => {
  for (const flag of ['fail','drift','uncertain','unconfirmed','expire'] as const) {
    const { api,options,flags,calls,read } = fixture(t);
    flags[flag] = true;
    const result = await runPortfolio(options,api);
    assert.equal(result.status,flag === 'expire' ? 'budget' : flag === 'unconfirmed' ? 'rehearsed' : 'human-review');
    assert.ok(read().history.every(t => !t.improved));
    assert.ok(read().team!.workers.every(w => w.retired && w.decision !== 'retain'));
    if (flag !== 'fail' && flag !== 'drift') assert.ok(calls.every(id => id.includes('-r')));
    const before = calls.length;
    assert.deepEqual(await runPortfolio(options,api),result);
    assert.equal(calls.length,before);
  }
});

test('held-out calibration bypasses only the rehearsal slot clamp, measures actual overlap and replays once', async t => {
  const { api,options,peak,calls,read } = fixture(t);
  const config = { ...options,live:true,calibration:true };
  for (const change of [{ rehearsal:false },{ team:{red:1} },{ maxAttempts:18 },{ legacy:true }]) {
    await assert.rejects(runPortfolio({...config,...change},api),/Calibration/);
  }
  const run = await runPortfolio(config,api);
  assert.equal(run.status,'rehearsed');
  assert.equal(read().results[0].scenario,'calibration');
  assert.equal(read().budget?.maximum,16);
  assert.deepEqual(peak,{red:2,blue:2});
  const report = calibrationReport(run.history,run.team!.workers,run.elapsedMs);
  assert.ok(report.full);
  assert.equal(report.attempts,8);
  assert.equal(report.reportedSteps,8);
  assert.equal(report.attemptsPerHour,8*3_600_000/run.elapsedMs);
  const partial = calibrationReport(run.history,run.team!.workers.slice(1),run.elapsedMs);
  assert.equal(partial.full,false);
  assert.equal(partial.wavesPerHour,null);
  assert.deepEqual(await runPortfolio(config,api),run);
  assert.equal(calls.length,8);
  await assert.rejects(runPortfolio({...config,calibration:false},api),/binding/);
});

test('live rehearsal keeps a single model invocation per role per arm, even at maximum capacity', async t => {
  const { api,options,calls,read } = fixture(t);
  await runPortfolio({ ...options,live:true,team:{ red:4,blue:4 } },api);
  assert.equal(calls.length,4);
  const run = read();
  assert.ok(run.history.every(row => row.redUsage.attempts === 1 && row.blueUsage.attempts === 1));
  const [first,second] = run.team!.workers;
  for (const change of [{ id:second.id }, { retired:first.spawned-1 }, { dispatched:run.deadline }, { decision:'retain' }]) {
    assert.throws(() => parseRun({ ...run,team:{ ...run.team,workers:[{ ...first,...change },second] } },run.id));
  }
});

test('limits and model caps are enforced across waves, repeated findings earn credit only once per arm', async t => {
  const { api,options,flags,calls,peak,read } = fixture(t);
  for (const n of [-1,0,1.5,5,Infinity]) assert.throws(() => teamLimits.parse({ blue:n }));
  flags.duplicate = true;
  flags.noGain = true;
  const output = await runPortfolio({ ...options,rehearsal:false,live:true,team:{ red:4,blue:3 } },api);
  for (const comparison of output.comparison) assert.equal(comparison.red.reduce((n,r) => n+r.wins,0),1);
  const run = read();
  assert.equal(run.status,'exhausted');
  assert.equal(peak.red,4);
  assert.ok(peak.blue <= 3);
  assert.equal(run.team!.workers.filter(w => w.decision === 'credit').length,2);
  assert.equal(calls.length,new Set(calls).size);
  for (const policy of ['adaptive','fixed']) {
    const rows = run.history.filter(t => t.policy === policy);
    for (const role of ['redUsage','blueUsage'] as const) assert.ok(rows.reduce((sum,r) => sum+r[role].attempts,0) <= 10);
  }
});
