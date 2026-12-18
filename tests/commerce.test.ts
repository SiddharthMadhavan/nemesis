import assert from 'node:assert/strict';
import test from 'node:test';
import { calibration, catalogue, challenges, commerce, example, reference, buildScenario, protectedSuite } from '../fixtures/commerce.js';
import { scenarioId } from '../fixtures/portfolio.js';
import { measureCatalogue, validateDefects, validateExpectations, validateSuites, validationSet } from '../src/commerce-validation.js';
import { validateCase } from '../src/blackbox.js';
import { canonical } from '../src/evaluation.js';
import { publicText } from '../src/project.js';
import { demoProbe, mutation } from '../src/demo.js';
import { allocate } from '../src/teams.js';

test('commerce catalogue has distinct contracts, requests, edits and reversible single-fault baselines', () => {
  const report = measureCatalogue();
  assert.equal(report.scenarios,128);
  assert.equal(report.behaviours,130);
  assert.ok(Object.values(report.difficulty).every(n => n > 0));
  assert.equal(new Set(commerce.map(scenarioId)).size,128);
  const holdouts = calibration.targets.map(r => JSON.stringify(example(r).request));
  for (const [i,{scenario,targets,triggers}] of catalogue.entries()) {
    const [rule] = targets;
    const replay = buildScenario(scenario.name,[challenges[i]],i);
    assert.equal(scenarioId(scenario),scenarioId(replay.scenario));
    publicText(scenario.requirements);
    assert.equal(scenario.suite,protectedSuite);
    assert.ok(!scenario.requirements.includes(rule.name));
    assert.equal(scenario.cases.length,16);
    const requests = scenario.cases.map(c => JSON.stringify(c.request));
    assert.ok(requests.every(req => !holdouts.includes(req)));
    assert.equal(new Set(requests).size,16);
    validateCase({steps:scenario.cases});
    assert.deepEqual(scenario.cases[triggers[0]],example(rule));
    assert.ok(demoProbe(triggers[0],scenario.cases).includes(requests[triggers[0]]));
    const edits = Object.keys(reference).filter(path => scenario.sources[path] !== reference[path]);
    assert.equal(edits.length,1);
    const path = edits[0];
    assert.equal(scenario.sources[path],reference[path].replace(rule.before,() => rule.after));
  }
  assert.throws(() => buildScenario('bad',[{...challenges[0]}],0),/Invalid edit/);
  assert.throws(() => example({...challenges[0],status:undefined,expect:{}}),/expectation/);
});

test('both arms can allocate two distinct held-out failures without the ordinary live rehearsal cap', () => {
  const {scenario,triggers} = calibration;
  const checks = scenario.cases.map((_,i) => !triggers.includes(i));
  for (const policy of ['adaptive','fixed'] as const) {
    const arm = { policy,files:scenario.sources,checks,local:[] };
    const team = {limits:{red:2,blue:2},workers:[]};
    const wave = allocate(team,arm,[],true,false);
    assert.deepEqual(wave.red.map(r => r.plan.index),triggers);
    assert.equal(wave.blue,2);
    assert.equal(allocate(team,arm,[],true,true).red.length,1);
  }
});

test('offline operators rotate guard types and target settlement even without an explicit refund', () => {
  const {cases} = calibration.scenario;
  const files = { 'src/orders.ts':'Math.round(n / 2)', 'src/inventory.ts':'if (x < y) throw Error()' };
  assert.equal(mutation(files,'comparisons',0,0,cases)?.source,'if (x !== y) throw Error()');
  assert.equal(mutation(files,'comparisons',0,1,cases)?.source,'if (x <= y) throw Error()');
  assert.equal(mutation(files,'rounding',12,0,cases)?.source,'Math.floor(n / 2)');
});

test('offline verifier rejects masked defects, incorrect independent expectations and broken suites',async () => {
  const pass = async () => Array<boolean>(16).fill(true);
  await assert.rejects(validateDefects('',pass),/Undetected/);
  await assert.rejects(validateExpectations('',async () => []),/disagrees/);
  await assert.rejects(validateSuites('',async () => { throw Error('compiler'); }),/compiler/);
  assert.equal(await validateExpectations('',async (_,files,{steps}) => {
    assert.equal(files,reference);
    assert.ok(steps.length <= 32);
    return steps.map(() => true);
  }),130);
  let n = 0;
  const counts = await validateDefects('',async (_,files,{steps}) => {
    const item = validationSet[n++];
    assert.equal(files,item.scenario.sources);
    return steps.map((_,i) => !item.triggers.includes(i));
  });
  assert.deepEqual(counts,{checks:2064,failures:130});
  assert.equal(await validateSuites('',async (_,files,tests) => {
    canonical(files);
    assert.equal(Object.keys(files).length,Object.keys(tests).length * 4);
    for (const suite of Object.values(tests)) assert.match(suite,/\.\.\/src\/order\d+\/app\.js/);
  }),130);
});
