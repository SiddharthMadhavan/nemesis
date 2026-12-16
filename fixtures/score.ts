import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A fresh, nonsecret Git repository outside Nemesis. No packages, hooks or scripts. */
export function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nemesis-score-'));
  const dispose = () => rmSync(root, { recursive: true, force: true });
  try {
    execFileSync('git', ['init', '--quiet', '--template=', root], {
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_CONFIG_NOSYSTEM: '1' },
    });
    writeFileSync(join(root, 'score.js'), 'score => score');
    writeFileSync(join(root, 'regressions.json'), JSON.stringify([
      { input: 0, expected: 0 }, { input: 37, expected: 37 }, { input: 100, expected: 100 },
    ]));
    return { root, dispose };
  } catch (error) { dispose(); throw error; }
}
