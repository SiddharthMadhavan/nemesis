import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { coordinate } from '../src/analysis.js';

const baseSha = '1'.repeat(40);
const revision = '2'.repeat(40);
const baseTree = '3'.repeat(40);
const tree = '4'.repeat(40);
const repo = 'approved/fixture';
const project = 'approved_fixture';
const files = { 'src/z.ts': 'export const z = 10;', 'src/nested/a.ts': 'export const a = "ø";' };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const digest = hash(Object.entries(files).sort());
const branch = `nemesis/${hash([repo, baseSha, digest])}`;
const ref = (name: string, sha: string) => ({ ref: `refs/heads/${name}`, object: { type: 'commit', sha } });
const repository = { full_name: repo };
const number = 42;
const analysisDate = '2026-02-02T10:11:20+0000';
const blob = (text: string) => hash(text).slice(0, 40);
const leaf = (path: string, sha: string) => ({ path, type: 'blob', mode: '100644', sha });
const build = leaf('.github/workflows/build.yml', 'a'.repeat(40));
const message = `Nemesis candidate ${digest}`;

function fixture(t: TestContext) {
  const claimed = new Set<string>();
  const calls: { path: string; init: RequestInit; url: URL; claims: number }[] = [];
  const head = { ref: branch, sha: revision, repo: repository };
  const base = { ref: 'main', sha: baseSha, repo: repository };
  const pr = { number, head, base, state: 'open', draft: true, merged: false, auto_merge: null };
  const run = { id: 7, head_sha: revision, head_branch: branch, event: 'pull_request', path: build.path,
    pull_requests: [{ number, head, base }], repository, head_repository: repository,
    status: 'completed', conclusion: 'success', created_at: '2026-02-02T10:10:00Z' };
  const analysis = { key: '42', branch, base: 'main', url: `https://github.com/${repo}/pull/42`,
    commit: { sha: revision }, analysisDate, status: { qualityGateStatus: 'OK' } };
  const state = {
    branch: false, pr: false, lost: '', run, draft: pr, analysis,
    changes: [build, ...Object.entries(files).map(([path, content]) => leaf(path, blob(content)))],
    gate: { status: 'OK', ignoredConditions: false },
    change: (path: string, data: unknown): unknown => data,
  };
  const input = { repo, project, baseSha, files, digest, githubToken: 'github-secret', sonarToken: 'sonar-secret',
    timeoutMs: 4500, claim(op: string) {
      if (claimed.has(op)) return false;
      claimed.add(op);
      return true;
    } };
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const path = url.pathname.replace(`/repos/${repo}/`, '').replace('/api/', '');
    calls.push({ path, init, url, claims: claimed.size });
    const post = init.method === 'POST';
    function result(data: unknown) {
      if (post && state.lost === path) throw new Error('Lost response github-secret');
      return Response.json(state.change(path, data), { status: post ? 201 : 200 });
    }
    for (const text of Object.values(files)) {
      if (path === `git/blobs/${blob(text)}`) return result({ sha:blob(text), encoding:'base64',
        size:Buffer.byteLength(text), content:Buffer.from(text).toString('base64') + '\n' });
    }
    switch (path) {
      case 'git/ref/heads/main': return result(ref('main', baseSha));
      case `git/ref/heads/${branch}`: return state.branch ? result(ref(branch, revision)) : new Response(null, { status: 404 });
      case `git/commits/${baseSha}`: return result({ sha: baseSha, tree: { sha: baseTree }, parents: [], message: 'base' });
      case `git/trees/${baseTree}`: return result({ sha: baseTree, truncated: false,
        tree: [build, ...Object.keys(files).map(path => leaf(path, 'c'.repeat(40)))] });
      case 'git/trees': return result({ sha: tree });
      case 'git/commits': case `git/commits/${revision}`:
        return result({ sha: revision, tree: { sha: tree }, parents: [{ sha: baseSha }], message });
      case `git/trees/${tree}`: return result({ sha: tree, truncated: false, tree: state.changes });
      case 'git/refs': state.branch = true; return result(ref(branch, revision));
      case 'pulls':
        if (!post) return result(state.pr ? [pr] : []);
        state.pr = true;
        return result(pr);
      case 'pulls/42': return result(pr);
      case 'actions/workflows/build.yml/runs': return result({ total_count: 1, workflow_runs: [run] });
      case 'project_pull_requests/list': return result({ pullRequests: [analysis] });
      case 'qualitygates/project_status': return result({ projectStatus: state.gate });
      default: throw new Error('Unexpected request');
    }
  });
  const posts = () => calls.filter(c => c.init.method === 'POST');
  return { input, state, calls, posts, claimed };
}

