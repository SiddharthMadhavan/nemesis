import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { commerce, contentId } from '../fixtures/commerce.js';
import { parseRun } from '../dashboard/schema.js';
import { scenarios } from '../fixtures/portfolio.js';
import { canonical, shiftMs } from '../src/evaluation.js';
import { runPortfolio } from '../src/portfolio.js';
import { propose, type Project } from '../src/project.js';
import { digest } from '../src/target.js';
import { metrics, type Proof } from '../src/telemetry.js';

function setup(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(),'portfolio-'));
  t.after(() => rmSync(directory,{ recursive:true, force:true }));
  const options = { directory, id:'test', live:true, rehearsal:false, image:'sha256:' + 'a'.repeat(64) };
  let now = 100;
  let project:Project;
  const calls:string[] = [];
  const api:NonNullable<Parameters<typeof runPortfolio>[1]> = {
    scenarios, now:() => now,
    createStore(sources, suite) {
      project = { root:directory, revision:'1'.repeat(40), fingerprint:'f'.repeat(64), moduleType:'module',
        sources:sources!, tests:{ 'tests/cart.test.ts':suite! } };
      return project;
    },
    inspectProject:() => project,
    publicChecks:async (_image,files) => ({ digest:digest(canonical(files)), checks:Array(16).fill(false) }),
    async runProjectShift(input) {
      calls.push(input.shiftId);
      assert.equal(input.publishDraft,undefined);
      assert.equal(input.evaluate,undefined);
      const patch = propose(project,[{ path:'src/orders.ts', source:'export const marker = 42;' }]);
      const score = { checks:Array(16).fill(true), digest:digest(canonical({ ...project.sources, ...patch.files })) };
      now += 200;
      const attempts = [{ exit:0, durationMs:50, error:null, modelSteps:1 }];
      return { id:input.shiftId, revision:project.revision, disposition:'human-review', candidate:patch.digest, cloud:null,
        demo:{ reproduced:true, uncertain:false, patch, score, observed:null, verified:null, redAttempts:attempts, blueAttempts:attempts },
        omega:{ total:1, failed:0, replayed:0, succeeded:1, journaled:1 } };
    },
  };
  return { options, api, calls, advance:() => { now += shiftMs; } };
}

test('Omega replays paired scenarios without new calls, budget reset, telemetry leaks or duplicate rewards', async t => {
  const { options,api,calls,advance } = setup(t);
  const result = await runPortfolio(options,api);
  assert.equal(result.status,'exhausted');
  assert.equal(calls.length,scenarios.length * 2);
  assert.equal(new Set(calls).size,calls.length);
  assert.deepEqual(result.history.slice(0,4).map(r => r.policy), ['adaptive','fixed','fixed','adaptive']);
  assert.equal(result.history[3].red,'money');
  assert.equal(result.history[2].red,'boundaries');
  for (const arm of result.comparison) {
    assert.equal(arm.verifiedRepairs,scenarios.length);
    assert.equal(arm.reportedSteps,scenarios.length * 2);
    assert.equal(arm.elapsedMs,scenarios.length * 200);
  }
  const file = join(options.directory,'dashboard-test.json');
  const json = readFileSync(file,'utf8');
  assert.doesNotMatch(json,/export const|src\/|tests\/|cart.test|marker|githubToken/);
  advance();
  assert.equal(result.deadline-result.started,shiftMs);
  const replay = await runPortfolio({...options,hours:6},api);
  assert.deepEqual(replay,result);
  assert.equal(readFileSync(file,'utf8'),json);
  assert.equal(calls.length,scenarios.length * 2);
  await assert.rejects(runPortfolio({ ...options, live:false },api),/binding/);
});

test('eight-hour deadline survives the six-hour boundary and cannot be changed on resume',async t => {
  const {options,api,advance,calls} = setup(t);
  for (const hours of [0,1.5,9,Infinity,NaN]) await assert.rejects(runPortfolio({...options,hours},api),/hours/);
  await assert.rejects(runPortfolio({...options,hours:8,rehearsal:true},api),/full portfolio/);
  const config = {...options,hours:8,maxAttempts:820};
  const execute = api.runProjectShift;
  api.runProjectShift = async input => { advance(); return execute(input); };
  const result = await runPortfolio(config,api);
  assert.equal(result.status,'budget');
  assert.equal(result.deadline,100+28_800_000);
  assert.equal(calls.length,2);
  await assert.rejects(runPortfolio({...config,hours:6},api),/binding/);
  assert.deepEqual(await runPortfolio(config,api),result);
  assert.equal(calls.length,2);
});

