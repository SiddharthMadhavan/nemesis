import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { Tirion, tirionExecutable } from '../src/tirion.js';

test('only accepts absolute executable overrides and never searches PATH', () => {
  assert.equal(tirionExecutable({ NEMESIS_TIRION_BIN: process.execPath }), process.execPath);
  for (const override of ['tirion', './bin/tirion', '']) {
    assert.equal(tirionExecutable({ NEMESIS_TIRION_BIN: override, PATH: process.env.PATH }), undefined);
  }
  if (process.platform === 'win32') {
    assert.equal(tirionExecutable({ LOCALAPPDATA: 'C:\\Local' }), 'C:\\Local\\Programs\\tirion\\tirion.exe');
    assert.equal(tirionExecutable({ NEMESIS_TIRION_BIN: '\\bin\\tirion.exe' }), undefined);
  }
});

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
  assert.deepEqual(result.attempts.map(a => a.modelSteps), [undefined, 1]);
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

test('structured uses the same stdin-only invocation and validates both envelope and custom output', async () => {
  const schema = z.strictObject({ paths: z.array(z.string()).max(2) });
  const json = z.toJSONSchema(schema);
  const data = { paths: ['a.js', 'b.js'] };
  const worker = new Tirion({ model: 'runtime-model' }, async ({ args, prompt }) => {
    assert.equal(prompt, 'source-as-data');
    assert.ok(!args.join(' ').includes(prompt));
    for (const [key, value] of Object.entries({
      '--prompt': '-', '--deny-tool': '*', '--max-model-requests': '1', '--timeout': '90',
      '--output-schema': JSON.stringify(json), '--output-schema-retries': '0', '--format': 'result-json',
      '--build-base-model': 'runtime-model', '--prompt-permission-mode': 'fail-on-ask',
    })) assert.equal(args[args.indexOf(key) + 1], value);
    for (const flag of ['--no-subagents', '--no-memory-auto-save', '--ephemeral']) assert.ok(args.includes(flag));
    return response(data);
  });
  assert.deepEqual((await worker.structured('source-as-data', json, schema)).output, data);
  for (const invalid of [response({ ...data, extra: true }), { ...response(data), exit: 1 },
    { ...response(data), stdout: JSON.stringify({ structured_output: data }) }]) {
    const result = await new Tirion({}, async () => invalid).structured('x', json, schema);
    assert.equal(result.output, null);
    assert.equal(result.attempts.length, 1);
    assert.ok(result.attempts[0].error);
  }
});

const findings = { gate: 'ERROR' as const, issues: [{ rule: 'typescript:S123', path: 'src/cart.ts', line: 3 }] };
const counts = { calls: 2, successes: 2, errors: 0, denials: 0 };
function reviewResponse(extra = {}) {
  return { exit: 0, error: null, stdout: JSON.stringify({ ...JSON.parse(response(findings).stdout),
    tools: counts, model_steps: 3, ...extra }) };
}

test('only Blue advisory reads can use the two MCP routes; findings reach a tool-free patch request', async () => {
  const sources = { 'src/cart.ts': 'export const total = 2' };
  const edits = [{ path: 'src/cart.ts', source: 'export const total = 1' }];
  const worker = new Tirion({}, async ({ sonar, args, prompt }) => {
    assert.equal(args[args.indexOf('--prompt-permission-mode') + 1], 'fail-on-ask');
    assert.ok(!args.some(a => /allow-network|auto-approve|mcp-config/.test(a)));
    if (sonar) {
      assert.ok(!args.includes('--deny-tool') && !prompt.includes('export const'));
      assert.deepEqual(args.flatMap((v, i) => v === '--allow-tool' ? [args[i + 1]] : []), [
        'mcp__sonarqube_ci__get_project_quality_gate_status', 'mcp__sonarqube_ci__search_sonar_issues_in_projects']);
      return reviewResponse();
    }
    assert.equal(args[args.indexOf('--deny-tool') + 1], '*');
    assert.ok(!args.includes('--allow-tool'));
    assert.ok(prompt.includes('export const'));
    return prompt.includes('typescript:S123') ? response({ edits }) : response({ probe: 'example' });
  });
  const red = await worker.discoverProject(sources, {}, 'expect one');
  assert.equal(red.output?.probe, 'example');
  const review = await worker.sonarReview('org_testbed', 7);
  assert.deepEqual(review.output, findings);
  const repair = await worker.repairProject(sources, red.output!.probe, review.output);
  assert.deepEqual(repair.output, { edits });
});

test('MCP auth, permissions, missing tools and degraded analysis cannot produce trusted findings', async () => {
  for (const error of ['auth', 'permission'] as const) {
    const worker = new Tirion({}, async () => ({ exit: 1, error, stdout: 'private' }));
    const result = await worker.sonarReview('org_testbed', 7);
    assert.equal(result.output, null);
    assert.deepEqual(result.attempts.map(a => a.error), [error]);
    assert.ok(!JSON.stringify(result).includes('private'));
  }
  for (const extra of [{ model_steps: 1 }, { tools: undefined }, { tools: { ...counts, denials: 1 } },
    { tools: { ...counts, successes: 1 } }, { mcp_degraded: [{ state: 'failed' }] },
    { structured_output: { ...findings, gate: 'unavailable' } }, { structured_output: { ...findings, message: 'extra' } }]) {
    const result = await new Tirion({}, async () => reviewResponse(extra)).sonarReview('org_testbed', 7);
    assert.equal(result.output, null);
    assert.equal(result.attempts.length, 1);
  }
  const unavailable = { gate: 'unavailable', issues: [] };
  const worker = new Tirion({}, async () => reviewResponse({ structured_output: unavailable }));
  assert.deepEqual((await worker.sonarReview('org_testbed', 7)).output, unavailable);
  await assert.rejects(worker.sonarReview('project\nextra', 7));
  await assert.rejects(worker.sonarReview('org_testbed', 0));
});

test('cancellation prevents dispatch and trumps late retryable receipts', async () => {
  const controller = new AbortController();
  let calls = 0;
  const worker = new Tirion({}, async ({ signal }) => {
    assert.equal(signal, controller.signal);
    calls++;
    controller.abort();
    return { exit: 75, stdout: 'private', error: 'unreachable' };
  });
  const during = await worker.structured('x', {}, z.object({}), controller.signal);
  const before = await worker.discover('x', controller.signal);
  for (const receipt of [during, before]) {
    assert.equal(receipt.output, null);
    assert.deepEqual(receipt.attempts.map(a => a.error), ['uncertain']);
  }
  assert.equal(calls, 1);
});
