import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { demo, teamDemo } from '../dashboard/demo.js';
import { clock, frameAt, historicalDraft, liveTime, rewards, staleMs, startOf } from '../dashboard/playback.js';
import { parseRun } from '../dashboard/schema.js';
import { dashboardServer, readFeed } from '../dashboard/server.js';
import { publishDashboard } from '../src/telemetry.js';

function directory(t:TestContext) {
  const path = mkdtempSync(join(tmpdir(),'dashboard-'));
  t.after(() => rmSync(path, { recursive:true, force:true }));
  return path;
}

function running() {
  const first = demo.history[0];
  return { ...demo, status:'running' as const, elapsedMs:5000, history:[],
    results:demo.results.slice(0,2).map(r => ({ ...r, passed:r.initial, trials:0 })),
    active:{ policy:first.policy, scenario:first.scenario, trialId:first.trialId, plan:first } };
}

test('projection discards extra fields at every level and rejects invalid evidence', () => {
  const secret = 'sensitive-canary';
  const run = parseRun({ ...demo, headers:secret, comparison:[secret], history:demo.history.map(t =>
    ({ ...t, output:secret, blueUsage:{ ...t.blueUsage, env:secret } })) },demo.id);
  assert.deepEqual(run,demo);
  assert.doesNotMatch(JSON.stringify(run),/sensitive-canary/);
  for (const change of [{ version:2 }, { cloud:'passed' }, { status:'running' }, { id:'../other' }, { results:[] },
    { history:demo.history.map(t => ({ ...t, regressions:1 })) }, { history:demo.history.map(t => ({ ...t, scenario:secret })) }]) {
    assert.throws(() => parseRun({ ...demo, ...change },demo.id));
  }
  for (const fields of [{ trialId:'training-other' }, { omega:{ total:15, replayed:16, journaled:0 } },
    { reproduced:false }, { falsePositive:true }, { snapshot:null }, { finished:0 }]) {
    const history = [{ ...demo.history[0], ...fields }, ...demo.history.slice(1)];
    assert.throws(() => parseRun({ ...demo, history },demo.id));
  }
  assert.equal(historicalDraft(run,frameAt(run,run.elapsedMs)),false);
});

test('maximum commerce feed accepts 256 arms, 2560 waves and 5120 workers without relaxing identity or budget checks', async t => {
  const path = directory(t);
  const run = { ...teamDemo,status:'attempt-budget',budget:{maximum:6400,adaptive:3200,fixed:3199},
    history:[] as typeof teamDemo.history,results:[] as typeof teamDemo.results,
    team:{limits:{red:2,blue:2},workers:[] as NonNullable<typeof teamDemo.team>['workers']} };
  const [first] = teamDemo.history;
  for (let i=0;i<128;i++) {
    const scenario = `commerce-${String(i+1).padStart(3,'0')}`;
    for (const policy of ['adaptive','fixed'] as const) {
      run.results.push({scenario,policy,initial:10,passed:10,trials:10});
      for (let j=0;j<10;j++) {
        const trialId = `${run.id}-${i}-${policy}-${j}`;
        run.history.push({...first,trialId,scenario,policy,before:10,after:10,improved:false});
        for (const worker of teamDemo.team!.workers.filter(w => w.role === 'red')) {
          run.team.workers.push({...worker,trialId,id:`${trialId}-r${worker.id.at(-1)}`});
        }
      }
    }
  }
  publishDashboard(path,run.id,run);
  const parsed = (await readFeed(path,run.id)).run!;
  assert.equal(parsed.team?.workers.length,5120);
  assert.equal(parsed.history.length,2560);
  assert.equal(parsed.budget?.fixed,3199);
  assert.throws(() => parseRun({...run,budget:{...run.budget,fixed:3201}},run.id));
  assert.throws(() => parseRun({...run,results:[...run.results,run.results[0]]},run.id));
  assert.throws(() => parseRun({...run,history:[...run.history,first]},run.id));
  assert.throws(() => parseRun({...run,team:{...run.team,workers:[...run.team.workers,run.team.workers[0]]}},run.id));
  run.results[0].scenario = 'commerce-129';
  assert.throws(() => parseRun(run,run.id));
});

