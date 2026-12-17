import assert from 'node:assert/strict';
import test from 'node:test';
import { scenarios, scenarioId } from '../fixtures/portfolio.js';
import { demoProbe, mutation, type Trial } from '../src/demo.js';
import { planTrial, trialsPerPolicy } from '../src/strategy.js';

const checks = Array.from({ length:16 }, (_, i) => ![0,1,4,8,10,12].includes(i));

test('public policies have distinct snapshot identities and scenario-bound probes', () => {
  assert.equal(new Set(scenarios.map(scenarioId)).size, scenarios.length);
  for (const scenario of scenarios) {
    assert.equal(scenario.cases.length, 16);
    assert.notEqual(scenarioId(scenario), scenarioId({ ...scenario, requirements:'other' }));
    assert.ok(demoProbe(4, scenario.cases).includes(JSON.stringify(scenario.cases[4].request)));
    assert.equal(mutation(scenario.sources, 'comparisons', 0, 0, scenario.cases)?.path, 'src/inventory.ts');
  }
});

test('adaptive carries Red and conditional Blue rewards but not case counts; fixed ignores them', () => {
  const prior: Trial[] = [{ index:0, red:'boundaries', blue:'comparisons', reproduced:false, improved:false },
    { index:8, red:'money', blue:'rounding', reproduced:true, improved:false }];
  assert.deepEqual(planTrial('adaptive', checks, [], prior), { index:8, red:'money', blue:'comparisons' });
  assert.deepEqual(planTrial('fixed', checks, [], prior), planTrial('fixed', checks, [], []));
  for (const policy of ['adaptive', 'fixed'] as const) {
    assert.equal(planTrial(policy, checks.map(() => true), [], prior), null);
    assert.equal(planTrial(policy, checks, Array(trialsPerPolicy).fill(prior[0]), prior), null);
  }
});
