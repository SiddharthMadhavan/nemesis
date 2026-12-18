// Standalone PUBLIC demonstration only. These strings are never imported as host application code.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from '../src/git.js';
import { inspectProject } from '../src/project.js';
import { canonical, type Snapshot } from '../src/evaluation.js';
import { statelessChecks } from '../src/blackbox.js';
import { digest } from '../src/target.js';

export const rules = 'POST /checkout simulates one fresh order. Reserve up to the available units, including the last unit. ' +
  'Reject insufficient stock with 409. SAVE applies from 1000 cents inclusive, worth 10% off rounded to nearest cent, halves up. ' +
  'Cancellation before payment returns stock and leaves zero due. A refund up to the paid amount is allowed; excess returns 422.';
export const store: Snapshot = {
  'src/inventory.ts': `export function reserve(available: number, quantity: number) {
  return quantity < available ? available - quantity : null;
}
`,
  'src/pricing.ts': `export function price(subtotal: number, coupon: boolean) {
  if (!coupon || subtotal <= 1000) return subtotal;
  return subtotal - Math.floor(subtotal / 10);
}
`,
  'src/orders.ts': `export function settle(cost: number, refund: number) {
  return refund >= cost ? null : cost - refund;
}
`,
  'src/app.ts': `import Fastify from 'fastify';
import { z } from 'zod';
import { reserve } from './inventory.js';
import { price } from './pricing.js';
import { settle } from './orders.js';
const input = z.object({ stock: z.int().nonnegative(), qty: z.int().positive().max(100),
  cents: z.int().positive().max(100000), coupon: z.boolean(), refund: z.int().nonnegative(), cancel: z.boolean() });
export function buildApp() {
  const app = Fastify();
  app.post('/checkout', (request, reply) => {
    const parsed = input.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid' });
    const { stock, qty, cents, coupon, refund, cancel } = parsed.data;
    const left = reserve(stock, qty);
    if (left === null) return reply.code(409).send({ error: 'stock' });
    if (cancel) return { stock, due: 0 };
    const due = settle(price(qty * cents, coupon), refund);
    if (due === null) return reply.code(422).send({ error: 'refund' });
    return { stock: left, due };
  });
  return app;
}
`,
};
export const regression = `import { test, expect } from 'vitest';
import { buildApp } from '../src/app.js';
test('partial payment refund and cancellation', async () => {
  const app = buildApp();
  try {
    const payload = { stock: 5, qty: 2, cents: 600, coupon: true, refund: 80, cancel: false };
    const checkout = (cancel: boolean) => app.inject({ method: 'POST', url: '/checkout', payload: { ...payload, cancel } });
    expect((await checkout(false)).json()).toEqual({ stock: 3, due: 1000 });
    expect((await checkout(true)).json()).toEqual({ stock: 5, due: 0 });
  } finally { await app.close(); }
});`;

// Separate, inspectable API oracle. Each POST starts from explicit stock; no shared database state.
export const examples = [
  // stock, qty, cents, coupon, refund, cancel, HTTP, due
  [1,1,500,0,0,0,200,500], [2,2,600,1,0,0,200,1080], [1,2,500,0,0,0,409,0], [0,1,500,0,0,0,409,0],
  [3,2,500,1,0,0,200,900], [4,1,999,1,0,0,200,999], [2,1,1000,0,0,0,200,1000], [4,2,600,1,0,0,200,1080],
  [3,1,1005,1,0,0,200,904], [2,1,1004,1,0,0,200,904], [4,2,509,1,0,0,200,916], [3,1,1234,0,0,0,200,1234],
  [5,1,500,0,500,0,200,0], [5,1,500,0,501,0,422,0], [4,2,600,1,80,0,200,1000], [4,2,600,1,0,1,200,0],
].map(([stock, qty, cents, coupon, refund, cancel, status, due]) => ({
  request: { method: 'POST', url: '/checkout', payload: { stock, qty, cents, coupon: !!coupon, refund, cancel: !!cancel } },
  status, fields: status === 200 ? { stock: cancel ? stock : stock - qty, due } : {} as Record<string, number>,
}));

export type PublicCase = { request:{ method:string; url:string; payload:Record<string,number | boolean> & { refund:number } };
  status:number; fields:Record<string,number> };

export async function publicChecks(image: string, sources: Snapshot, run = statelessChecks, cases:PublicCase[] = examples) {
  const checks = await run(image, sources, { steps: cases });
  return { digest: digest(canonical(sources)), checks };
}

export function createStore(sources: Snapshot = store, suite = regression) {
  const names = Object.keys(sources);
  if (names.length !== Object.keys(store).length || names.some(name => !Object.hasOwn(store, name))) {
    throw Error('Unexpected demo sources');
  }
  const root = mkdtempSync(join(tmpdir(), 'nemesis-public-'));
  for (const name of ['src', 'tests']) mkdirSync(join(root, name));
  for (const [name, text] of Object.entries(sources)) writeFileSync(join(root, name), text);
  writeFileSync(join(root, 'tests/cart.test.ts'), suite);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module', dependencies: { fastify: '5', zod: '4', typescript: '5', vitest: '4' } }));
  git(['init', '-q', '--template='], root);
  git(['add', '.'], root);
  git(['-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', 'commit', '-qm', 'public store'], root);
  return inspectProject(root);
}
