import type { Challenge } from './commerce-contract.js';

export const settlementContract = `Settlement (invalid requests: 422). Optional fields default to zero unless noted.
pointUse spends unexpired points (pointBalance less pointExpired) at one cent each in lots of 25, up to half the order total. No overdrafts or excess expiry.
For in-store orders only (no shipment), counterQty returns up to the quantity purchased. Require whole counterPack groups (default 1) unless counterRecall. With counterLostReceipt require refundVoucher. counterVendor and counterExchange each count subsets of counterQty. Restock units not sent to the vendor before filling exchanges; reject shortfalls.
Only non-exchanged returns restore points spent and refund the order after pointUse, each prorated by unit count and rounded down once. Deduct counterFee per refunded unit from this credit (minimum zero); counterFault waives fees.
Add refund to returnCredit. Together with refundPrior this cannot exceed the order after pointUse. Send today's entire refund to voucherRefund if refundVoucher, otherwise cashRefund. Both routes reduce due.
pointMember earns one point per whole dollar paid after pointUse, doubled for pointGold. Reverse earnings down to the entitlement on the remaining order after all refunds. points is the closing balance. Plans are billed separately and earn no points.
planRate per seat per cycle: positive planSeats (default 1), positive planDays (default 30), planLeft at most planDays (default full cycle). Subtract planTrial days from days left, minimum zero. Round the combined prorated charge to nearest cent, halves up.
A nonzero planPrevious rate waives planSetup and credits all seats for days left before trial, rounded down. Bill planExtra per unit of planUsage over pooled planIncluded per seat. Apply planCredit to the plan only. Add net planCharge to due; unused credit becomes planCarry.`;

export const settlement = `function billPlan(p: Record<string, number>) {
  const seats = p.planSeats ?? 1;
  const cycle = p.planDays ?? 30;
  const left = p.planLeft ?? cycle;
  if (!seats || !cycle || left > cycle) throw new Error('billing');

  const active = Math.max(0, left - (p.planTrial ?? 0));
  const recurring = Math.round((p.planRate ?? 0) * seats * active / cycle);
  const previous = p.planPrevious ?? 0;
  const unused = Math.floor(previous * seats * left / cycle);
  const setup = previous ? 0 : (p.planSetup ?? 0);
  const allowance = (p.planIncluded ?? 0) * seats;
  const overage = Math.max(0, (p.planUsage ?? 0) - allowance) * (p.planExtra ?? 0);
  const invoice = recurring + setup + overage - unused - (p.planCredit ?? 0);
  return { planCharge: Math.max(0, invoice), planCarry: Math.max(0, -invoice) };
}

export function settle(p: Record<string, number>, total: number, qty: number, stock: number) {
  const balance = p.pointBalance ?? 0;
  const usable = balance - (p.pointExpired ?? 0);
  const redeemed = p.pointUse ?? 0;
  if (redeemed > usable || redeemed % 25 || redeemed * 2 > total) throw new Error('loyalty');
  const paid = total - redeemed;

  const returned = p.counterQty ?? 0;
  const vendor = p.counterVendor ?? 0;
  const exchanges = p.counterExchange ?? 0;
  if (returned > qty || vendor > returned || exchanges > returned) throw new Error('refund');
  if (returned && p.shipQty) throw new Error('refund');
  const pack = p.counterPack ?? 1;
  if (returned && !p.counterRecall && (!pack || returned % pack)) throw new Error('refund');
  if (returned && p.counterLostReceipt && !p.refundVoucher) throw new Error('refund');
  const available = stock + returned - vendor;
  if (exchanges > available) throw new Error('refund');
  const back = returned - exchanges;
  const prorated = Math.floor(paid * back / qty);
  const fee = p.counterFault ? 0 : (p.counterFee ?? 0) * back;
  const returnCredit = Math.max(0, prorated - fee);

  const prior = p.refundPrior ?? 0;
  const issued = (p.refund ?? 0) + returnCredit;
  const refundable = paid - prior;
  if (issued > refundable) throw new Error('refund');
  const net = paid - (prior + issued);
  const voucherRefund = p.refundVoucher ? issued : 0;
  const { planCharge, planCarry } = billPlan(p);

  const restored = Math.floor(redeemed * back / qty);
  const rate = p.pointMember ? (p.pointGold ? 2 : 1) : 0;
  const earned = Math.floor(paid / 100) * rate;
  const retained = Math.floor(net / 100) * rate;
  const reversed = earned - retained;
  const points = usable - redeemed + restored + earned - reversed;
  return {
    due: net + planCharge, stock: available - exchanges,
    returnCredit, cashRefund: issued - voucherRefund, voucherRefund,
    points, earned, reversed, restored, planCharge, planCarry,
  };
}
`;

