import assert from 'node:assert/strict';
import test from 'node:test';
import { Tirion } from '../src/tirion.js';

const response = (structured_output: unknown) => ({ exit: 0, error: null, stdout: JSON.stringify({
  schema_version: 1, exit_code: 0, outcome: { status: 'completed' }, model_steps: 1, structured_output,
}) });

test('unit: mocked headless worker is tool-free, isolates input and bounds retries', async () => {
  let calls = 0;
  const worker = new Tirion({ profile: 'runtime' }, async ({ args, prompt }) => {
    assert.ok(args.includes('runtime'));
    assert.equal(args[args.indexOf('--deny-tool') + 1], '*');
    assert.ok(prompt.includes('untrusted-source'));
    assert.ok(!args.join(' ').includes('untrusted-source'));
    if (++calls === 1) return { exit: 75, stdout: '', error: 'unreachable' };
    return response({ input: 101 });
  });
  const result = await worker.discover('untrusted-source');
  assert.equal(result.output?.input, 101);
  assert.deepEqual(result.attempts.map(a => a.exit), [75, 0]);
  const offline = new Tirion({}, async () => ({ exit: 75, stdout: '', error: 'unreachable' }));
  assert.equal((await offline.discover('x')).attempts.length, 2);
});

test('unit: no retry or raw output for mocked timeouts, invalid JSON or scope changes', async () => {
  for (const result of [response({ source: 'x=>x', path: 'tests' }),
    { exit: 143, stdout: 'private', error: 'timeout' as const }, { exit: 0, stdout: 'private', error: null }]) {
    const worker = new Tirion({}, async () => result);
    const receipt = await worker.repair('x=>x', { file: 'score.js', defect: {
      test: { input: -1, expected: 0 }, observed: -1, reproduced: -1,
    } });
    assert.equal(receipt.output, null);
    assert.equal(receipt.attempts.length, 1);
    assert.ok(!JSON.stringify(receipt).includes('private'));
  }
});