test('playback reveals only completed outcomes, honors distinct arms and conditional Blue credit', () => {
  const first = demo.history[0];
  const plan = frameAt(demo,startOf(first) - demo.started);
  assert.equal(plan.active?.trialId,first.trialId);
  assert.equal(plan.repairs,0);
  assert.equal(plan.results.length,2);
  assert.equal(plan.arm?.passed,10);
  assert.doesNotMatch(JSON.stringify(plan),/candidate|snapshot|wholesale/);
  const frame = frameAt(demo,first.finished - demo.started);
  assert.equal(frame.repairs,1);
  assert.deepEqual(frame.results.map(r => r.passed),[12,10]);
  const end = frameAt(demo,demo.elapsedMs);
  assert.deepEqual(end.results,demo.results);
  assert.deepEqual(rewards(end.history,'blue'),{ wins:6, attempts:6, rate:'100%' });
  assert.equal(rewards(end.history,'red').rate,'86%');
  assert.equal(rewards([],'blue').rate,'—');
  assert.equal(clock(21_600_000),'06:00:00');
});

test('refresh handles atomic replacement, missing snapshots, stale dispatch and reconnect to the same run', async t => {
  const path = directory(t);
  assert.deepEqual(await readFeed(path,null),{ ids:[],run:null });
  publishDashboard(path,demo.id,running());
  const { run } = await readFeed(path,null);
  assert.ok(run?.active);
  assert.equal('candidate' in run.active.plan,false);
  assert.equal(liveTime(run,run.started + 6000).elapsed,6000);
  assert.deepEqual(liveTime(run,run.started + 6000 + staleMs),{ stale:true,elapsed:5000 });
  assert.equal((await readFeed(path,'../../projects.sqlite')).run,null);
  publishDashboard(path,demo.id,demo);
  assert.deepEqual((await readFeed(path,run.id)).run,demo);
  assert.equal(liveTime(demo,Date.now()).elapsed,demo.elapsedMs);
});

test('loopback API denies writes, cross-site requests, private paths and malformed snapshot disclosure', async t => {
  const path = directory(t);
  publishDashboard(path,demo.id,demo);
  writeFileSync(join(path,'index.html'),'dashboard');
  const server = dashboardServer(path,path).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const url = `${base}/api/runs`;
  assert.equal(await (await fetch(base)).text(),'dashboard');
  assert.deepEqual(await (await fetch(url)).json(),{ ids:[demo.id], run:demo });
  assert.equal((await fetch(url,{ method:'POST' })).status,405);
  assert.equal((await fetch(url,{ headers:{ Origin:'null' } })).status,403);
  assert.equal((await fetch(`${base}/.nemesis/portfolio/projects.sqlite`)).status,404);
  assert.equal((await fetch(`${base}/assets/%2e%2e%2f.env`)).status,404);
  writeFileSync(join(path,'dashboard-training.json'),'sensitive-canary');
  const bad = await fetch(url);
  assert.equal(bad.status,503);
  assert.doesNotMatch(await bad.text(),/canary/);
});

const recorded = '.nemesis/portfolio';
if (existsSync(join(recorded,'dashboard-paired-live-01.json'))) {
  test('recorded paired rehearsal matches handover; only the completed fixed score links to the historical draft', async () => {
    const { run } = await readFeed(recorded,'paired-live-01');
    assert.ok(run);
    assert.equal(run.elapsedMs,208566);
    assert.equal(historicalDraft(run,frameAt(run,120000)),false);
    const end = frameAt(run,run.elapsedMs);
    assert.deepEqual(end.results.map(r => [r.initial,r.passed]),[[10,12],[10,16]]);
    assert.equal(end.repairs,2);
    assert.equal(end.regressions,0);
    assert.equal(historicalDraft(run,end),true);
    assert.equal(end.last?.omega,undefined);
  });
}
