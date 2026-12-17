import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { git } from './git.js';
import { digest } from './target.js';

export type Project = {
  root: string; revision: string; fingerprint: string;
  sources: Record<string, string>; tests: Record<string, string>; moduleType: 'module' | 'commonjs';
};
export type Patch = { files: Record<string, string>; diff: string; digest: string };
export const probePath = 'tests/nemesis-probe.test.ts';
const home = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const limit = 64 * 1024;
const ineligible = /bench|hidden|private|secret|credential|oracle|\.d\.ts$|(?:^|[./_-])(?:spec|test|tests|fixtures?|node_modules|keys?|tokens?|passwords?)(?:[./_-]|$)/i;
const secret = /-----BEGIN [^\n]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-|AKIA)[\w-]{16,}|(?:password|api[_-]?key|secret|token)["']?\s*[:=]\s*["'`][^"'`]+/i;

function hasUrlCredentials(value: string) {
  for (const match of value.matchAll(/:\/\/([^\s/]+)/g)) {
    const authority = match[1];
    const colon = authority.indexOf(':', 1);
    if (colon > 0 && authority.lastIndexOf('@') > colon + 1) return true;
  }
  return false;
}

export function publicText(value: string) {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value) > limit ||
      /[\0\uD800-\uDFFF\uFFFD]/u.test(value) || secret.test(value) || hasUrlCredentials(value)) throw new Error('Unsafe public text');
  return value;
}

function outside(parent: string, child: string) {
  const path = relative(parent, child);
  return path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path);
}

function eligible(path: string) {
  if (path.length > 160 || !/^(src|tests)\/(?:[a-zA-Z0-9][\w.-]*\/)*[a-zA-Z0-9][\w.-]*\.ts$/.test(path)) return false;
  const test = path.startsWith('tests/');
  if (test && !path.endsWith('.test.ts')) return false;
  return !ineligible.test(path.slice(test ? 6 : 4, test ? -8 : -3) + '.ts');
}

const manifest = z.object({
  type: z.enum(['module', 'commonjs']).default('commonjs'),
  dependencies: z.record(z.string(), z.string()).default({}),
  devDependencies: z.record(z.string(), z.string()).default({}),
});

/** Inspect Git objects only. Never check out, follow tracked links, invoke scripts, or read dirty files. */
export function inspectProject(authorized: string): Project {
  if (!isAbsolute(authorized) || /^[\\/]{2}/.test(authorized)) throw new Error('Expected absolute local checkout');
  const root = realpathSync(authorized);
  if (relative(resolve(authorized), root) || !outside(home, root) || !outside(root, home) ||
      !lstatSync(join(root, '.git')).isDirectory()) throw new Error('Unauthorized target layout');
  const read = (...args: string[]) => {
    try { return git(args, root); } catch { throw new Error('Cannot read bounded Git snapshot'); }
  };
  const revision = read('rev-parse', '--verify', 'HEAD^{commit}').trim();
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(revision) ||
      relative(root, read('rev-parse', '--show-toplevel').trim())) throw new Error('Invalid Git root or revision');
  const tree = read('ls-tree', '-rlz', revision, '--', 'src', 'tests', 'package.json');
  const sources: Record<string, string> = {}, tests: Record<string, string> = {};
  const seen = new Set<string>();
  let size = 0, pkg = '';
  for (const entry of tree.split('\0')) {
    const [header, path] = entry.split('\t', 2);
    if (!path || (path !== 'package.json' && !eligible(path))) continue;
    const [mode, type, oid, bytes] = header.split(/ +/);
    const key = path.toLowerCase();
    if (entry.includes('\t', header.length + 1) || !/^100(644|755)$/.test(mode) || type !== 'blob' ||
        !/^\d+$/.test(bytes) || +bytes > limit || (size += +bytes) > 512 * 1024 ||
        seen.size >= 80 || seen.has(key) || key === probePath) throw new Error('Unsafe or oversized project');
    seen.add(key);
    const text = publicText(read('cat-file', 'blob', oid));
    if (path === 'package.json') pkg = text;
    else (path.startsWith('src/') ? sources : tests)[path] = text;
  }
  let data;
  try { data = manifest.parse(JSON.parse(pkg)); } catch { throw new Error('Invalid package manifest'); }
  const deps = { ...data.dependencies, ...data.devDependencies };
  if (!deps.fastify || !deps.typescript || !deps.vitest || !Object.keys(sources).length || !Object.keys(tests).length) {
    throw new Error('Expected Fastify, TypeScript, Vitest and public sources and tests');
  }
  const fingerprint = digest(JSON.stringify([revision, pkg, sources, tests]));
  return Object.freeze({ root, revision, fingerprint, moduleType: data.type,
    sources: Object.freeze(sources), tests: Object.freeze(tests) });
}

function lines(text: string, prefix: string) {
  const parts = text.split('\n');
  const final = text.endsWith('\n');
  if (final) parts.pop();
  return { count: parts.length, body: parts.map(line => prefix + line + '\n').join('') +
    (final ? '' : '\\ No newline at end of file\n') };
}

const editsSchema = z.array(z.strictObject({ path: z.string().max(160), source: z.string().max(limit) })).min(1).max(8);

export function propose(project: Project, edits: Array<{ path: string; source: string }>): Patch {
  const changed = new Map<string, string>();
  const seen = new Set<string>();
  for (const { path, source } of editsSchema.parse(edits)) {
    if (!path.startsWith('src/') || !eligible(path) || !Object.hasOwn(project.sources, path) || seen.has(path)) {
      throw new Error('Duplicate or protected edit');
    }
    seen.add(path);
    if (publicText(source) !== project.sources[path]) changed.set(path, source);
  }
  if (!changed.size) throw new Error('Empty patch');
  const pairs = [...changed].sort(([a], [b]) => a < b ? -1 : 1);
  const diff = pairs.map(([path, source]) => {
    const old = lines(project.sources[path], '-'), next = lines(source, '+');
    return `--- a/${path}\n+++ b/${path}\n@@ -1,${old.count} +1,${next.count} @@\n${old.body}${next.body}`;
  }).join('');
  return { files: Object.fromEntries(pairs), diff, digest: digest(JSON.stringify(pairs)) };
}

/** Reconstruct the patch, never interpret a caller-provided diff as instructions. */
export function patchedSources(project: Project, patch: Patch | null) {
  if (patch === null) return { ...project.sources };
  const edits = Object.entries(patch.files).map(([path, source]) => ({ path, source }));
  const expected = propose(project, edits);
  if (expected.digest !== patch.digest || expected.diff !== patch.diff || edits.length !== Object.keys(expected.files).length) {
    throw new Error('Patch evidence mismatch');
  }
  return { ...project.sources, ...expected.files };
}
