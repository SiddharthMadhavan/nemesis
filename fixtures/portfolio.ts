import { examples, regression, rules, store, type PublicCase } from './store.js';
import { canonical, type Snapshot } from '../src/evaluation.js';
import { digest } from '../src/target.js';

export type Scenario = { name: string; sources: Snapshot; cases: PublicCase[]; suite: string; requirements: string };

// Public policies. Every case contains its initial stock and exercises a fresh checkout.
function policy(name: string, reserve: number, threshold: number, divisor: number, cap: number): Scenario {
  const requirements = `POST /checkout. Keep ${reserve} units in reserve. Accept orders leaving exactly that amount, ` +
    `otherwise reject insufficient stock with 409. Cancellation restores stock and returns zero due. ` +
    `With a coupon at or above ${threshold} cents, subtract 1/${divisor} of subtotal rounded to nearest cent (half up). ` +
    `Allow refunds up to the smaller of paid cost and ${cap} cents inclusive; excess returns 422.`;
  const sources = {
    ...store,
    'src/inventory.ts': `export function reserve(available: number, quantity: number) {
  return available - quantity > ${reserve} ? available - quantity : null;
}
`,
    'src/pricing.ts': `export function price(subtotal: number, coupon: boolean) {
  if (coupon && subtotal > ${threshold}) return subtotal - Math.floor(subtotal / ${divisor});
  return subtotal;
}
`,
    'src/orders.ts': `export function settle(cost: number, refund: number) {
  return refund >= Math.min(cost, ${cap}) ? null : cost - refund;
}
`,
  };
  const order = (stock: number, qty: number, cents: number, coupon = false, refund = 0, cancel = false) =>
    ({ stock: stock + reserve, qty, cents, coupon, refund, cancel });
  const inputs = [order(1,1,300), order(3,3,200), order(1,2,400), order(0,1,100),
    order(5,2,threshold/2,true), order(3,1,threshold-1,true), order(3,1,threshold), order(4,2,threshold,true),
    order(4,1,threshold+divisor/2,true), order(3,1,threshold+divisor/2-1,true),
    order(4,1,threshold+divisor-1,true), order(5,1,threshold+divisor-1),
    order(4,1,cap+200,false,cap), order(4,1,cap+200,false,cap+1),
    order(4,1,300,false,301), order(5,2,threshold,true,0,true)];
  const cases = inputs.map((payload, i) => {
    const { stock, qty, cents, coupon, refund, cancel } = payload;
    const amount = qty * cents;
    // Integer arithmetic, separate from the guest's floating-point implementation.
    const saving = coupon && amount >= threshold ? Math.trunc((2 * amount + divisor) / (2 * divisor)) : 0;
    const status = stock - reserve < qty ? 409 : refund > cap || refund > amount - saving ? 422 : 200;
    const fields: Record<string, number> = status === 200 ?
      { stock: cancel ? stock : stock - qty, due: cancel ? 0 : amount - saving - refund } : {};
    return { request: { ...examples[i].request, payload }, status, fields };
  });
  const suite = regression.replace('stock: 5, qty: 2, cents: 600, coupon: true', 'stock: 20, qty: 2, cents: 600, coupon: false')
    .replace('stock: 3, due: 1000', 'stock: 18, due: 1120').replace('stock: 5, due: 0', 'stock: 20, due: 0');
  return { name, requirements, sources, cases, suite };
}

export const scenarios: Scenario[] = [
  { name: 'checkout', sources: store, cases: examples, suite: regression, requirements: rules },
  policy('wholesale', 5, 4000, 8, 1500),
  policy('clearance', 0, 800, 4, 400),
  policy('limited-stock', 2, 2000, 20, 800),
];

export function scenarioId(scenario: Scenario) {
  return digest(JSON.stringify([scenario.name, canonical(scenario.sources), scenario.cases, scenario.suite, scenario.requirements]));
}
