import assert from 'node:assert/strict';
import test from 'node:test';
import { Defect, IndependentArbiter, RedShiftManager, Repair, WorkerAgent } from '../src/contracts.js';

test('models cannot supply paths, oracles or unconstrained experiments', () => {
  assert.deepEqual(RedShiftManager.parse({ input: -1 }), { input: -1 });
  for (const input of [0, 100, 111, -11, -0.5, '101', null]) {
    assert.equal(RedShiftManager.safeParse({ input }).success, false);
  }
  assert.throws(() => RedShiftManager.parse({ input: -1, expected: 2 }));
  assert.throws(() => WorkerAgent.parse({ source: 'x=>x', file: '../tests' }));
  assert.throws(() => Repair.parse({ attempts: [{ exit: 1, durationMs: 2, error: 'cli' }], output: { source: 'x=>0' } }));
});

test('no credit for inconsistent, passing or missing observations', () => {
  const probe = { test: { input: 101, expected: 100 }, observed: 101, reproduced: 101 };
  Defect.parse(probe);
  for (const observed of [100, NaN, Infinity, null, 102]) {
    assert.throws(() => Defect.parse({ ...probe, observed }));
  }
  const verification = { defect: probe, patch: null, regressions: [], actual: null, protectedIntact: true, issue: null };
  assert.throws(() => IndependentArbiter.parse({ verification, sonar: 'passed', disposition: 'accepted' }));
});
