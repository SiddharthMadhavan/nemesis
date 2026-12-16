import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Ledger } from '../src/ledger.js';
import type { Experiment } from '../src/contracts.js';

const experiment: Experiment = { shiftId: 's', experimentId: 'e', fingerprint: '0'.repeat(64), strategy: 'score-boundary-v1' };

test('checkpoints and write-ahead dispatch claims survive a reopened database', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const path = join(dir, 'state.sqlite');
  const ledger = new Ledger(path, experiment);
  const director = { role: 'director', experiment };
  ledger.complete('inspect', director);
  assert.equal(ledger.claim('discover'), true);
  ledger.close();
  const resumed = new Ledger(path, experiment);
  try {
    assert.deepEqual(resumed.output('inspect'), director);
    assert.equal(resumed.claim('discover'), false);
    assert.equal(resumed.output('discover'), undefined);
    assert.throws(() => resumed.complete('repair', null));
    assert.equal(resumed.checkpoint().pending[0], 'discover');
    assert.equal(resumed.stats(), undefined);
    assert.throws(() => new Ledger(path, { ...experiment, fingerprint: 'a'.repeat(64) }), /already bound/);
  } finally { resumed.close(); }
});
