import { z } from 'zod';
import type { Api } from './api.js';

export const sha = z.string().regex(/^[a-f0-9]{40}$/);
const object = z.object({ sha });
const commit = object.extend({ tree: object, parents: z.array(object), message: z.string() });
const entry = object.extend({ path: z.string().min(1), type: z.enum(['tree', 'blob', 'commit']), mode: z.string() });
const tree = object.extend({ truncated: z.literal(false), tree: z.array(entry) });
const id = z.int().positive();
const workflow = '.github/workflows/build.yml';

function ref(value: unknown, name: string) {
  return z.object({ ref: z.literal(`refs/heads/${name}`), object: object.extend({ type: z.literal('commit') }) })
    .parse(value).object.sha;
}

function requireMatch(matches: boolean): asserts matches {
  if (!matches) throw new Error('GitHub evidence mismatch');
}

async function entries(api: Api, root: string) {
  const result = tree.parse(await api.github(`git/trees/${root}`, { recursive: '1' }));
  const map = new Map(result.tree.map(item => [item.path, item]));
  requireMatch(result.sha === root && map.size === result.tree.length);
  return map;
}

export interface Candidate {
  repo: string; baseSha: string; digest: string; branch: string; files: [string, string][];
}

// Git object IDs locate blobs. Verify the actual bytes rather than trusting a legacy hash.
async function checkBlob(api: Api, oid: string, content: string) {
  const blob = z.object({ sha: z.literal(oid), encoding: z.literal('base64'),
    size: z.literal(Buffer.byteLength(content)), content: z.string() })
    .parse(await api.github(`git/blobs/${oid}`));
  requireMatch(blob.content.replaceAll(/[\r\n]/g, '') === Buffer.from(content).toString('base64'));
}

/** Compare every leaf path, mode, type and unchanged ID, including on recovery. */
async function prepare(api: Api, { baseSha, digest, branch, files }: Candidate, existing: unknown) {
  const base = commit.parse(await api.github(`git/commits/${baseSha}`));
  requireMatch(base.sha === baseSha);
  const expected = await entries(api, base.tree.sha);
  const build = expected.get(workflow);
  requireMatch(build?.type === 'blob' && build.mode === '100644');
  const replacements = new Map(files);
  const changes = files.map(([path, content]) => {
    const old = expected.get(path);
    if (old?.type !== 'blob' || old.mode !== '100644') throw new Error('Invalid change');
    return { path, content, type: old.type, mode: old.mode };
  });
  const message = `Nemesis candidate ${digest}`;
  let revision: string;
  let createdTree: string | undefined;
  if (existing === undefined) {
    createdTree = object.parse(await api.create('tree', 'git/trees', { base_tree: base.tree.sha, tree: changes })).sha;
    const result = commit.parse(await api.create('commit', 'git/commits', { tree: createdTree, parents: [baseSha], message }));
    revision = result.sha;
    requireMatch(result.tree.sha === createdTree && result.parents.length === 1 && result.parents[0].sha === baseSha);
  } else {
    revision = ref(existing, branch);
  }
  const candidate = commit.parse(await api.github(`git/commits/${revision}`));
  requireMatch(candidate.sha === revision && revision !== baseSha && candidate.message === message &&
    candidate.parents.length === 1 && candidate.parents[0].sha === baseSha &&
    (!createdTree || candidate.tree.sha === createdTree));
  const actual = await entries(api, candidate.tree.sha);
  requireMatch(actual.size === expected.size);
  for (const [path, before] of expected) {
    const after = actual.get(path);
    requireMatch(after?.type === before.type && after.mode === before.mode);
    const content = replacements.get(path);
    if (content !== undefined) {
      requireMatch(after.sha !== before.sha);
      await checkBlob(api, after.sha, content);
    } else if (before.type !== 'tree') requireMatch(after.sha === before.sha);
  }
  if (existing === undefined) {
    const created = await api.create('ref', 'git/refs', { ref: `refs/heads/${branch}`, sha: revision });
    requireMatch(ref(created, branch) === revision);
  }
  return revision;
}

export async function draft(api: Api, input: Candidate) {
  const { repo, branch, baseSha } = input;
  async function checkMain() {
    requireMatch(ref(await api.lookupRef('main'), 'main') === baseSha);
  }
  await checkMain();
  const existing = await api.lookupRef(branch);
  const pulls = z.array(z.object({ number: id })).max(1).parse(await api.github('pulls', {
    state: 'all', head: `${repo.split('/')[0]}:${branch}`, per_page: '2',
  }));
  requireMatch(existing !== undefined || pulls.length === 0);
  const revision = await prepare(api, input, existing);
  const repository = z.object({ full_name: z.string().refine(name => name.toLowerCase() === repo.toLowerCase()) });
  const head = z.object({ ref: z.literal(branch), sha: z.literal(revision) });
  const base = z.object({ ref: z.literal('main'), sha: z.literal(baseSha) });
  const pr = z.object({ number: id, draft: z.literal(true), state: z.literal('open'), merged: z.literal(false),
    auto_merge: z.null(), head: head.extend({ repo: repository }), base: base.extend({ repo: repository }) });
  async function checkRefs() {
    requireMatch(ref(await api.lookupRef(branch), branch) === revision);
    await checkMain();
  }
  await checkRefs();
  const number = pulls[0]?.number ?? pr.parse(await api.create('pr', 'pulls', {
    title: `Nemesis: review ${input.digest.slice(0, 12)}`, base: 'main', head: branch, draft: true,
  })).number;
  async function checkDraft() {
    requireMatch(pr.parse(await api.github(`pulls/${number}`)).number === number);
  }
  await checkDraft();
  const run = z.object({
    id, path: z.literal(workflow), event: z.literal('pull_request'), head_sha: z.literal(revision),
    head_branch: z.literal(branch), repository, head_repository: repository,
    pull_requests: z.tuple([z.object({ number: z.literal(number), head, base })]),
    status: z.enum(['queued', 'in_progress', 'completed', 'requested', 'waiting', 'pending']),
    conclusion: z.string().nullable(), created_at: z.iso.datetime(),
  });
  async function actions() {
    const page = z.object({ total_count: z.int().min(0).max(1), workflow_runs: z.array(run).max(1) })
      .parse(await api.github('actions/workflows/build.yml/runs', {
        event: 'pull_request', branch, head_sha: revision, per_page: '2',
      }));
    requireMatch(page.total_count === page.workflow_runs.length);
    return page.workflow_runs[0];
  }
  return { revision, number, actions, async recheck(runId: number) {
    const current = await actions();
    requireMatch(current?.id === runId && current.status === 'completed' && current.conclusion === 'success');
    await checkRefs();
    await checkDraft();
  } };
}
