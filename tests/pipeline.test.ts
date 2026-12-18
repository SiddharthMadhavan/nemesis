import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { SqliteOmegaDurableTaskJournalStore } from '@future-agi/omega-core';
import { calibration } from '../fixtures/commerce.js';
import { parseRun } from '../dashboard/schema.js';
import { guestPool } from '../src/guest-pool.js';
import { Endurance } from '../src/endurance.js';
import { shiftMs } from '../src/evaluation.js';
import { runPipeline, type Context } from '../src/pipeline.js';
import { portfolioCheckpoints, runPortfolio } from '../src/portfolio.js';
import { propose, type Project } from '../src/project.js';
import { revisionOf } from '../src/revalidate.js';
import { pipelineReport } from '../src/telemetry.js';
import { digest } from '../src/target.js';

function latch() {
  let resolve!:() => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return {promise,resolve};
}

test('compilers share FIFO capacity independently of manager limits and release it on failure',async () => {
  const run = guestPool();
  const hold = latch();
  const order:number[] = [];
  const jobs = [0,1,2,3].map(i => run(async () => {
    order.push(i);
    if (i === 1) throw Error('unavailable');
    if (i === 0) await hold.promise;
    return i;
  }));
  assert.deepEqual(order,[0,1]);
  await assert.rejects(jobs[1],/unavailable/);
  assert.equal(await jobs[3],3);
  assert.deepEqual(order,[0,1,2,3]);
  hold.resolve();
  await Promise.all([jobs[0],jobs[2]]);
});

function setup(t:TestContext) {
  const directory = mkdtempSync(join(tmpdir(),'async-'));
  t.after(() => rmSync(directory,{recursive:true,force:true}));
  const options = {id:'queue',directory,image:`sha256:${'a'.repeat(64)}`,pipeline:true,rehearsal:true,live:false};
  const projects = new Map<string,Project>();
  const calls:string[] = [];
  const snapshots:ReturnType<typeof parseRun>[] = [];
  const flags = { duplicate:false,uncertain:false,unconfirmed:false,conflict:false };
  const marker = 'export const fixed = true;';
  const paths = new Map([[0,'src/inventory.ts'],[8,'src/pricing.ts']]);
  const checks = (files:Project['sources']) => Array.from({length:16},(_,i) => !paths.has(i) || files[paths.get(i)!] === marker);
  const api:NonNullable<Parameters<typeof runPortfolio>[1]> = {
    scenarios:[calibration.scenario],now:Date.now,
    createStore(files,suite) {
      const root = `checkout-${projects.size}`;
      const project:Project = {root,revision:digest(root).slice(0,40),fingerprint:digest(root),moduleType:'module',
        sources:{...files},tests:{'tests/cart.test.ts':suite!}};
      projects.set(root,project);
      return project;
    },
    inspectProject:root => projects.get(root)!,
    publicChecks:async (_,files) => ({digest:revisionOf(files),checks:checks(files)}),
    async checkProject(_,patch,probe) {
      calls.push(`check:${probe}`);
      return {build:true,regressions:true,probe:patch ? 'passed' : 'assertion',fingerprint:patch ? null : digest(probe)};
    },
    async runProjectShift(input) {
      const task = input.publicTask!;
      calls.push(input.shiftId);
      const project = projects.get(input.authorizedTarget)!;
      assert.equal(input.publishDraft,undefined);
      assert.equal(input.evaluate,undefined);
      const index = input.requirements.includes('src/inventory.ts.') ? 0 : 8;
      const probe = `private-${index}`;
      const finding = {probe,fingerprint:digest(flags.duplicate ? 'same' : probe)};
      if (task.role === 'blue') assert.deepEqual(task.finding,finding);
      const edits = [{path:paths.get(index)!,source:marker}];
      if (flags.conflict) edits.push({path:'src/orders.ts',source:`export const owner = ${index};`});
      const patch = task.role === 'blue' ? propose(project,edits) : null;
      const score = patch && await input.publicDemo!({...project.sources,...patch.files});
      const verified = {build:true,regressions:true,probe:'passed' as const,fingerprint:null};
      return {id:input.shiftId,revision:project.revision,disposition:'human-review',cloud:null,candidate:patch?.digest ?? null,
        demo:{reproduced:!flags.unconfirmed,observed:null,verified:patch && verified,patch,score,redAttempts:[],blueAttempts:[],
          uncertain:flags.uncertain,finding:task.role === 'red' && !flags.unconfirmed ? finding : undefined},
        omega:{total:1,journaled:1,succeeded:1,replayed:0,failed:0}};
    },
  };
  const read = () => parseRun(JSON.parse(readFileSync(join(directory,'dashboard-queue.json'),'utf8')),options.id);
  return {options,api,projects,calls,flags,read,snapshots};
}

