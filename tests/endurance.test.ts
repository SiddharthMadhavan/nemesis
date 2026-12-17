import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { Endurance, attemptLimit } from '../src/endurance.js';
import { Tirion } from '../src/tirion.js';

function setup(t:TestContext) {
  const directory = mkdtempSync(join(tmpdir(),'attempts-'));
  const file = join(directory,'portfolio-omega.sqlite');
  t.after(() => rmSync(directory,{ recursive:true,force:true }));
  let now = 100;
  const open = () => new Endurance(file,'paired',4,() => ++now,500);
  return { file,open,expire:() => { now = 500; } };
}

test('attempt claims precede dispatch, charge exit 75 and missing usage, survive reopening, and never borrow from fixed', async t => {
  const { file,open,expire } = setup(t);
  for (const value of [-2,0,1,3,4.2,20002,Infinity]) assert.throws(() => attemptLimit.parse(value));
  const first = open();
  const second = open();
  let launched = 0;
  try {
    assert.ok(first.fits('adaptive',1));
    const cli = new Tirion({},async () => {
      assert.equal(second.spent('adaptive'),++launched);
      return { exit:75,error:'unreachable',stdout:'private-result' };
    },first.worker('adaptive','job')('red'));
    assert.equal((await cli.discover('private-input')).attempts.length,2);
    assert.ok(!second.fits('adaptive',1));
    assert.throws(() => second.worker('adaptive','other')('blue').reserve(0),/claimed/);
    second.worker('fixed','other')('blue').reserve(0);
    assert.throws(() => first.worker('fixed','other')('blue').reserve(0),/claimed/);
    assert.equal(first.spent('fixed'),1);
  } finally { first.close(); second.close(); }
  const resumed = open();
  try {
    assert.equal(resumed.spent('adaptive'),2);
    assert.equal(resumed.spent('fixed'),1);
    expire();
    assert.throws(() => resumed.worker('fixed','other')('blue').reserve(1),/deadline/);
  } finally { resumed.close(); }
  const db = new DatabaseSync(file,{ readOnly:true });
  try {
    const rows = db.prepare('SELECT * FROM portfolio_events ORDER BY seq').all();
    assert.deepEqual(rows.map(r => r.kind),['attempt','response','attempt','response','attempt']);
    assert.doesNotMatch(JSON.stringify(rows),/private-input|private-result|modelSteps/);
  } finally { db.close(); }
});

test('simultaneous claimants cannot exceed a share and a lost response is never a refund', async t => {
  const { open } = setup(t);
  const ledger = open();
  let calls = 0;
  try {
    const work = Array.from({length:5},(_,i) => new Tirion({},async () => {
      calls++;
      throw Error('lost');
    },ledger.worker('adaptive',String(i))('blue')).discover('not sent'));
    const results = await Promise.allSettled(work);
    assert.equal(results.filter(r => r.status === 'rejected').length,5);
    assert.equal(calls,2);
    assert.equal(ledger.spent('adaptive'),2);
  } finally { ledger.close(); }
});
