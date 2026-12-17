import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { git } from '../src/git.js';
import { inspectProject, patchedSources, probePath, propose, publicText } from '../src/project.js';
import { digest } from '../src/target.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'nemesis-project-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const commit = () => {
    git(['add', '.'], root);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'snapshot'], root);
  };
  git(['init', '-q'], root);
  put('package.json', JSON.stringify({ type: 'module', scripts: { test: 'not-a-command' },
    dependencies: { fastify: '5' }, devDependencies: { vitest: '3', typescript: '5' } }));
  put('src/Z.ts', 'export const z = 1;\n');
  put('src/sub/api.ts', 'export const api = 2;');
  put('tests/api.test.ts', 'public tests');
  for (const path of ['src/secret.ts', 'src/.hidden.ts', 'src/benchmark/ref.ts', 'src/api.spec.ts',
    'src/privateRoute.ts', 'src/x.d.ts', 'tests/hidden/other.test.ts', '.env', 'vitest.config.ts']) {
    put(path, 'password = "sentinel"');
  }
  commit();
  return { root, put, commit };
}

test('only selected public committed blobs enter the frozen snapshot; dirty files have no authority', t => {
  const { root, put, commit } = fixture(t);
  const before = inspectProject(root);
  assert.equal(before.revision, git(['rev-parse', 'HEAD'], root).trim());
  assert.deepEqual(before.sources, { 'src/Z.ts': 'export const z = 1;\n', 'src/sub/api.ts': 'export const api = 2;' });
  assert.deepEqual(before.tests, { 'tests/api.test.ts': 'public tests' });
  assert.equal(JSON.stringify(before).includes('sentinel'), false);
  assert.throws(() => { before.tests['tests/api.test.ts'] = 'changed'; });
  put('tests/api.test.ts', 'new regression');
  put('src/Z.ts', 'local developer edit');
  assert.deepEqual(inspectProject(root), before);
  commit();
  assert.notEqual(inspectProject(root).fingerprint, before.fingerprint);
  assert.throws(() => inspectProject('.'));
  assert.throws(() => inspectProject(process.cwd()));
});

test('changed files are canonical, applicable and evidence-bound, including absent final newline', t => {
  const { root, put } = fixture(t);
  const project = inspectProject(root);
  const edits = [{ path: 'src/sub/api.ts', source: 'A\nB\n' }, { path: 'src/Z.ts', source: 'Z' }];
  const patch = propose(project, edits);
  assert.deepEqual(patch, propose(project, [...edits].reverse()));
  assert.equal(patch.digest, digest(JSON.stringify([['src/Z.ts', 'Z'], ['src/sub/api.ts', 'A\nB\n']])));
  put('change.diff', patch.diff);
  git(['apply', '--cached', '--check', 'change.diff'], root);
  assert.deepEqual(patchedSources(project, patch), patch.files);
  assert.equal(readFileSync(join(root, 'src/Z.ts'), 'utf8'), project.sources['src/Z.ts']);
  assert.throws(() => patchedSources(project, { ...patch, diff: patch.diff + 'injected' }));
  assert.throws(() => patchedSources(project, { ...patch, digest: '0'.repeat(64) }));
  assert.throws(() => patchedSources(project, { ...patch, files: { ...patch.files, [probePath]: 'spoof' } }));
  assert.throws(() => propose(project, [...edits, edits[0]]));
  for (const path of ['tests/api.test.ts', 'src/new.ts', 'package.json', 'src/../src/Z.ts', '__proto__']) {
    assert.throws(() => propose(project, [{ path, source: 'x' }]));
  }
  const same = { path: 'src/Z.ts', source: project.sources['src/Z.ts'] };
  assert.throws(() => propose(project, [same]));
  assert.deepEqual(propose(project, [edits[0], same]).files, { 'src/sub/api.ts': 'A\nB\n' });
});

test('credential filtering handles long colon runs, multiple URLs and ordinary ports', () => {
  for (const text of ['https://user:pass@example.invalid', 'a://host b://x:y:z@domain', 'x://a:b@']) {
    assert.throws(() => publicText(text), /Unsafe/);
  }
  for (const text of ['https://localhost:3000/users/@me', 'x://a' + ':'.repeat(60_000)]) {
    assert.equal(publicText(text),text);
  }
});

test('fail closed on unsafe public text, oversized files, probe collisions and unsupported manifests', t => {
  const { root, put, commit } = fixture(t);
  for (const text of ['password = "example"', 'x'.repeat(65_537), 'embedded\0nul']) {
    put('src/Z.ts', text);
    commit();
    assert.throws(() => inspectProject(root));
  }
  put('src/Z.ts', 'safe');
  put('package.json', '{}');
  commit();
  assert.throws(() => inspectProject(root), /Fastify/);
  put(probePath, 'not a probe');
  commit();
  assert.throws(() => inspectProject(root), /Unsafe/);
});

test('a tracked link is rejected without dereferencing it on the host', t => {
  const { root } = fixture(t);
  const id = git(['rev-parse', 'HEAD:src/Z.ts'], root).trim();
  git(['update-index', '--add', '--cacheinfo', `120000,${id},src/link.ts`], root);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'link'], root);
  assert.throws(() => inspectProject(root), /Unsafe/);
});
