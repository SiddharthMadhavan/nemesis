import assert from 'node:assert/strict';
import test from 'node:test';
import { materialize, validateBenchmark, verifyBenchmark, type Benchmark } from '../src/benchmark.ts';
import { compare } from '../src/blackbox.ts';
import { canonical } from '../src/evaluation.ts';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseAuthorReply, stagePublic } from '../src/operator.ts';

// Procedural, non-business fixtures only: no actual benchmark behavior or expected values.
function synthetic(n: number): Benchmark {
  const keys = Array.from({ length: n }, (_, i) => `[${i}]`);
  return {
    reference: { 'src/app.ts': keys.join(' ') },
    changes: keys.map(before => ({ path: 'src/app.ts', before, after: 'x' })),
    cases: keys.map((_, i) => ({ steps: [{ request: { method: 'GET', url: `/${i}` }, status: 200, fields: {} }] })),
    tests: { 'tests/unit.test.ts': 'synthetic' }, requirements: 'synthetic',
  };
}

test('property: every supported change count reproduces independently and restoration eliminates its mismatch', async () => {
  for (let n = 15; n <= 20; n++) {
    const data = synthetic(n);
    const original = canonical(data.reference);
    let checks = 0;
    const suites: string[] = [];
    const result = await verifyBenchmark(data, 'fake', async files => { suites.push(canonical(files)); }, async (_, files, item) => {
      checks++;
      return files['src/app.ts'].includes(`[${item.steps[0].request.url.slice(1)}]`);
    });
    assert.equal(checks, 4 * n);
    assert.equal(result.total, n);
    assert.deepEqual(suites, [original, canonical(result.baseline)]);
    assert.equal(canonical(data.reference), original);
    assert.deepEqual(materialize(data, [...data.changes].reverse()), result.baseline);
  }
});

test('reject incomplete, aliased, masked and unavailable experiments, including nonpassing public tests', async () => {
  for (const n of [0, 14, 21]) assert.throws(() => validateBenchmark(synthetic(n)));
  const data = synthetic(15);
  const success = async () => {};
  await assert.rejects(verifyBenchmark(data, '', async () => { throw Error('public'); }), /public/);
  await assert.rejects(verifyBenchmark(data, '', success, async () => { throw Error('infrastructure'); }), /infrastructure/);
  for (const mismatch of [0, 1, 2, 3]) {
    let index = 0;
    await assert.rejects(verifyBenchmark(data, '', success, async () => {
      const stage = index++ % 4;
      return (stage === 0 || stage === 3) !== (stage === mismatch);
    }), /Differential/);
  }
  assert.throws(() => validateBenchmark({ ...data, tests: { '../oops.test.ts': 'text' } }));
  data.changes[0].path = 'tests/unit.test.ts';
  assert.throws(() => validateBenchmark(data));
});

test('operator staging accepts only completed tool-free replies and exports exactly the public synthetic files', t => {
  const data = synthetic(16);
  const answer = { outcome: { status: 'completed' }, tools: { calls: 0 }, final_text: JSON.stringify(data) };
  assert.throws(() => parseAuthorReply(JSON.stringify({ ...answer, tools: { calls: 1 } })));
  assert.throws(() => parseAuthorReply(JSON.stringify({ ...answer, outcome: { status: 'failed' } })));
  assert.throws(() => parseAuthorReply(JSON.stringify({ ...answer, final_text: 'incomplete' })));
  const parsed = parseAuthorReply(JSON.stringify(answer));
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-export-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stage = join(dir, 'stage');
  stagePublic(stage, parsed);
  assert.deepEqual(readdirSync(stage).sort(), ['API.md', 'src', 'tests']);
  assert.deepEqual(readdirSync(join(stage, 'tests')), ['unit.test.ts']);
  assert.deepEqual(readdirSync(join(stage, 'src')), ['app.ts']);
  assert.equal(readFileSync(join(stage, 'src/app.ts'), 'utf8'), materialize(data)['src/app.ts']);
  assert.equal(readFileSync(join(stage, 'API.md'), 'utf8'), data.requirements);
  assert.throws(() => stagePublic(stage, parsed));
});

test('property: any one-field integer drift changes the verdict without rounding or coercion', () => {
  const item = synthetic(15).cases[0];
  for (let value = -128; value <= 128; value++) {
    item.steps[0].fields = { 'a.0': value };
    for (const n of [value, value + 1, value - 1, String(value), null]) {
      assert.equal(compare(item, [{ status: 200, body: { a: [n] } }]), value === n);
    }
  }
});