test('publishes only the exact proposed tree and draft; binds PR, workflow and bracketed Cloud evidence', async t => {
  const { input, calls, posts, claimed } = fixture(t);
  const expected = { gate: 'passed', revision, pullRequest: 42, runId: 7, analysisDate };
  assert.deepEqual(await coordinate(input), expected);
  assert.deepEqual(posts().map(c => [c.path, c.claims]), [['git/trees', 1], ['git/commits', 2], ['git/refs', 3], ['pulls', 4]]);
  assert.equal(claimed.size, 4);
  const [treeBody, commitBody, refBody, prBody] = posts().map(c => JSON.parse(String(c.init.body)));
  assert.deepEqual(treeBody, { base_tree: baseTree, tree: Object.entries(files).sort().map(([path, content]) =>
    ({ path, content, type: 'blob', mode: '100644' })) });
  assert.deepEqual(commitBody, { tree, parents: [baseSha], message });
  assert.deepEqual(refBody, { ref: `refs/heads/${branch}`, sha: revision });
  assert.equal(prBody.draft, true);
  assert.equal(prBody.head, branch);
  assert.equal(prBody.base, 'main');
  for (const { init, url } of calls) {
    const github = url.origin === 'https://api.github.com';
    assert.ok(github || url.origin === 'https://sonarcloud.io');
    assert.equal(new Headers(init.headers).get('Authorization'), `Bearer ${github ? input.githubToken : input.sonarToken}`);
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal);
  }
  assert.deepEqual(calls.filter(c => c.url.hostname === 'sonarcloud.io').map(c => c.url.search),
    [`?project=${project}`, `?projectKey=${project}&pullRequest=42`, `?project=${project}`]);
  assert.deepEqual(await coordinate(input), expected);
  assert.equal(posts().length, 4);
});

test('before publishing a ref, verify exact changed bytes, not just a matching Git object ID', async t => {
  for (const invalid of [{ sha:baseSha }, { encoding:'utf8' }, { size:1 },
    { content:Buffer.from('export const z = 20;').toString('base64') }, { content:'???' }]) {
    const { input, state, posts } = fixture(t);
    state.change = (path,data) => path === `git/blobs/${blob(files['src/z.ts'])}` ? Object.assign({},data,invalid) : data;
    assert.deepEqual(await coordinate(input), { gate:'unavailable' });
    assert.deepEqual(posts().map(p => p.path), ['git/trees','git/commits']);
  }
});

test('rejects invalid inputs and protected paths before even a read or claim', async t => {
  const { input, calls, claimed } = fixture(t);
  for (const bad of [{ repo: 'x/..' }, { repo: 'x/y?oops' }, { project: 'a&b' }, { baseSha: 'main' },
    { githubToken: '' }, { digest: '0'.repeat(64) }, { timeoutMs: Infinity }, { files: {}, digest: hash([]) }]) {
    assert.deepEqual(await coordinate({ ...input, ...bad }), { gate: 'unavailable' });
  }
  for (const path of ['src/../a.ts', 'src/a.js', 'src/test/a.ts', 'src/x.test.ts', 'src/dir\\a.ts',
    'tests/a.ts', '.github/workflows/build.yml', 'src//a.ts', '/src/a.ts']) {
    const bad = { [path]: 'text' };
    assert.deepEqual(await coordinate({ ...input, files: bad, digest: hash(Object.entries(bad)) }), { gate: 'unavailable' });
  }
  assert.equal(calls.length, 0);
  assert.equal(claimed.size, 0);
});

for (const lost of ['git/trees', 'git/commits', 'git/refs', 'pulls']) {
  test(`lost ${lost} receipt: no duplicate write; only reconcile with visible proof`, async t => {
    const { input, state, posts } = fixture(t);
    state.lost = lost;
    assert.deepEqual(await coordinate(input), { gate: 'unavailable' });
    const replay = await coordinate(input);
    assert.equal(replay.gate, state.branch ? 'passed' : 'unavailable');
    assert.equal(new Set(posts().map(c => c.path)).size, posts().length);
  });
}

test('a denied or throwing durable claim is not permission to dispatch', async t => {
  const { input, posts } = fixture(t);
  for (const claim of [() => false, () => { throw new Error('github-secret'); }]) {
    assert.deepEqual(await coordinate({ ...input, claim }), { gate: 'unavailable' });
  }
  assert.deepEqual(posts(), []);
});

