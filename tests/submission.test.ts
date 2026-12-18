import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { Endurance } from '../src/endurance.js';
import { exportSubmission } from '../src/submission.js';
import type { Observation } from '../src/telemetry.js';

function fixture(t:TestContext) {
  const dir = mkdtempSync(join(tmpdir(),'submission-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'portfolio-omega.sqlite');
  const id = 'overnight';
  const at = Date.parse('2026-12-18T21:00:00Z');
  let now = at;
  const open = () => new Endurance(file,id,820,() => now,at+28_800_000);
  return {dir,file,id,at,open,advance:(ms:number) => { now += ms; }};
}
const text = (dir:string,name:string) => readFileSync(join(dir,name),'utf8');
const json = (dir:string,name:string) => text(dir,name).trim().split('\n').map(line => JSON.parse(line));
const hash = 'a'.repeat(64);
const commit = 'b'.repeat(40);

test('export preserves the actual eight-hour window, missing responses, restarts and heartbeat gaps independently of task activity',t => {
  t.mock.timers.enable({apis:['setInterval']});
  const {dir,id,at,open,advance,file} = fixture(t);
  const first = open();
  const trial = `${id}-0-adaptive-0`;
  const worker = trial+'-r0';
  first.start(at,hash,{mode:'tirion',rehearsal:false,image:'sha256:'+hash,commit,red:3,blue:3,capacity:6});
  first.observe(commit,() => ({scenarios:['commerce-001'],checkpoint:'queue-2',queueDepth:0}));
  first.baseline('commerce-001',hash,15);
  first.plan(trial,'adaptive','commerce-001',at);
  first.workerStart('adaptive',worker,hash,at);
  const meter = first.worker('adaptive',worker)('red');
  meter.reserve(0);
  advance(60_000);
  t.mock.timers.tick(60_000);
  meter.report(0,{durationMs:60000,error:null,exit:0,modelSteps:1});
  first.wave('adaptive',[{id:worker,role:'red',strategy:'boundaries',module:'inventory',trialId:trial,index:0,
    reason:'explore',spawned:at,dispatched:at,finished:at+60_000,retired:at+60_000,outcome:'reproduced',decision:'credit'}]);
  first.transfer('adaptive',worker,hash,at+60_000);
  first.close();
  const partial = exportSubmission(dir,id);
  assert.match(text(partial,'summary.md'),/incomplete \/ no stop receipt/);
  advance(180_000);
  const second = open();
  second.observe(commit,() => ({scenarios:['commerce-001'],checkpoint:'queue-3',queueDepth:1}));
  advance(60_000);
  t.mock.timers.tick(60_000);
  const blue = trial+'-b0';
  second.consume('adaptive',worker,blue,hash,at+300_000);
  second.workerStart('adaptive',blue,hash,at+300_000);
  second.worker('adaptive',blue)('blue').reserve(0);
  second.outcome({trialId:trial,scenario:'commerce-001',before:15,after:15,improved:false,regressions:0,review:true,
    reproduced:true,candidate:null,snapshot:null,policy:'adaptive',finished:at+310_000} as Observation);
  advance(28_500_000);
  second.stop('budget',at+28_800_000);
  second.close();
  const db = new DatabaseSync(file);
  db.prepare(`UPDATE portfolio_events SET detail=json_set(detail,'$.raw','sensitive-canary')`).run();
  const count = db.prepare('SELECT count(*) AS n FROM portfolio_events').get()!.n;
  db.close();
  const out = exportSubmission(dir,id);
  assert.notEqual(out,partial);
  assert.deepEqual(readdirSync(out).sort(),['activity-timeline.html','events.jsonl','heartbeat.jsonl','run.log','summary.md']);
  for (const name of readdirSync(out)) assert.doesNotMatch(text(out,name),/sensitive-canary/);
  const beats = json(out,'heartbeat.jsonl');
  assert.equal(beats.length,2);
  assert.equal(beats[0].timestamp,'2026-12-18T21:01:00.000Z');
  assert.deepEqual(beats[0].activeWorkers,[worker]);
  assert.equal(beats[1].queueDepth,1);
  assert.equal(beats[1].completedAssignments,1);
  assert.equal(beats[1].run,id);
  assert.equal(json(out,'events.jsonl').length,count);
  assert.equal(text(out,'run.log').trim().split('\n').length,count);
  const report = text(out,'summary.md');
  assert.ok(report.includes(commit));
  assert.match(report,/28800.000 s/);
  assert.match(report,/820 \(410 per policy\)/);
  assert.match(report,/Restarts observed: 1/);
  assert.match(report,/Longest heartbeat gap: 240.000 s/);
  assert.match(report,/Longest task activity gap: 240.000 s/);
  assert.match(report,/Missing replies: 1/);
  assert.match(report,/not recorded \| unknown/);
  assert.match(text(out,'activity-timeline.html'),/Missing response/);
});

test('only the named run is exported; legacy metadata stays unknown and corrupt rows fail closed',t => {
  const {dir,id,at,open,file} = fixture(t);
  const legacy = open();
  legacy.start(at,hash);
  legacy.stop('exhausted',at);
  legacy.close();
  assert.throws(() => exportSubmission(dir,'../bad'));
  assert.throws(() => exportSubmission(dir,'absent'),/No persisted start/);
  const out = exportSubmission(dir,id);
  assert.equal(text(out,'heartbeat.jsonl'),'');
  assert.match(text(out,'summary.md'),/Git HEAD at start: unknown/);
  const db = new DatabaseSync(file);
  try {
    db.exec("UPDATE portfolio_events SET detail='not-json' WHERE kind='stop'");
    assert.throws(() => exportSubmission(dir,id),/malformed/);
  } finally { db.close(); }
});