test('first confirmed Red immediately feeds Blue while Red refills; overlap has real timestamps and isolated competitors', {timeout:20000},async t => {
  const {api,options,calls,projects,read,snapshots} = setup(t);
  const run = api.runProjectShift;
  const blue = latch();
  const red = latch();
  let startedRed = 0;
  api.runProjectShift = async input => {
    snapshots.push(read());
    if (input.publicTask!.role === 'red') {
      if (++startedRed === 4) red.resolve();
      if (startedRed === 2 || startedRed === 3) await blue.promise;
    } else {
      blue.resolve();
      await red.promise;
    }
    return run(input);
  };
  const result = await runPortfolio(options,api);
  const snapshot = read();
  assert.equal(result.status,'rehearsed');
  assert.deepEqual(result.team?.limits,{red:3,blue:3});
  assert.equal(result.pipeline?.transfers.length,4);
  assert.deepEqual(result.pipeline?.pending,[]);
  assert.equal(result.history.length,4);
  assert.deepEqual(result.results.map(r => r.passed),[16,16]);
  assert.ok(snapshots.some(v => v.pipeline!.pending.length >= 3));
  const workers = snapshot.team!.workers;
  const reds = workers.filter(w => w.role === 'red');
  const blues = workers.filter(w => w.role === 'blue');
  assert.equal(reds.length,4);
  assert.equal(blues.length,8);
  assert.ok(blues.some(b => reds.some(r => Math.max(b.dispatched!,r.dispatched!) < Math.min(b.finished!,r.finished!))));
  assert.ok(reds[3].dispatched! < blues[0].finished!);
  assert.ok(result.pipeline!.transfers.every(tr => tr.consumers.length === 2 && tr.closed && tr.revision === revisionOf(calibration.scenario.sources)));
  assert.ok(projects.size >= 12);
  assert.doesNotMatch(JSON.stringify(snapshot),/private-|checkout-|src\/|export const/);
  const total = calls.length;
  assert.deepEqual(await runPortfolio(options,api),result);
  assert.equal(calls.length,total);
  await assert.rejects(runPortfolio({...options,queueCapacity:1},api),/binding/);
  assert.ok(pipelineReport(workers,result.elapsedMs).overlapMs > 0);
});

test('interrupt after durable enqueue and between competing receipts; only unfinished queue steps resume',async t => {
  const {api,options,calls,projects} = setup(t);
  const file = join(options.directory,'interrupt.sqlite');
  const resume = async (interrupt:'queued'|'processed'|'none') => {
    const journal = await SqliteOmegaDurableTaskJournalStore.open(file);
    const checkpoint = portfolioCheckpoints(journal,'interrupted');
    const deadline = await checkpoint('deadline',() => Date.now()+shiftMs);
    const ledger = new Endurance(file,'interrupted',16,Date.now,deadline);
    const c:Context = {...options,api,id:'interrupted',checkpoint,ledger,deadline,capacity:1,scenarios:api.scenarios,
      catalogue:[digest('calibration')],team:{limits:{red:1,blue:1},workers:[]},lanes:[],tickets:new Map(),
      transfers:[],history:[],review:false};
    try {
      const end = await runPipeline(c,() => {
        const transfer = c.transfers[0];
        if (interrupt === 'queued' && transfer && !transfer.consumers.length) throw Error('restart');
        if (interrupt === 'processed' && c.team.workers.some(w => w.role === 'blue' && w.finished)) throw Error('restart');
      });
      return {end,transfers:c.transfers,history:c.history,workers:c.team.workers};
    } finally { ledger.close(); journal.close(); }
  };
  await assert.rejects(resume('queued'),/restart/);
  assert.equal(calls.length,1);
  await assert.rejects(resume('processed'),/restart/);
  assert.equal(calls.length,2);
  const done = await resume('none');
  assert.equal(done.end.status,'rehearsed');
  assert.equal(done.transfers.length,4);
  assert.equal(new Set(calls).size,12);
  assert.equal(projects.size,12);
  assert.ok(done.transfers.every((tr,i) => !i || tr.queued >= done.transfers[i-1].closed!));
  assert.deepEqual(await resume('none'),done);
  assert.equal(calls.length,12);
});

test('deduplication is per policy and revision; no queue growth beyond the configured high water mark',async t => {
  const {api,options,flags,read} = setup(t);
  flags.duplicate = true;
  const result = await runPortfolio({...options,queueCapacity:4,team:{red:4,blue:1}},api);
  assert.equal(result.team!.workers.filter(w => w.outcome === 'duplicate').length,2);
  assert.equal(result.pipeline!.transfers.length,2);
  assert.equal(read().team!.workers.filter(w => w.role === 'blue').length,4);
  assert.ok(result.results.every(a => a.trials === 2 && a.passed === 15));
});

test('uncertain dispatch, deadline and budget stop new work and are stable after reopening',async t => {
  for (const reason of ['human-review','attempt-budget','budget','rehearsed']) {
    const {api,options,flags,read,calls} = setup(t);
    flags.uncertain = reason === 'human-review';
    flags.unconfirmed = reason === 'rehearsed';
    let now = Date.now();
    if (reason === 'budget') {
      api.now = () => now;
      const run = api.runProjectShift;
      api.runProjectShift = async input => { now += shiftMs; return run(input); };
    }
    const config = {...options,live:reason === 'attempt-budget',maxAttempts:6};
    const result = await runPortfolio(config,api);
    assert.equal(result.status,reason);
    assert.ok(read().team!.workers.every(w => w.role === 'red'));
    assert.ok(result.history.every(row => !row.improved));
    if (reason === 'attempt-budget') assert.equal(calls.length,0);
    const n = calls.length;
    assert.deepEqual(await runPortfolio(config,api),result);
    assert.equal(calls.length,n);
  }
});

