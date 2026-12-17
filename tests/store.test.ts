import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname } from 'node:path';
import test from 'node:test';
import { createStore, examples, publicChecks, store } from '../fixtures/store.js';
import { canonical } from '../src/evaluation.js';
import { digest } from '../src/target.js';

test('public checkout commits just the application and ordinary suite, not scoring cases', t => {
  assert.throws(() => createStore({ ...store, 'src/extra.ts':'export {}' }), /Unexpected demo sources/);
  const project = createStore(Object.fromEntries(Object.entries(store).reverse()));
  assert.equal(dirname(project.root), tmpdir());
  assert.match(basename(project.root), /^nemesis-public-[a-zA-Z0-9]+$/);
  t.after(() => rmSync(project.root, { recursive: true, force: true }));
  assert.deepEqual(project.sources, store);
  assert.deepEqual(Object.keys(project.tests), ['tests/cart.test.ts']);
  assert.equal(examples.length, 16);
});

test('public scores cover each stateless case and are bound to the complete input', async () => {
  let calls = 0;
  const result = await publicChecks('test', store, async (_image, files, item) => {
    assert.equal(files, store);
    return item.steps.map(step => {
      assert.deepEqual(step, examples[calls++]);
      return calls % 2 === 1;
    });
  });
  assert.equal(result.digest, digest(canonical(store)));
  assert.equal(calls, 16);
  assert.equal(result.checks.filter(Boolean).length, 8);
  await assert.rejects(publicChecks('test', store, async () => { throw new Error('unavailable'); }), /unavailable/);
});
