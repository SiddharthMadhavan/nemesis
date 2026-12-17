import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { canonical, evaluate, evaluationServer, windowMs, setupMs, shiftMs, remainingTime,
  evaluationLeaseMs, evaluationTimeoutMs, dockerCallMs } from '../src/evaluation.ts';
import { compare, validateCase } from '../src/blackbox.ts';
import { serveWindow } from '../src/operator.ts';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const snapshot = { 'src/app.ts': 'synthetic' };
async function setup(t: TestContext, score: () => Promise<number>) {
  const key = randomBytes(32);
  let now = 0;
  const server = evaluationServer(key, snapshot, 16, score, () => now);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const port = (server.address() as AddressInfo).port;
  return { port, key, advance: (n: number) => { now += n; } };
}

test('operator service rotates capabilities, refuses conflicting starts and cleans up only its own window', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'synthetic-window-'));
  const file = join(dir, 'session.key');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const start = () => serveWindow(dir, 0, snapshot, 16, async () => 13);
  const first = await start();
  let firstKey: Buffer;
  try {
    const address = first.server.address() as AddressInfo;
    assert.equal(address.address, '127.0.0.1');
    firstKey = readFileSync(file);
    await assert.rejects(start(), /Cannot start/);
    assert.ok(readFileSync(file).equals(firstKey));
    assert.equal((await evaluate(firstKey, snapshot, address.port)).passed, 13);
  } finally { first.stop(); }
  assert.equal(existsSync(file), false);
  const second = await start();
  try {
    first.stop();
    const address = second.server.address() as AddressInfo;
    await assert.rejects(evaluate(firstKey, snapshot, address.port), /unavailable/);
    assert.equal((await evaluate(readFileSync(file), snapshot, address.port)).passed, 13);
  } finally { second.stop(); }
  assert.equal(existsSync(file), false);
});

test('six-hour automatic authentication, exact snapshot, bounded aggregate and cached replay', async t => {
  let calls = 0;
  const { port, key, advance } = await setup(t, async () => { calls++; return 11; });
  const first = await evaluate(key, snapshot, port);
  assert.match(first.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(first, { digest: first.digest, total: 16, passed: 11 });
  advance(setupMs);
  assert.equal(await remainingTime(key, port), shiftMs);
  await assert.rejects(remainingTime(randomBytes(32), port));
  advance(shiftMs - 1);
  assert.deepEqual(await evaluate(key, snapshot, port), first);
  await assert.rejects(evaluate(randomBytes(32), snapshot, port), /unavailable/);
  await assert.rejects(evaluate(key, { ...snapshot, 'src/unapproved.ts': 'a' }, port), /unavailable/);
  advance(1);
  await assert.rejects(evaluate(key, snapshot, port), /unavailable/);
  assert.equal(calls, 1);
});

test('a last-millisecond submission can drain, but new submissions stop after the full shift', async t => {
  assert.ok(evaluationTimeoutMs > 20 * 3 * dockerCallMs);
  assert.ok(evaluationLeaseMs > evaluationTimeoutMs);
  const service = await setup(t, async () => { service.advance(evaluationTimeoutMs - 1); return 16; });
  service.advance(setupMs + shiftMs - 1);
  assert.equal((await evaluate(service.key, snapshot, service.port)).passed, 16);
  await assert.rejects(remainingTime(service.key, service.port));
  await assert.rejects(evaluate(service.key, snapshot, service.port));
});

test('a request still running when the hard shutdown deadline expires releases no verdict', async t => {
  const service = await setup(t, async () => { service.advance(windowMs); return 16; });
  await assert.rejects(evaluate(service.key, snapshot, service.port), /unavailable/);
});

test('authenticated replay and evaluator failures reveal neither private diagnostics nor invalid counts', async t => {
  let calls = 0;
  const { key, port } = await setup(t, async () => {
    if (++calls === 1) throw new Error('private canary');
    return 17;
  });
  const body = canonical(snapshot);
  const nonce = randomBytes(16).toString('hex');
  const signature = createHmac('sha256', key).update(`request:${nonce}:${body}`).digest('hex');
  for (let i = 0; i < 2; i++) {
    const res = await fetch(`http://127.0.0.1:${port}/v1/evaluate`, { method: 'POST', body,
      headers: { 'x-nonce': nonce, 'x-signature': signature } });
    assert.equal(res.status, 403);
    assert.equal(await res.text(), '');
  }
  assert.equal(calls, 1);
  await assert.rejects(evaluate(key, snapshot, port), /^Error: Evaluation unavailable$/);
});

test('snapshot serialization keeps ordinal path order for signatures regardless of insertion order', () => {
  const files = { 'src/z.ts':'one', 'src/Zeta.ts':'two', 'src/a.ts':'three' };
  assert.equal(canonical(files), '{"src/Zeta.ts":"two","src/a.ts":"three","src/z.ts":"one"}');
  assert.equal(canonical(Object.fromEntries(Object.entries(files).reverse())),canonical(files));
});

test('reject traversal, tests, aliases, large sources, invalid cases and fabricated or missing responses', () => {
  for (const name of ['src/../x.ts', 'src/x.test.ts', 'tests/a.ts', 'src/x.js', 'src\\app.ts', 'src/APP.ts']) {
    assert.throws(() => canonical({ ...snapshot, [name]: 'x' }));
  }
  assert.throws(() => canonical({ 'src/app.ts': 'x'.repeat(65537) }));
  const item = { steps: [{ request: { method: 'GET', url: '/sample' }, status: 200, fields: { 'data.n': 7 } }] };
  validateCase(item);
  assert.ok(compare(item, [{ status: 200, body: { data: { n: 7 } } }]));
  assert.ok(!compare(item, [{ status: 200, body: { data: { n: '7' } } }]));
  assert.throws(() => compare(item, []));
  assert.throws(() => compare(item, [{ status: 200 }]));
  item.steps[0].request.url = 'file:///not-a-route';
  assert.throws(() => validateCase(item));
});
