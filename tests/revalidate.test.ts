import assert from 'node:assert/strict';
import test from 'node:test';
import { calibration } from '../fixtures/commerce.js';
import { propose, type Project } from '../src/project.js';
import { revalidate, revisionOf, type Verification, type Candidate } from '../src/revalidate.js';

function fixture() {
  const { scenario } = calibration;
  const base = scenario.sources;
  const files:Project['sources'] = { ...base,'src/orders.ts':'export const intervening = true;' };
  const checks = Array.from({length:16},(_,i) => i !== 0);
  const project:Project = { root:'isolated',revision:'a'.repeat(40),fingerprint:revisionOf(files),moduleType:'module',
    tests:{'tests/cart.test.ts':scenario.suite},sources:files };
  const patch = propose({...project,sources:base},[{path:'src/inventory.ts',source:'export const edit = 1;'}]);
  const finding = { probe:'original',fingerprint:'b'.repeat(64) };
  const candidate:Candidate = { id:'one',base,receipt:{ omega:undefined,files:{...base,...patch.files},candidate:patch.digest,
    proof:{ patch,observed:null,verified:null,score:null,reproduced:true,redAttempts:[],blueAttempts:[],uncertain:false } } };
  const calls:string[] = [];
  const api:Verification = {
    now:Date.now,createStore:() => project,inspectProject:() => project,
    runProjectShift:async () => { throw Error('no model calls during revalidation'); },
    checkProject:async (p,edit,probe) => {
      assert.equal(p.sources,files);
      assert.equal(probe,finding.probe);
      calls.push(edit ? 'repair' : 'reproduce');
      return { build:true,regressions:true,probe:edit ? 'passed' : 'assertion',fingerprint:edit ? null : finding.fingerprint };
    },
    publicChecks:async (_,sources) => {
      calls.push('score');
      return { digest:revisionOf(sources),checks:checks.map(() => true) };
    },
  };
  const run = () => revalidate(api,'image',scenario,{files,checks},finding,0,candidate);
  return {api,run,calls,files,checks,project,patch};
}

test('a disjoint stale patch needs two fresh reproductions, a repaired probe, protected suite and a new score',async () => {
  const { run,calls,files,patch } = fixture();
  const verified = await run();
  assert.deepEqual(calls,['reproduce','reproduce','repair','score']);
  assert.deepEqual(verified?.files,{...files,...patch.files});
  assert.equal(verified?.proof.score?.digest,revisionOf(verified!.files));
});

test('never overwrite a competing edit, restore a lost check, use unrelated evidence or repeat a solved probe',async () => {
  const { run,calls,files,checks,project } = fixture();
  checks[0] = true;
  assert.equal(await run(),null);
  checks[0] = false;
  files['src/inventory.ts'] = 'other repair';
  assert.equal(await run(),null);
  assert.deepEqual(calls,[]);
  const other = fixture();
  other.api.inspectProject = () => project;
  await assert.rejects(other.run(),/workspace/);
  const stale = fixture();
  const check = stale.api.checkProject!;
  stale.api.checkProject = async (...args) => ({...await check(...args),fingerprint:null});
  assert.equal(await stale.run(),null);
  stale.api.checkProject = async (...args) => ({...await check(...args),regressions:!args[1]});
  assert.equal(await stale.run(),null);
  stale.api.checkProject = check;
  stale.api.publicChecks = async (_,source) => ({digest:revisionOf(source),checks:checks.map((_,i) => i !== 1)});
  assert.equal(await stale.run(),null);
  stale.api.publicChecks = async () => ({digest:'unrelated',checks});
  await assert.rejects(stale.run(),/evidence/);
});