export const settlementRules: Challenge[] = [
  {
    name: 'full-reimbursement', level: 'easy', rule: 'Allow a refund of the entire remaining payment.',
    before: 'issued > refundable', after: 'issued >= refundable',
    input: { refund: 1000 }, expect: { due: 0, cashRefund: 1000 },
  },
  {
    name: 'cumulative-refund-limit', level: 'medium', rule: 'Earlier refunds reduce the amount still refundable.',
    before: 'const refundable = paid - prior;', after: 'const refundable = paid;',
    input: { refundPrior: 700, refund: 400 }, status: 422, expect: {},
  },
  {
    name: 'prior-payment-history', level: 'medium', rule: 'Deduct past refunds from due without paying them out again.',
    before: 'paid - (prior + issued)', after: 'paid - issued',
    input: { refundPrior: 250, refund: 120 }, expect: { due: 630, cashRefund: 120 },
  },
  {
    name: 'combined-reimbursement', level: 'cross', rule: 'Pay both the manual adjustment and the return credit.',
    before: '(p.refund ?? 0) + returnCredit', after: 'Math.max(p.refund ?? 0, returnCredit)',
    input: { refund: 80, counterQty: 1 }, expect: { cashRefund: 580, due: 420 },
  },
  {
    name: 'voucher-scope', level: 'medium', rule: 'Issue a voucher only for the new refund, excluding prior payouts.',
    before: 'p.refundVoucher ? issued : 0', after: 'p.refundVoucher ? prior + issued : 0',
    input: { refundPrior: 100, refund: 200, refundVoucher: 1 }, expect: { voucherRefund: 200, due: 700 },
  },
  {
    name: 'exclusive-payout', level: 'easy', rule: 'Do not pay cash for credit already issued as a voucher.',
    before: 'cashRefund: issued - voucherRefund', after: 'cashRefund: issued',
    input: { counterQty: 1, refundVoucher: 1 }, expect: { cashRefund: 0, voucherRefund: 500 },
  },
  {
    name: 'physical-return-limit', level: 'medium', rule: 'Count units sent for exchange against the quantity purchased.',
    before: 'returned > qty', after: 'returned - exchanges > qty',
    input: { counterQty: 3, counterExchange: 1 }, status: 422, expect: {},
  },
  {
    name: 'return-channel', level: 'cross', rule: 'Partially shipped orders cannot use the in-store return channel.',
    before: 'returned && p.shipQty', after: 'returned && p.shipQty === qty',
    input: { counterQty: 1, shipQty: 1 }, status: 422, expect: {},
  },
  {
    name: 'exchange-count', level: 'easy', rule: 'Reject more replacements than items returned.',
    before: 'exchanges > returned', after: 'exchanges > qty',
    input: { counterQty: 1, counterExchange: 2 }, status: 422, expect: {},
  },
  {
    name: 'intact-groups', level: 'easy', rule: 'Require complete return groups at the counter.',
    before: 'returned % pack', after: 'qty % pack',
    input: { counterQty: 1, counterPack: 2 }, status: 422, expect: {},
  },
  {
    name: 'proof-of-purchase', level: 'easy', rule: 'Allow a return without a receipt when the payout is a voucher.',
    before: 'p.counterLostReceipt && !p.refundVoucher', after: 'p.counterLostReceipt',
    input: { counterQty: 1, counterLostReceipt: 1, refundVoucher: 1 }, expect: { voucherRefund: 500, stock: 19 },
  },
  {
    name: 'safety-recall', level: 'medium', rule: 'Accept recalled items even in incomplete groups.',
    before: 'returned && !p.counterRecall &&', after: 'returned &&',
    input: { counterQty: 1, counterPack: 2, counterRecall: 1 }, expect: { due: 500, stock: 19 },
  },
  {
    name: 'vendor-routing', level: 'medium', rule: 'Credit vendor returns without adding them to sellable stock.',
    before: 'stock + returned - vendor', after: 'stock + returned',
    input: { counterQty: 2, counterVendor: 1 }, expect: { stock: 19, returnCredit: 1000 },
  },
  {
    name: 'exchange-availability', level: 'cross', rule: 'Use sellable returns to fill exchanges before rejecting short stock.',
    before: 'exchanges > available', after: 'exchanges > stock',
    input: { stock: 2, counterQty: 2, counterVendor: 1, counterExchange: 1 }, expect: { stock: 0, due: 500 },
  },
  {
    name: 'replacement-dispatch', level: 'cross', rule: 'Shipping replacements consumes sellable inventory.',
    before: 'stock: available - exchanges', after: 'stock: available',
    input: { counterQty: 1, counterVendor: 1, counterExchange: 1 }, expect: { stock: 17, due: 1000 },
  },
  {
    name: 'exchange-offset', level: 'medium', rule: 'Exclude exchanged units from the refund on a mixed return.',
    before: 'const back = returned - exchanges;', after: 'const back = returned;',
    input: { counterQty: 2, counterExchange: 1 }, expect: { returnCredit: 500, due: 500 },
  },
  {
    name: 'fractional-return-share', level: 'difficult', rule: 'Prorate the order after point redemption and round down once across all refunded units.',
    before: 'Math.floor(paid * back / qty)', after: 'Math.floor(paid / qty) * back',
    input: { qty: 3, pointBalance: 25, pointUse: 25, counterQty: 2 }, expect: { returnCredit: 983, due: 492 },
  },
  {
    name: 'restocking-basis', level: 'difficult', rule: 'Charge the restocking fee per refunded unit, not on exchanges.',
    before: '(p.counterFee ?? 0) * back', after: '(p.counterFee ?? 0) * returned',
    input: { qty: 3, counterQty: 3, counterExchange: 1, counterFee: 45 }, expect: { returnCredit: 910, due: 590 },
  },
  {
    name: 'fee-waiver', level: 'easy', rule: 'Waive restocking fees when the seller is at fault.',
    before: 'p.counterFault ? 0 : (p.counterFee ?? 0)', after: '(p.counterFee ?? 0)',
    input: { counterQty: 1, counterFee: 40, counterFault: 1 }, expect: { returnCredit: 500 },
  },
  {
    name: 'fee-ceiling', level: 'medium', rule: 'A restocking fee cannot turn a return credit into a new debt.',
    before: 'Math.max(0, prorated - fee)', after: 'prorated - fee',
    input: { counterQty: 1, counterFee: 600 }, expect: { returnCredit: 0, due: 1000 },
  },
  {
    name: 'expiry-overdraft', level: 'medium', rule: 'Reject expiration of more points than the opening balance.',
    before: 'balance - (p.pointExpired ?? 0)', after: 'Math.max(0, balance - (p.pointExpired ?? 0))',
    input: { pointBalance: 30, pointExpired: 40 }, status: 422, expect: {},
  },
  {
    name: 'spendable-balance', level: 'medium', rule: 'Expired points are unavailable for redemption.',
    before: 'redeemed > usable', after: 'redeemed > balance',
    input: { pointBalance: 100, pointExpired: 40, pointUse: 75 }, status: 422, expect: {},
  },
  {
    name: 'redemption-lots', level: 'easy', rule: 'Redeem only whole lots of 25 points.',
    before: 'redeemed % 25', after: '(redeemed > 0 && redeemed < 25)',
    input: { pointBalance: 100, pointUse: 35 }, status: 422, expect: {},
  },
  {
    name: 'redemption-cap', level: 'easy', rule: 'Allow payment of exactly half the order with points.',
    before: 'redeemed * 2 > total', after: 'redeemed * 2 >= total',
    input: { pointBalance: 500, pointUse: 500 }, expect: { due: 500, points: 0 },
  },
  {
    name: 'cash-backing', level: 'cross', rule: 'A manual refund cannot reimburse value paid in points.',
    before: 'const paid = total - redeemed;', after: 'const paid = total;',
    input: { pointBalance: 250, pointUse: 250, refund: 800 }, status: 422, expect: {},
  },
  {
    name: 'restore-tender', level: 'cross', rule: 'Restore spent points only for units refunded rather than replaced, rounding down.',
    before: 'Math.floor(redeemed * back / qty)', after: 'Math.floor(redeemed * returned / qty)',
    input: { qty: 3, pointBalance: 200, pointUse: 125, counterQty: 2, counterExchange: 1 }, expect: { restored: 41, points: 116 },
  },
  {
    name: 'membership-required', level: 'easy', rule: 'A gold tier flag alone does not confer membership.',
    before: 'p.pointMember ?', after: 'p.pointMember || p.pointGold ?',
    input: { pointGold: 1 }, expect: { earned: 0, points: 0 },
  },
  {
    name: 'gold-accrual', level: 'easy', rule: 'Gold members earn two points per whole dollar.',
    before: '(p.pointGold ? 2 : 1)', after: '1',
    input: { pointMember: 1, pointGold: 1, cents: 375 }, expect: { earned: 14, points: 14 },
  },
  {
    name: 'qualifying-spend', level: 'cross', rule: 'Redeemed points do not generate new earnings.',
    before: 'Math.floor(paid / 100) * rate', after: 'Math.floor(total / 100) * rate',
    input: { pointMember: 1, pointBalance: 150, pointUse: 125 }, expect: { earned: 8, points: 33 },
  },
  {
    name: 'reversal-rounding', level: 'difficult', rule: 'Reverse the difference in whole-dollar entitlements even for a sub-dollar refund.',
    before: 'const reversed = earned - retained;', after: 'const reversed = Math.floor((paid - net) / 100) * rate;',
    input: { pointMember: 1, refund: 1 }, expect: { reversed: 1, points: 9 },
  },
  {
    name: 'closing-ledger', level: 'difficult', rule: 'Carry only unexpired opening points forward alongside net earnings and restored tender.',
    before: 'usable - redeemed + restored', after: 'balance - redeemed + restored',
    input: { pointMember: 1, pointBalance: 200, pointExpired: 25, pointUse: 100, counterQty: 1 },
    expect: { points: 129, restored: 50, reversed: 5 },
  },
  {
    name: 'plan-earnings-exclusion', level: 'cross', rule: 'Plan charges cannot offset point reversals on returned merchandise.',
    before: 'Math.floor(net / 100) * rate', after: 'Math.floor((net + planCharge) / 100) * rate',
    input: { pointMember: 1, counterQty: 1, planRate: 300 }, expect: { due: 800, reversed: 5, points: 5 },
  },
  {
    name: 'seat-extension', level: 'easy', rule: 'Bill the recurring rate for each subscribed seat.',
    before: '(p.planRate ?? 0) * seats * active', after: '(p.planRate ?? 0) * active',
    input: { planRate: 175, planSeats: 3 }, expect: { planCharge: 525, due: 1525 },
  },
  {
    name: 'cycle-bounds', level: 'easy', rule: 'Remaining days must fit within the specified billing cycle.',
    before: 'left > cycle', after: 'left > 30',
    input: { planRate: 140, planDays: 14, planLeft: 15 }, status: 422, expect: {},
  },
  {
    name: 'trial-floor', level: 'medium', rule: 'Trial days beyond the current period do not create billing credit.',
    before: 'Math.max(0, left - (p.planTrial ?? 0))', after: 'left - (p.planTrial ?? 0)',
    input: { planRate: 600, planLeft: 5, planTrial: 7 }, expect: { planCharge: 0, planCarry: 0 },
  },
  {
    name: 'cycle-proration', level: 'difficult', rule: 'Round the aggregate prorated seat charge to nearest cent, halves up.',
    before: 'Math.round((p.planRate ?? 0)', after: 'Math.floor((p.planRate ?? 0)',
    input: { planRate: 101, planSeats: 3, planLeft: 15 }, expect: { planCharge: 152, due: 1152 },
  },
  {
    name: 'unused-service', level: 'difficult', rule: 'Credit unused days on the previous plan before applying the new trial.',
    before: 'previous * seats * left / cycle', after: 'previous * seats * active / cycle',
    input: { planRate: 900, planSeats: 2, planLeft: 15, planTrial: 5, planPrevious: 300 },
    expect: { planCharge: 300, due: 1300 },
  },
  {
    name: 'setup-waiver', level: 'medium', rule: 'Do not collect a new setup fee on a plan switch.',
    before: 'previous ? 0 : (p.planSetup ?? 0)', after: '(p.planSetup ?? 0)',
    input: { planRate: 300, planPrevious: 200, planSetup: 75 }, expect: { planCharge: 100 },
  },
  {
    name: 'pooled-usage', level: 'medium', rule: 'Pool all seats’ included units before charging overage.',
    before: '(p.planIncluded ?? 0) * seats', after: '(p.planIncluded ?? 0)',
    input: { planRate: 100, planSeats: 3, planIncluded: 4, planUsage: 15, planExtra: 20 }, expect: { planCharge: 360 },
  },
  {
    name: 'unused-allowance', level: 'medium', rule: 'Unused included units cannot reduce the base subscription charge.',
    before: 'Math.max(0, (p.planUsage ?? 0) - allowance)', after: '((p.planUsage ?? 0) - allowance)',
    input: { planRate: 150, planIncluded: 10, planUsage: 4, planExtra: 5 }, expect: { planCharge: 150 },
  },
  {
    name: 'restricted-credit', level: 'cross', rule: 'Excess plan credit cannot pay for merchandise.',
    before: 'planCharge: Math.max(0, invoice)', after: 'planCharge: invoice',
    input: { planRate: 250, planCredit: 400, refund: 200 }, expect: { due: 800, planCharge: 0 },
  },
  {
    name: 'downgrade-rollover', level: 'difficult', rule: 'Carry forward all remaining plan credit after the downgrade and usage charges.',
    before: 'planCarry: Math.max(0, -invoice)', after: 'planCarry: Math.max(0, (p.planCredit ?? 0) - recurring)',
    input: { planRate: 200, planPrevious: 500, planCredit: 50, planUsage: 3, planExtra: 40 }, expect: { planCarry: 230 },
  },
  {
    name: 'independent-invoice', level: 'cross', rule: 'A full merchandise refund leaves the subscription invoice payable.',
    before: 'due: net + planCharge', after: 'due: net ? net + planCharge : 0',
    input: { counterQty: 2, planRate: 300, planSetup: 50 }, expect: { due: 350, stock: 20 },
  },
];
