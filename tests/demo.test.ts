import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { choose, demoProbe, gain, mutation, runDemo } from '../src/demo.js';
import { examples, store } from '../fixtures/store.js';
import { canonical, shiftMs } from '../src/evaluation.js';
import { digest } from '../src/target.js';
import { propose, type Project } from '../src/project.js';

const initial = examples.map((_, i) => ![0,1,4,8,10,12].includes(i));
const image = 'sha256:' + '1'.repeat(64);

test('Red explores failed groups and Blue learns from comparable reproduced attempts, not unanswered probes', () => {
  const first = choose(initial, [])!;
  assert.deepEqual(first, { red:'boundaries', blue:'comparisons', index:0 });
  const row = { ...first, reproduced:true, improved:false };
  const second = choose(initial, [row])!;
  assert.equal(second.red, 'money');
  const history = [row, { ...second, reproduced:false, improved:false }];
  const third = choose(initial, history)!;
  assert.equal(third.index, 1);
  assert.equal(third.blue, 'rounding');
  assert.equal(choose(initial, [...history, { ...third, reproduced:true, improved:true }])?.blue, 'rounding');
  const noRounding = { ...store, 'src/pricing.ts': 'export const price = 1;' };
  assert.equal(choose(initial, history, noRounding)?.blue, 'comparisons');
  assert.equal(choose(initial.map(() => true), history), null);
  assert.match(demoProbe(0), /checkout/);
  assert.equal(mutation(store, first.blue, first.index, 0)?.path, 'src/inventory.ts');
  assert.equal(mutation(store, second.blue, second.index, 0)?.path, 'src/pricing.ts');
});

test('a higher total cannot erase a regression or earn credit for a different case', () => {
  const after = initial.map((v, i) => v || i === 0 || i === 1);
  assert.equal(gain(initial, after, 0), true);
  assert.equal(gain(initial, after, 8), false);
  after[2] = false;
  assert.equal(gain(initial, after, 0), false);
  assert.equal(gain(initial, [], 0), false);
});

test('durable schedule resumes an interrupted trial and does not reset the six-hour clock', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'demo-manager-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const options = { id:'test', directory, image, live:false, once:true };
  let now = 1000;
  let created = 0;
  let scored = 0;
  let runs = 0;
  const project: Project = { root:directory, revision:'1'.repeat(40), moduleType:'module', fingerprint:'0'.repeat(64),
    sources:store, tests:{} };
  const api: NonNullable<Parameters<typeof runDemo>[1]> = {
    now: () => now, wait: async ms => { now += ms; },
    inspectProject: () => project, createStore: () => { created++; return project; },
    publicChecks: async () => { scored++; return { digest:digest(canonical(store)), checks:initial }; },
    async runProjectShift(input) {
      assert.equal(input.shiftId, 'test-0');
      assert.equal(input.publishDraft, undefined);
      if (++runs === 1) throw new Error('interrupted');
      const probe = await input.red.discoverProject(store, {}, '');
      const blue = await input.blue.repairProject(store, probe.output!.probe, null);
      const patch = propose(project, blue.output!.edits);
      const score = { checks: initial.map((v,i) => v || i === 0), digest:digest(canonical({ ...store, ...patch.files })) };
      return { id:input.shiftId, revision:project.revision, candidate:patch.digest, cloud:null, disposition:'human-review',
        demo:{ observed:null, verified:null, redAttempts:[], blueAttempts:[], reproduced:true, uncertain:false, patch, score }, omega:{ total:1, failed:0, replayed:0, succeeded:1, journaled:1 } };
    },
  };
  await assert.rejects(runDemo(options, api), /interrupted/);
  now += 30_000;
  const result = await runDemo(options, api);
  assert.equal(result.passed, 11);
  assert.equal(result.history.length, 1);
  assert.equal(result.deadline, new Date(1000 + shiftMs).toISOString());
  await assert.rejects(runDemo({ ...options, live:true }, api), /binding/);
  now += shiftMs;
  assert.equal((await runDemo(options, api)).status, 'budget');
  assert.deepEqual([created,scored,runs], [1,1,2]);

  const expired = { ...options, id:'expired' };
  await assert.rejects(runDemo(expired, { ...api, async runProjectShift() { throw Error('crash'); } }), /crash/);
  now += shiftMs;
  assert.equal((await runDemo(expired, api)).status, 'human-review');
  assert.equal(runs, 2);

  const start = now;
  let trials = 0;
  const shift = await runDemo({ ...options, id:'auto', once:false }, { ...api, async runProjectShift(input) {
    assert.equal(input.shiftId, `auto-${trials++}`);
    return { id:input.shiftId, revision:project.revision, candidate:null, cloud:null, disposition:'human-review',
      demo:{ observed:null, verified:null, redAttempts:[], blueAttempts:[], reproduced:false, uncertain:false, patch:null, score:null }, omega:{ total:1, failed:0, replayed:0, succeeded:1, journaled:1 } };
  } });
  assert.equal(shift.status, 'budget');
  assert.equal(now - start, shiftMs);
  assert.equal(trials, 60);

  let probes = 0;
  const retry = await runDemo({ ...options, id:'retry', once:false }, { ...api, async runProjectShift(input) {
    const probe = await input.red.discoverProject(store, {}, '');
    const repeated = ++probes > 1 && probe.output?.probe === demoProbe(0);
    if (repeated) {
      assert.equal(probe.output?.probe, demoProbe(0));
      const repair = await input.blue.repairProject(store, probe.output!.probe, null);
      assert.deepEqual(repair.output?.edits, [mutation(store, 'comparisons', 0, 0)]);
    }
    return { id:input.shiftId, revision:project.revision, candidate:null, cloud:null, disposition:'human-review',
      demo:{ observed:null, verified:null, redAttempts:[], blueAttempts:[], reproduced:false, uncertain:repeated, patch:null, score:null }, omega:{ total:1, failed:0, replayed:0, succeeded:1, journaled:1 } };
  } });
  assert.equal(retry.status, 'human-review');
});