test('full commerce Omega journal reopens through scenario 128 without redispatching or crossing policy state', async t => {
  const { options,api,calls,advance } = setup(t);
  api.scenarios = commerce;
  const run = await runPortfolio(options,api);
  assert.equal(run.status,'exhausted');
  assert.equal(run.results.length,256);
  assert.equal(run.history.at(-1)?.trialId,'test-127-adaptive-0');
  assert.equal(parseRun(run,options.id).history.length,256);
  assert.equal(run.budget?.maximum,320);
  advance();
  await assert.rejects(runPortfolio({...options,maxAttempts:322},api),/binding/);
  assert.deepEqual(await runPortfolio({...options,maxAttempts:320},api),run);
  assert.equal(calls.length,256);
  api.scenarios = [...commerce].reverse();
  await assert.rejects(runPortfolio(options,api),/binding/);
  assert.match(contentId,/^[0-9a-f]{64}$/);
});

test('rehearsal runs just one pair; a deadline or uncertain dispatch stops earlier', async t => {
  const { options,api,advance } = setup(t);
  const short = await runPortfolio({ ...options,rehearsal:true },api);
  assert.equal(short.history.length,2);
  const run = api.runProjectShift;
  api.runProjectShift = async input => { advance(); return run(input); };
  const expired = await runPortfolio({ ...options,id:'short' },api);
  assert.equal(expired.status,'budget');
  assert.equal(expired.history.length,1);
  api.runProjectShift = async input => {
    const result = await run(input);
    result.demo!.uncertain = true;
    return result;
  };
  const review = await runPortfolio({ ...options,id:'review' },api);
  assert.equal(review.status,'human-review');
  assert.equal(review.history.length,1);
  assert.equal(review.history[0].improved,false);
});

test('an inadmissible pair stops durably without a single external dispatch or budget reset', async t => {
  const { options,api,advance,calls } = setup(t);
  const limited = { ...options,maxAttempts:6 };
  const result = await runPortfolio(limited,api);
  assert.equal(result.status,'attempt-budget');
  assert.equal(calls.length,0);
  assert.deepEqual(result.budget,{ maximum:6,adaptive:0,fixed:0 });
  advance();
  assert.deepEqual(await runPortfolio(limited,api),result);
  await assert.rejects(runPortfolio({ ...limited,maxAttempts:8 },api),/binding/);
  await assert.rejects(runPortfolio({ ...limited,calibration:true },api),/Calibration/);
  const db = new DatabaseSync(join(options.directory,'portfolio-omega.sqlite'),{readOnly:true});
  try {
    const events = db.prepare('SELECT * FROM portfolio_events ORDER BY seq').all();
    assert.deepEqual(events.map(e => e.kind),['start','baseline','stop']);
    assert.equal(events[2].at,100);
    assert.doesNotMatch(JSON.stringify(events),/src\/|probe|root|credential/);
  } finally { db.close(); }
});

test('do not confuse passing probes, lost checks, protected suite failures or missing usage', () => {
  const proof:Proof = { observed:{ build:true, regressions:true, probe:'passed', fingerprint:null },
    verified:{ build:true, regressions:false, probe:'error', fingerprint:null },
    redAttempts:[{ exit:1, durationMs:2, error:'auth' }], blueAttempts:[], reproduced:false, uncertain:false, patch:null,
    score:{ checks:[false,true],digest:'a'.repeat(64) } };
  const measured = metrics(proof,[true,false],true);
  assert.equal(measured.regressions,1);
  assert.ok(measured.falsePositive && measured.suiteFailure && measured.review);
  assert.equal(measured.redUsage.unreported,1);
  assert.equal(metrics({ ...proof,observed:null },[],false).falsePositive,false);
  assert.equal(metrics(proof,[],false).redUsage.attempts,0);
});
