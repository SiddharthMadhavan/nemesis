import { commerceName } from '../src/portfolio-limits.js';
import { fulfilment, fulfilmentContract, fulfilmentRules } from './fulfilment.js';
import { charges, chargesContract, chargeRules } from './charges.js';
import { settlement, settlementContract, settlementRules } from './settlement.js';
import type { Challenge } from './commerce-contract.js';
import type { PublicCase } from './store.js';
import { scenarioId, type Scenario } from './portfolio.js';
import { canonical, type Snapshot } from '../src/evaluation.js';
import { digest } from '../src/target.js';

const app = `import Fastify from 'fastify';
import { z } from 'zod';
import { fulfil } from './inventory.js';
import { price } from './pricing.js';
import { settle } from './orders.js';

const checkout = z.record(z.string().regex(/^[a-z][A-Za-z]{0,31}$/),z.int().min(0).max(100000));
export function buildApp() {
  const server = Fastify();
  server.post('/checkout',(request,reply) => {
    const input = checkout.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error:'invalid' });
    const p = { stock:20,qty:2,cents:500,coupon:0,refund:0,cancel:0,...input.data };
    try {
      const order = fulfil(p);
      if (order.cancelled) return { ...order,due:0 };
      const invoice = price(p,order.subtotal,order.qty);
      const payment = settle(p,invoice.total,order.qty,order.stock);
      const receipt = { ...order,...invoice,...payment };
      if (!Object.values(receipt).every(Number.isSafeInteger)) return reply.code(422).send({ error:'range' });
      return receipt;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (['cart','stock','order'].includes(error.message)) return reply.code(409).send({ error:error.message });
      if (['pricing','refund','billing','loyalty'].includes(error.message)) return reply.code(422).send({ error:error.message });
      throw error;
    }
  });
  return server;
}
`;

export const reference:Snapshot = { 'src/app.ts':app,'src/inventory.ts':fulfilment,'src/pricing.ts':charges,'src/orders.ts':settlement };
const requirements = ['POST /checkout is a fresh order snapshot. All inputs are nonnegative integers, flags are 0 or 1. Defaults: stock 20, qty 2, cents 500, no coupon, refund or cancellation. Cancelled orders owe zero. Price the edited cart; settle the entire invoice including freight and taxes. All money in cents.',
  fulfilmentContract,chargesContract,settlementContract].join('\n');

export const protectedSuite = `import { test,expect } from 'vitest';
import { buildApp } from '../src/app.js';
test('checkout records remain independent and invalid writes are rejected',async () => {
  const app = buildApp();
  try {
    const post = (payload:Record<string,number>) => app.inject({method:'POST',url:'/checkout',payload});
    const invalidInputs:Record<string,number>[] = [{qty:-1},{cents:1.5},{stock:100001}];
    for (const invalid of invalidInputs) expect((await post(invalid)).statusCode).toBe(400);
    for (let i=0;i<2;i++) {
      const receipt = await post({stock:20,qty:2,cents:500});
      expect(receipt.statusCode).toBe(200);
      expect(receipt.json()).toMatchObject({stock:18,qty:2,subtotal:1000,net:1000,shipping:0,tax:0,total:1000,due:1000});
    }
  } finally { await app.close(); }
});`;

const integration:Challenge[] = [
  { name:'edited-cart-freight',level:'cross',rule:'Parcel count uses the edited quantity, not the original line.',
    before:'freight(p, net, qty)',after:'freight(p, net, p.qty)',input:{addQty:3,shipMode:1,shipPack:2},expect:{qty:5,shipping:700,due:3200} },
  { name:'invoice-redemption',level:'cross',rule:'The points limit includes charged freight and tax.',
    before:'redeemed * 2 > total',after:'redeemed * 2 > p.qty * p.cents',input:{shipMode:1,taxBps:1000,pointBalance:800,pointUse:700},expect:{total:1400,due:700,points:100} },
];

const groups = [fulfilmentRules,[...chargeRules,integration[0]],[...settlementRules,integration[1]]];
const paths = ['src/inventory.ts','src/pricing.ts','src/orders.ts'];
const offsets = [0,4,12];
const widths = [4,8,4];
// Two independent failures, excluded from both endurance challenges and their control examples.
const holdouts = [fulfilmentRules[0],chargeRules[0]];
const pools = groups.map(rules => rules.filter(r => !holdouts.includes(r)));
export const challenges = Array.from({length:Math.max(...pools.map(p => p.length))},(_,i) =>
  pools.flatMap(pool => pool[i] ? [pool[i]] : [])).flat();

export function example(rule:Challenge):PublicCase {
  const payload = { stock:20,qty:2,cents:500,coupon:0,refund:0,cancel:0,...rule.input };
  if (!Object.keys(rule.expect).length && !rule.status) throw Error('Missing independent expectation');
  return { request:{method:'POST',url:'/checkout',payload},status:rule.status ?? 200,fields:rule.expect };
}

export function buildScenario(name:string, targets:Challenge[],seed:number) {
  const sources = { ...reference };
  const cases = pools.flatMap((pool,i) => Array.from({length:widths[i]},(_,j) => pool[(seed+j)%pool.length]));
  const triggers:number[] = [];
  for (const target of targets) {
    const group = groups.findIndex(rules => rules.includes(target));
    const path = paths[group];
    if (!path || sources[path].split(target.before).length !== 2 || target.before === target.after) throw Error(`Invalid edit: ${target.name}`);
    sources[path] = sources[path].replace(target.before,() => target.after);
    const index = offsets[group] + (group === 1 && (seed % 2 || name === 'calibration') ? 4 : 0);
    const existing = cases.indexOf(target);
    if (existing >= 0) cases[existing] = cases[index];
    cases[index] = target;
    triggers.push(index);
  }
  const scenario:Scenario = { name,sources,cases:cases.map(example),suite:protectedSuite,requirements };
  return { scenario,triggers,targets };
}

export const catalogue = challenges.map((rule,i) => buildScenario(commerceName(i),[rule],i));
export const calibration = buildScenario('calibration',holdouts,0);
export const commerce = catalogue.map(c => c.scenario);
export const contentId = digest(JSON.stringify([canonical(reference),...commerce.map(scenarioId),scenarioId(calibration.scenario)]));
