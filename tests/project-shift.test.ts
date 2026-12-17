import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { coordinate } from '../src/analysis.js';
import { canonical } from '../src/evaluation.js';
import { digest } from '../src/target.js';
import type { checkProject } from '../src/docker.js';
import { git } from '../src/git.js';
import { runProjectShift } from '../src/project-shift.js';

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'project-shift-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'state');
  for (const folder of ['src', 'tests']) mkdirSync(join(root, folder));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { typescript: '5', fastify: '5', vitest: '3' } }));
  writeFileSync(join(root, 'src/a.ts'), 'export const a = 1');
  writeFileSync(join(root, 'src/b.ts'), 'export const b = 2');
  writeFileSync(join(root, 'tests/a.test.ts'), 'protected');
  git(['init', '-q'], root);
  git(['add', '.'], root);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'baseline'], root);
  const revision = git(['rev-parse', 'HEAD'], root).trim();
  const calls = { red: 0, blue: 0, checks: 0, cloud: 0, advice: 0 };
  const attempts = [{ exit: 0, error: null, durationMs: 1 }];
  const options: Parameters<typeof runProjectShift>[0] = {
    directory, revision, authorizedTarget: root, shiftId: 'one', image: `sha256:${'a'.repeat(64)}`, requirements: 'expect three',
    publishDraft: { githubToken: 'never-persist-this' },
    red: { async discoverProject() { calls.red++; return { attempts, output: { probe: 'test probe' } }; } },
    blue: {
      async repairProject(sources, probe, findings, _signal, previous) {
        assert.equal(probe, 'test probe');
        calls.blue++;
        if (calls.advice) {
          assert.equal(findings?.issues[0].rule, 'typescript:S100');
          assert.equal(previous?.['src/a.ts'], 'replacement 1');
        }
        return { attempts, output: { edits: Object.keys(sources).map(path => ({ path, source: `replacement ${calls.blue}` })) } };
      },
      async sonarReview(key, pr) {
        assert.equal(key, 'SiddharthMadhavan_nemesis-testbed');
        assert.equal(pr, 12);
        calls.advice++;
        return { attempts, output: { gate: 'ERROR', issues: [{ path: 'src/a.ts', line: 1, rule: 'typescript:S100' }] } };
      },
    },
  };
  const services: { checkProject: typeof checkProject; coordinate: typeof coordinate } = {
    async checkProject(project, patch, probe) {
      calls.checks++;
      assert.equal(project.tests['tests/a.test.ts'], 'protected');
      assert.equal(probe, 'test probe');
      return { build: true, regressions: true, probe: patch ? 'passed' : 'assertion', fingerprint: patch ? null : 'b'.repeat(64) };
    },
    async coordinate({ files, claim, digest }) {
      assert.equal(Object.keys(files).length, 2);
      assert.ok(claim(`analysis:${digest}`));
      assert.ok(!claim(`analysis:${digest}`));
      return { gate: ++calls.cloud === 1 ? 'failed' : 'passed', revision: String(calls.cloud).repeat(40),
        pullRequest: calls.cloud + 11, runId: calls.cloud, analysisDate: '2026-01-01T00:00:00Z' };
    },
  };
  return { options, services, calls };
}

