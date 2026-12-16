import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fixture } from '../fixtures/score.js';
import { runShift } from '../src/workflow.js';

const attempts = [{ exit: 0, durationMs: 1, error: null }];
function setup(t: TestContext) {
  const target = fixture();
  const directory = mkdtempSync(join(tmpdir(), 'omega-unit-'));
  t.after(() => { target.dispose(); rmSync(directory, { recursive: true }); });
  const calls = { red: 0, blue: 0, gate: 0 };
  const options = {
    shiftId: 'unit', authorizedTarget: target.root, disposable: true, directory,
    red: { discover: async () => { calls.red++; return { attempts, output: { input: 101 } }; } },
    blue: { repair: async () => {
      calls.blue++;
      return { attempts, output: { source: 'x => Math.max(0, Math.min(x, 100))' } };
    } },
    gate: async () => { calls.gate++; return 'passed' as const; },
  };
  return { options, calls };
}

test('unit: Omega SQLite replay never redispatches mocked workers or double counts a result', async t => {
  const { options, calls } = setup(t);
  const first = await runShift(options);
  assert.equal(first.checkpoint.decision?.disposition, 'accepted');
  assert.equal(first.checkpoint.pending.length, 0);
  const replay = await runShift(options);
  assert.deepEqual(replay.checkpoint, first.checkpoint);
  assert.equal(replay.omega.replayed, 7);
  assert.deepEqual(calls, { red: 1, blue: 1, gate: 1 });
  assert.equal(replay.stats?.trials, 1);
  assert.equal(replay.stats?.accepted, 1);
});

test('unit: invalid mocked discovery cannot dispatch repair or create a defect', async t => {
  const { options, calls } = setup(t);
  const red = { discover: async () => ({ output: null, attempts: [{ exit: 1, error: 'cli' as const, durationMs: 9 }] }) };
  const result = await runShift({ ...options, red });
  assert.equal(result.checkpoint.decision?.disposition, 'human-review');
  assert.equal(result.stats?.defects, 0);
  assert.equal(calls.blue + calls.gate, 0);
});

test('unit: process death during mocked Blue dispatch fences retry, even after lease expiry', async t => {
  const { options, calls } = setup(t);
  const crash = spawnSync(process.execPath, ['--import', 'tsx', 'tests/interruption.ts', options.authorizedTarget,
    options.directory], { encoding: 'utf8', timeout: 90_000 });
  // Include cold TS/Omega startup under parallel coverage. Never treat a timeout as the intended crash.
  assert.ifError(crash.error);
  assert.equal(crash.status, 42, crash.stderr);
  await assert.rejects(runShift(options), /incomplete: repair/);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 300_000 });
  const resumed = await runShift(options);
  assert.equal(resumed.omega.replayed, 4);
  assert.equal(resumed.blue[0].error, 'uncertain');
  assert.equal(resumed.checkpoint.decision?.disposition, 'human-review');
  assert.deepEqual(calls, { red: 0, blue: 0, gate: 0 });
});
