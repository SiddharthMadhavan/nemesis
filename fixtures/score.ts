import { git } from '../src/git.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A fresh, nonsecret Git repository outside Nemesis. No packages, hooks or scripts. */
export function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nemesis-score-'));
  const dispose = () => rmSync(root, { recursive: true, force: true });
  try {
    git(['init', '--quiet', '--template=', root]);
    writeFileSync(join(root, 'score.js'), 'score => score');
    writeFileSync(join(root, 'regressions.json'), JSON.stringify([
      { input: 0, expected: 0 }, { input: 37, expected: 37 }, { input: 100, expected: 100 },
    ]));
    return { root, dispose };
  } catch (error) { dispose(); throw error; }
}
