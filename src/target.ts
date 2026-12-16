import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { CandidatePatch, Source, TestCase } from './contracts.js';

export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export const oracle = (input: number) => Math.max(0, Math.min(100, input));
const home = realpathSync(fileURLToPath(new URL('..', import.meta.url)));

function outside(parent: string, child: string) {
  const path = relative(parent, child);
  return path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path);
}

/** Only two named regular files are read. No checkout configuration, hooks or build scripts. */
export function inspect(authorized: string) {
  const root = realpathSync(authorized);
  if (relative(resolve(authorized), root) || !outside(home, root) || !outside(root, home) ||
      !lstatSync(join(root, '.git')).isDirectory()) throw new Error('Unauthorized target layout');
  function read(file: string) {
    const path = join(root, file);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8192 || realpathSync(path) !== path) {
      throw new Error('Unsafe target file');
    }
    return readFileSync(path, 'utf8');
  }
  const raw = read('score.js');
  const tests = read('regressions.json');
  const source = Source.parse(raw);
  const regressions = z.array(TestCase).min(1).max(32).parse(JSON.parse(tests));
  if (regressions.some(c => oracle(c.input) !== c.expected)) throw new Error('Wrong regression oracle');
  return { root, source, regressions, fingerprint: digest(JSON.stringify([raw, tests])) };
}
export type Snapshot = ReturnType<typeof inspect>;

export function intact(snapshot: Snapshot) {
  try { return inspect(snapshot.root).fingerprint === snapshot.fingerprint; }
  catch { return false; }
}

export function candidate(before: string, source: string): CandidatePatch | null {
  if (source === before) return null;
  const minus = before.split('\n');
  const plus = source.split('\n');
  const diff = ['--- a/score.js', '+++ b/score.js', `@@ -1,${minus.length} +1,${plus.length} @@`,
    ...minus.map(line => '-' + line), ...plus.map(line => '+' + line)].join('\n') + '\n';
  return CandidatePatch.parse({ file: 'score.js', source, diff, digest: digest(source) });
}