test('recovery rejects a different parent, truncated tree, symlink, extra or changed protected files', async t => {
  const { input, state, posts } = fixture(t);
  state.branch = state.pr = true;
  for (const [endpoint, override] of [
    ['git/ref/heads/main', ref('main', revision)], [`git/commits/${revision}`, { parents: [{ sha: revision }] }],
    [`git/trees/${baseTree}`, { truncated: true }], [`git/trees/${tree}`, { tree: state.changes.slice(1) }],
    [`git/trees/${tree}`, { tree: [...state.changes, leaf('tests/test.ts', revision)] }],
    [`git/trees/${tree}`, { tree: [{ ...build, sha: revision }, ...state.changes.slice(1)] }],
    [`git/trees/${tree}`, { tree: [build, { ...state.changes[1], mode: '120000' }, state.changes[2]] }],
    [`git/trees/${tree}`, { tree: [build, { ...state.changes[1], sha: blob('wrong') }, state.changes[2]] }],
  ] as const) {
    state.change = (path, data) => path === endpoint ? Object.assign({}, data, override) : data;
    assert.equal((await coordinate(input)).gate, 'unavailable');
  }
  assert.equal(posts().length, 0);
});

test('a green run cannot substitute for a matching workflow, head, base and PR or excuse later drift', async t => {
  const { input, state } = fixture(t);
  state.branch = state.pr = true;
  for (const mismatch of [{ path: 'other.yml' }, { event: 'push' }, { head_sha: baseSha },
    { pull_requests: [] }, { conclusion: 'failure' }, { head_repository: { full_name: 'other/fixture' } }]) {
    state.change = (path, data) => path.endsWith('/runs') ? { total_count: 1, workflow_runs: [{ ...state.run, ...mismatch }] } : data;
    assert.equal((await coordinate(input)).gate, 'unavailable');
  }
  for (const mismatch of [{ draft: false }, { state: 'closed' }, { auto_merge: {} },
    { head: { ...state.draft.head, sha: baseSha } }, { base: { ...state.draft.base, ref: 'other' } }]) {
    let reads = 0;
    state.change = (path, data) => path === 'pulls/42' && ++reads === 2 ? { ...state.draft, ...mismatch } : data;
    assert.equal((await coordinate(input)).gate, 'unavailable');
  }
});

test('unrelated, stale, unstable, ignored or malformed gate evidence can never pass', async t => {
  const { input, state } = fixture(t);
  for (const mismatch of [{ commit: { sha: baseSha } }, { branch: 'other' }, { url: 'https://github.com/other/repo/pull/42' },
    { analysisDate: '2025-01-01T00:00:00Z' }, { status: { qualityGateStatus: 'ERROR' } }, { analysisId: 'bad\nvalue' }]) {
    state.change = (path, data) => path.endsWith('/list') ? { pullRequests: [{ ...state.analysis, ...mismatch }] } : data;
    assert.equal((await coordinate(input)).gate, 'unavailable');
  }
  let reads = 0;
  state.change = (path, data) => path.endsWith('/list') && ++reads === 2 ? { pullRequests: [] } : data;
  assert.equal((await coordinate(input)).gate, 'unavailable');
  state.change = (_, data) => data;
  state.gate.ignoredConditions = true;
  assert.equal((await coordinate(input)).gate, 'unavailable');
  state.gate.status = state.analysis.status.qualityGateStatus = 'ERROR';
  assert.equal((await coordinate(input)).gate, 'failed');
});

test('selects immutable analysis ID when supplied; bounded wait for missing PR analysis or queued run', async t => {
  const { input, state, calls } = fixture(t);
  state.change = (path, data) => path.endsWith('/list') ? { pullRequests: [{ ...state.analysis, analysisId: 'abc-1' }] } : data;
  assert.equal((await coordinate(input)).analysisId, 'abc-1');
  assert.equal(calls.find(c => c.path.endsWith('project_status'))?.url.search, '?analysisId=abc-1');
  state.change = (path, data) => path.endsWith('/list') ? { pullRequests: [] } : data;
  assert.equal((await coordinate(input)).gate, 'pending');
  state.run.status = 'queued';
  assert.equal((await coordinate(input)).gate, 'pending');
  assert.equal(calls.filter(c => c.path.endsWith('/project_status')).length, 1);
});