test('two concurrent fixes to one parent: reprove disjoint changes and refuse conflicting writes', {timeout:30000},async t => {
  for (const conflict of [false,true]) {
    const { api,options,flags,calls,read } = setup(t);
    flags.conflict = conflict;
    const started = latch();
    const discovered = latch();
    const run = api.runProjectShift;
    let competing = 0;
    let producers = 0;
    api.runProjectShift = async input => {
      if (input.publicTask!.role === 'red') {
        if (++producers === 4) discovered.resolve();
        await discovered.promise;
      }
      if (input.shiftId.includes('-fixed-')) await started.promise;
      else if (input.publicTask!.role === 'blue') {
        if (++competing === 4) started.resolve();
        await started.promise;
      }
      return run(input);
    };
    const result = await runPortfolio({...options,team:{red:4,blue:4}},api);
    assert.equal(competing,4);
    const measured = pipelineReport(result.team!.workers,result.elapsedMs);
    assert.deepEqual(measured.peak,{red:4,blue:4});
    const adaptive = read().results.find(r => r.policy === 'adaptive')!;
    assert.equal(adaptive.passed,conflict ? 15 : 16);
    if (!conflict) assert.ok(calls.filter(id => id.startsWith('check:')).length >= 3);
    const retained = result.team!.workers.filter(w => w.id.includes('-adaptive-') && w.decision === 'retain');
    assert.equal(retained.length,conflict ? 1 : 2);
  }
});

test('paired multi-scenario scheduling carries eligible work across scenario boundaries and binds the same budget on replay',async t => {
  const { api,options,read,calls } = setup(t);
  api.scenarios = ['commerce-001','commerce-002','commerce-003'].map(name => ({...calibration.scenario,name}));
  const config = {...options,rehearsal:false,live:true,maxAttempts:24,queueCapacity:5};
  const ledger = new Endurance(join(options.directory,'portfolio-omega.sqlite'),options.id,24,Date.now,Date.now()+shiftMs);
  const run = api.runProjectShift;
  api.runProjectShift = async input => {
    const policy = input.shiftId.includes('-adaptive-') ? 'adaptive' : 'fixed';
    const meter = ledger.worker(policy,input.shiftId)(input.publicTask!.role);
    meter.reserve(0);
    meter.report(0,{exit:0,durationMs:1,modelSteps:1,error:null});
    return run(input);
  };
  try {
    const result = await runPortfolio(config,api);
    assert.equal(result.status,'attempt-budget');
    assert.ok(read().results.length >= 4);
    for (const policy of ['adaptive','fixed'] as const) {
      assert.ok(ledger.spent(policy) <= 12 && ledger.spent(policy) > 0);
      assert.equal(result.budget![policy],ledger.spent(policy));
      assert.ok(result.history.some(t => t.policy === policy && t.scenario === 'commerce-001'));
    }
    const n = calls.length;
    assert.deepEqual(await runPortfolio(config,api),result);
    assert.equal(calls.length,n);
    await assert.rejects(runPortfolio({...config,maxAttempts:26},api),/binding/);
  } finally { ledger.close(); }
});

test('eight-hour pipeline: 410 claims per policy, recovery preserves the first deadline and stop',async t => {
  const {api,options,read,calls} = setup(t);
  const config = {...options,hours:8,maxAttempts:820,queueCapacity:6,team:{red:3,blue:3},rehearsal:false};
  let now = 1_000;
  api.now = () => now;
  const execute = api.runProjectShift;
  api.runProjectShift = async input => {
    now = 1_000+28_800_000;
    return execute(input);
  };
  const result = await runPortfolio(config,api);
  assert.equal(result.status,'budget');
  assert.equal(read().deadline,28_801_000);
  assert.equal(read().budget!.maximum/2,410);
  const count = calls.length;
  now += shiftMs;
  assert.deepEqual(await runPortfolio(config,api),result);
  await assert.rejects(runPortfolio({...config,hours:undefined},api),/binding/);
  assert.equal(calls.length,count);
});

test('bad limits, altered input and incompatible launch modes cannot dispatch',async t => {
  const {api,options,calls} = setup(t);
  for (const change of [{pipeline:false,queueCapacity:1},{queueCapacity:17},{queueCapacity:0},{team:{red:5}},
    {team:{blue:0}},{legacy:true},{calibration:true}]) await assert.rejects(runPortfolio({...options,...change},api));
  api.publicChecks = async () => ({ digest:'wrong',checks:[] });
  await assert.rejects(runPortfolio(options,api));
  assert.equal(calls.length,0);
});
