import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { checkProject } from '../src/docker.js';
import { git } from '../src/git.js';
import { inspectProject, probePath, propose } from '../src/project.js';

const image = `sha256:${'a'.repeat(64)}`;
const probe = 'generated probe';
const regression = 'tests/api.test.ts';
function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'nemesis-docker-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['src', 'tests']) mkdirSync(join(root, dir));
  writeFileSync(join(root, 'src/api.ts'), 'original');
  writeFileSync(join(root, regression), 'protected');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { fastify: '5', typescript: '5', vitest: '3' } }));
  git(['init', '-q'], root);
  git(['add', '.'], root);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture'], root);
  const project = inspectProject(root);
  const patch = propose(project, [{ path: 'src/api.ts', source: 'candidate' }]);
  return { project, patch };
}

// Mock the Docker CLI transport, not the adapter's result. Never execute fixture or generated code.
function transport(t: TestContext) {
  const calls: { args: string[]; binary: string; opts: childProcess.ExecFileOptions }[] = [];
  const stages: Record<string, string>[] = [];
  let mode = 'passed';
  t.mock.method(childProcess, 'execFile', (binary: string, args: string[], opts: childProcess.ExecFileOptions,
    done: (error: unknown, stdout: string) => void) => {
    calls.push({ args, binary, opts });
    return { stdin: { on() {}, end(input: string) {
      const fail = { code: 1 };
      if (mode === 'docker') return done({ code: 'ENOENT' }, '');
      if (args.includes('--user=10002:10002')) stages.push(JSON.parse(input));
      if (args.includes('/node_modules/typescript/bin/tsc') && mode === 'compile') return done(fail, 'TS1005');
      if (!args.includes('/node_modules/vitest/vitest.mjs')) return done(null, '');
      const probing = !!stages.at(-1)?.[probePath];
      if (probing && mode === 'timeout') return done({ killed: true, code: 1 }, '');
      if (probing && mode === 'empty') return done(null, '');
      const failing = probing && mode !== 'passed';
      const state = failing ? 'failed' : 'passed';
      const error = { name: mode === 'runtime' ? 'TypeError' : 'AssertionError', message: 'expected 500 to be 200',
        actual: '500', expected: '200', atProbe: true };
      const cases = [{ name: 'route', state, inverted: false, errors: failing ? [error] : [] }];
      const files = [{ path: '/work/' + (probing ? probePath : regression), state, errors: 0, cases }];
      done(failing ? fail : null, JSON.stringify({ id: mode === 'spoof' && probing ? 'invented' : input,
        reason: state, unhandled: mode === 'unhandled' && probing ? 1 : 0, files: mode === 'no-regression' ? [] : files }));
    } } };
  });
  return { calls, stages, set: (value: string) => { mode = value; } };
}

test('mock CLI: separate limited guests, no host mounts or inherited credentials, immutable test inputs', async t => {
  const { project, patch } = setup(t);
  const { calls, stages } = transport(t);
  const result = await checkProject(project, patch, probe, image, { typecheck: 'tsc-exact', vitest: 'vitest-bail' });
  assert.deepEqual(result, { build: true, regressions: true, probe: 'passed', fingerprint: null });
  assert.equal(calls.length, 12);
  assert.equal(stages.length, 3);
  for (const { args, binary, opts } of calls) {
    assert.ok(isAbsolute(binary));
    assert.deepEqual(Object.keys(opts.env ?? {}), ['SystemRoot']);
    assert.equal(opts.shell, false);
    assert.ok(opts.timeout && opts.timeout <= 30_000 && opts.maxBuffer);
    assert.equal(args[0], '--config');
    assert.equal(args.some(a => /^(-v|--mount|--volume|--env)/.test(a)), false);
    if (args[2] === 'run') {
      for (const flag of ['--network=none', '--read-only', '--user=10001:10001', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--pids-limit=96', '--memory=768m', '--cpus=1', '--pull=never', image]) {
        assert.ok(args.includes(flag));
      }
      assert.ok(args.some(a => a.startsWith('--tmpfs=/work:') && a.includes('uid=10002')));
    }
    if (args.includes('vitest.config.mjs')) assert.ok(args.includes('--bail=1'));
  }
  assert.equal(calls.filter(c => c.args[2] === 'rm').length, 3);
  assert.equal(stages.every(files => files['src/api.ts'] === 'candidate'), true);
  assert.equal(JSON.parse(stages[0]['tsconfig.json']).compilerOptions.exactOptionalPropertyTypes, true);
  assert.equal(stages[1][regression], 'protected');
  assert.equal(stages[1][probePath], undefined);
  assert.equal(stages[2][regression], undefined);
  assert.equal(stages[2][probePath], probe);
  assert.equal(project.sources['src/api.ts'], 'original');
});

test('mock CLI: independent assertion receipts agree; no receipt, unrelated failures and skipped work cannot reproduce', async t => {
  const { project } = setup(t);
  const { set } = transport(t);
  const run = () => checkProject(project, null, probe, image);
  set('assertion');
  const first = await run();
  assert.equal(first.probe, 'assertion');
  assert.match(first.fingerprint ?? '', /^[0-9a-f]{64}$/);
  assert.deepEqual(await run(), first);
  for (const failure of ['runtime', 'empty', 'timeout', 'spoof', 'unhandled', 'no-regression', 'compile', 'docker']) {
    set(failure);
    const result = await run();
    assert.equal(result.probe, 'error', failure);
    assert.equal(result.fingerprint, null);
    if (failure === 'no-regression') assert.equal(result.regressions, false);
    if (failure === 'compile' || failure === 'docker') assert.equal(result.build, false);
  }
});

test('mock CLI: reject drift, forged patches, command injection and mutable images before execution', async t => {
  const { project, patch } = setup(t);
  const { calls } = transport(t);
  await checkProject(project, { ...patch, files: { [regression]: 'changed' } }, probe, image);
  await checkProject(project, null, probe, 'node:latest');
  await checkProject(project, null, probe, image, { vitest: 'custom script' as never });
  await checkProject({ ...project, revision: '0'.repeat(40) }, null, probe, image);
  assert.equal(calls.length, 0);
});
