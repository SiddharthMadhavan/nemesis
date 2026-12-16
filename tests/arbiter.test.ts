import assert from 'node:assert/strict';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from '../fixtures/score.js';
import { decide, execute, generate, reproduce, verify } from '../src/arbiter.js';
import { inspect } from '../src/target.js';
import { qualityGate } from '../src/sonar.js';

const fixed = 'n => Math.min(100, Math.max(0, n))';
const probe = generate({ input: -1 });

test('guest returns primitives only and has no ambient Node privileges', async () => {
  for (const code of ['(', '4', 'x => NaN', 'x => ({})', 'x => process.env', 'x => require("fs")',
    'x => { while(true) {} }', 'x => new ArrayBuffer(16*1024*1024).byteLength']) {
    assert.equal(await execute(code, 3), null, code);
  }
  assert.equal(await execute(fixed, 110), 100);
});

test('real guest executions distinguish a defect from crashes, passing cases and flaky evidence', async t => {
  const target = fixture();
  t.after(target.dispose);
  const snapshot = inspect(target.root);
  for (const observed of [null, 0, -3]) assert.equal(await reproduce(snapshot, probe, observed), null);
  const defect = await reproduce(snapshot, probe, await execute(snapshot.source, probe.input));
  assert.ok(defect);
  const result = await verify(snapshot, true, defect, fixed);
  assert.match(result.patch!.diff, /-score => score/);
  assert.equal(decide(result, 'passed').disposition, 'accepted');
  for (const gate of ['pending', 'unavailable', 'failed'] as const) {
    assert.notEqual(decide(result, gate).disposition, 'accepted');
  }
  assert.equal((await verify(snapshot, true, defect, 'x=>0')).issue, 'regression');
  assert.equal((await verify(snapshot, true, defect, 'x=>(')).issue, 'case');
  writeFileSync(join(target.root, 'regressions.json'), '[]');
  assert.equal((await verify(snapshot, true, defect, fixed)).issue, 'drift');
});

test('refuse controller, non-regular files and invalid oracles', t => {
  assert.throws(() => inspect('.'));
  const target = fixture();
  t.after(target.dispose);
  const file = join(target.root, 'regressions.json');
  writeFileSync(file, '[{"input":10,"expected":11}]');
  assert.throws(() => inspect(target.root), /oracle/);
  unlinkSync(file);
  mkdirSync(file);
  assert.throws(() => inspect(target.root), /Unsafe/);
});

test('unit: mocked Cloud lookup requires exact revision, analysis and non-ignored OK', async () => {
  const mock = (revision: string, status: string, ignoredConditions = false): typeof fetch => async url => {
    const path = new URL(String(url));
    if (path.pathname.endsWith('/search')) return Response.json({ analyses: [{ revision, key: 'specific' }] });
    assert.equal(path.searchParams.get('analysisId'), 'specific');
    return Response.json({ projectStatus: { status, ignoredConditions } });
  };
  const gate = (request: typeof fetch) => qualityGate('candidate', 'project', undefined, request);
  assert.equal(await gate(mock('other', 'OK')), 'pending');
  assert.equal(await gate(mock('candidate', 'OK')), 'passed');
  assert.equal(await gate(mock('candidate', 'OK', true)), 'unavailable');
  assert.equal(await gate(mock('candidate', 'ERROR')), 'failed');
  assert.equal(await gate(async () => Response.error()), 'unavailable');
});