test('real Omega project replay: two mocked candidates, advisory feedback and independent REST gate', async t => {
  const { options, services, calls } = setup(t);
  const first = await runProjectShift(options, services);
  assert.equal(first.disposition, 'accepted');
  assert.equal(first.cloud?.pullRequest, 13);
  const replay = await runProjectShift(options, services);
  assert.equal(replay.omega.replayed, first.omega.total);
  assert.equal(replay.candidate, first.candidate);
  assert.deepEqual(calls, { red: 1, blue: 2, checks: 4, cloud: 2, advice: 1 });
  const db = new DatabaseSync(join(options.directory, 'projects.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare('SELECT * FROM results').all();
    assert.equal(rows.length, first.omega.total);
    assert.ok(!JSON.stringify(rows).includes('never-persist-this'));
  } finally { db.close(); }
  await assert.rejects(runProjectShift({ ...options, requirements: 'changed' }, services), /binding/);
  await assert.rejects(runProjectShift({ ...options, revision: '0'.repeat(40) }, services), /baseline/);
});

test('public demo replays the exact score without publication, private evaluation or acceptance', async t => {
  const { options, services, calls } = setup(t);
  let scored = 0;
  const demo = { ...options, publishDraft: undefined, publicDemo: async (files: Record<string, string>) => {
    scored++;
    return { digest:digest(canonical(files)), checks:Array<boolean>(16).fill(true) };
  } };
  await assert.rejects(runProjectShift({ ...demo, publishDraft:options.publishDraft }, services), /Public demo/);
  await assert.rejects(runProjectShift({ ...demo, evaluate:async () => { throw Error(); } }, services), /Public demo/);
  const first = await runProjectShift(demo, services);
  assert.equal(first.disposition, 'human-review');
  assert.equal(first.demo?.reproduced, true);
  assert.equal(first.demo?.score?.checks.length, 16);
  const replay = await runProjectShift(demo, services);
  assert.deepEqual(replay.demo, first.demo);
  assert.equal(replay.omega.replayed, first.omega.total);
  assert.equal(scored, 1);
  assert.deepEqual(calls, { red:1, blue:1, checks:3, cloud:0, advice:0 });
  await assert.rejects(runProjectShift({ ...demo, publicDemo:undefined }, services), /binding/);
});

test('operator evaluation is checkpointed once and cannot be removed on replay', async t => {
  const { options, services } = setup(t);
  let calls = 0;
  const bound = { ...options, evaluate: async (files: Record<string, string>) => {
    calls++;
    assert.deepEqual(Object.values(files), ['replacement 2', 'replacement 2']);
    return { digest: digest(canonical(files)), total: 16, passed: 16 };
  } };
  const verified = await runProjectShift(bound, services);
  assert.equal(verified.disposition, 'accepted');
  assert.equal(verified.evaluation?.passed, 16);
  const replay = await runProjectShift(bound, services);
  assert.deepEqual(replay.evaluation, verified.evaluation);
  assert.equal(replay.omega.replayed, verified.omega.total);
  assert.equal(calls, 1);
  await assert.rejects(runProjectShift(options, services), /binding/);
});

test('a green cloud result cannot override incomplete, unrelated or unavailable operator evidence', async t => {
  for (const mode of ['partial', 'stale', 'failed', 'diagnostic']) {
    const { options, services } = setup(t);
    options.evaluate = async files => {
      if (mode === 'failed') throw Error('private diagnostic');
      return { digest: mode === 'stale' ? '0'.repeat(64) : digest(canonical(files)), total: 16,
        passed: mode === 'partial' ? 15 : 16, ...(mode === 'diagnostic' ? { detail: 'private diagnostic' } : {}) };
    };
    const result = await runProjectShift(options, services);
    assert.equal(result.cloud?.gate, 'passed');
    assert.equal(result.disposition, 'human-review');
    assert.ok(!JSON.stringify(result).includes('private diagnostic'));
    assert.equal(result.evaluation?.passed ?? null, mode === 'partial' ? 15 : null);
  }
});

test('no publication or repair after inconsistent reproduction', async t => {
  const { options, services, calls } = setup(t);
  const check = services.checkProject;
  services.checkProject = async (...args) => ({ ...await check(...args), fingerprint: String(calls.checks).repeat(64) });
  assert.equal((await runProjectShift(options, services)).disposition, 'human-review');
  assert.equal(calls.blue + calls.cloud + calls.advice, 0);
});

test('no opt-in, a failed regression or incomplete green evidence cannot authorize acceptance', async t => {
  const { options, services, calls } = setup(t);
  const local = await runProjectShift({ ...options, publishDraft: undefined }, services);
  assert.equal(local.disposition, 'human-review');
  const check = services.checkProject;
  services.checkProject = async (...args) => ({ ...await check(...args), regressions: !args[1] });
  assert.equal((await runProjectShift({ ...options, shiftId: 'regression' }, services)).disposition, 'human-review');
  assert.equal(calls.cloud, 0);
  services.checkProject = check;
  services.coordinate = async () => ({ gate: 'passed' });
  assert.equal((await runProjectShift({ ...options, shiftId: 'missing' }, services)).disposition, 'human-review');
  assert.equal(calls.advice, 0);
});
