import type { Challenge } from './commerce-contract.js';

export const chargesContract = 'Pricing (cents; optional features off unless supplied; invalid pricing returns 422). ' +
  'dealThree gives one free unit (floor average price) per complete trio, up to dealLimit units. ' +
  'From gross subtotal 1000, coupon saves 10% after bundles, rounded half up, capped at dealCap. ' +
  'dealVoucher expires after dealUntil inclusive (priceDay defaults to 0). Apply it up to the remaining balance ' +
  'if that balance reaches dealMin; with dealSolo compare against the coupon instead of stacking, coupon wins ties. ' +
  'net is goods after bundle, couponSaving and voucherSaving. shipMode 0 pickup is free; 1 ground costs 300; 2 express adds 500. ' +
  'shipZone 0 domestic, 1 remote (+250, no express), 2 export (+600); reject other modes/zones. ' +
  'At net >= shipFreeAt waive only the 300. Each extra parcel costs 200 (shipPack units per parcel, otherwise one parcel). ' +
  'shipGrams per unit: pool 1 kg free per parcel then 80 per started kg. shipInsure adds 1% of net rounded up. ' +
  'Export deliveries above dutyFree net incur dutyBps on net plus shipping, rounded up. ' +
  'Rates in basis points; round each sales tax half up. taxExempt waives state and local. Goods tax base is net ' +
  'plus redeemed voucher if taxSponsor, less taxAllowance (floor zero). taxBps state tax is included in goods ' +
  'if taxInside, otherwise added. Duty and (if taxShip) freight always use added rates. taxLocal applies to goods ' +
  'excluding embedded state tax plus taxable extras; taxCompound includes state tax too. taxLocalCap caps local only. ' +
  'tax includes embedded tax. total counts it once; reserve cashCard up to the invoice and round only the balance ' +
  'to the nearest cashStep (ties up).';

// Only the guest module below is application source. The controller retains the examples and edits.
export const charges = `type Input = Record<string, number>;

function discounts(p: Input, subtotal: number, qty: number) {
  const groups = p.dealThree ? Math.floor(qty / 3) : 0;
  const free = Math.min(groups, p.dealLimit ?? groups);
  const bundle = free * Math.floor(subtotal / qty);
  const couponBase = subtotal - bundle;
  const qualifies = subtotal >= 1000;
  const raw = p.coupon && qualifies ? Math.round(couponBase / 10) : 0;
  const code = Math.min(raw, p.dealCap ?? raw);

  const face = p.dealVoucher ?? 0;
  if (face && p.dealUntil != null && (p.priceDay ?? 0) > p.dealUntil) throw new Error('pricing');
  const stack = !p.dealSolo;
  const room = subtotal - bundle - (stack ? code : 0);
  const eligible = room >= (p.dealMin ?? 0);
  const claim = eligible ? Math.min(face, room) : 0;
  const voucher = stack || claim > code ? claim : 0;
  const couponSaving = !stack && voucher ? 0 : code;
  const net = subtotal - bundle - couponSaving - voucher;
  return { net, bundle, couponSaving, voucherSaving: voucher };
}

function freight(p: Input, net: number, qty: number) {
  const mode = p.shipMode ?? 0;
  const zone = p.shipZone ?? 0;
  if (mode > 2 || zone > 2) throw new Error('pricing');
  if (mode === 0) return 0;
  if (mode === 2 && zone === 1) throw new Error('pricing');

  const packs = p.shipPack ? Math.ceil(qty / p.shipPack) : 1;
  const extra = (packs - 1) * 200;
  const grams = qty * (p.shipGrams ?? 0);
  const excess = Math.max(0, grams - 1000 * packs);
  const heavy = Math.ceil(excess / 1000) * 80;
  const waiver = p.shipFreeAt != null && net >= p.shipFreeAt;
  const base = waiver ? 0 : 300;
  const express = mode === 2 ? 500 : 0;
  const area = zone === 1 ? 250 : zone === 2 ? 600 : 0;
  const insured = p.shipInsure ? Math.ceil(net / 100) : 0;
  return base + express + area + extra + heavy + insured;
}

function customs(p: Input, net: number, shipping: number) {
  if (!p.shipMode || p.shipZone !== 2) return 0;
  if (net <= (p.dutyFree ?? 0)) return 0;
  const landed = net + shipping;
  return Math.ceil(landed * (p.dutyBps ?? 0) / 10000);
}

function salesTax(p: Input, net: number, voucher: number, shipping: number, duty: number) {
  if (p.taxExempt) return { tax: 0, included: 0 };
  const reimbursed = p.taxSponsor ? voucher : 0;
  const goods = Math.max(0, net + reimbursed - (p.taxAllowance ?? 0));
  const extras = duty + (p.taxShip ? shipping : 0);
  const rate = p.taxBps ?? 0;
  const included = p.taxInside ? Math.round(goods * rate / (10000 + rate)) : 0;
  const base = (p.taxInside ? 0 : goods) + extras;
  const state = Math.round(base * rate / 10000);
  const localBase = goods - included + extras;
  const compound = p.taxCompound ? included + state : 0;
  const city = Math.round((localBase + compound) * (p.taxLocal ?? 0) / 10000);
  const local = Math.min(city, p.taxLocalCap ?? city);
  return { tax: included + state + local, included };
}

export function price(p: Record<string, number>, subtotal: number, qty: number) {
  const offers = discounts(p, subtotal, qty);
  const { net, voucherSaving } = offers;
  const shipping = freight(p, net, qty);
  const duty = customs(p, net, shipping);
  const { tax, included } = salesTax(p, net, voucherSaving, shipping, duty);
  const invoice = net + shipping + duty + tax - included;
  const card = Math.min(invoice, p.cashCard ?? 0);
  const balance = invoice - card;
  const step = p.cashStep ?? 0;
  const cash = step ? Math.round(balance / step) * step : balance;
  return { ...offers, shipping, duty, tax, included, total: card + cash };
}
`;

export const chargeRules: Challenge[] = [
  {
    name: 'complete-trios', level: 'easy', rule: 'Only complete groups of three earn a free unit.',
    before: 'Math.floor(qty / 3)', after: 'Math.round(qty / 3)',
    input: { qty: 5, cents: 300, dealThree: 1 }, expect: { bundle: 300, net: 1200 },
  },
  {
    name: 'free-unit-limit', level: 'medium', rule: 'Limit the number of free units across the entire cart.',
    before: 'Math.min(groups, p.dealLimit ?? groups)', after: 'groups',
    input: { qty: 6, cents: 250, dealThree: 1, dealLimit: 1 }, expect: { bundle: 250, net: 1250 },
  },
  {
    name: 'bundle-before-coupon', level: 'medium', rule: 'Calculate percentage savings on paid units only.',
    before: 'const couponBase = subtotal - bundle;', after: 'const couponBase = subtotal;',
    input: { qty: 3, dealThree: 1, coupon: 1 }, expect: { couponSaving: 100, net: 900 },
  },
  {
    name: 'coupon-threshold', level: 'easy', rule: 'The coupon qualifies at exactly 1000 cents gross.',
    before: 'subtotal >= 1000', after: 'subtotal > 1000',
    input: { coupon: 1 }, expect: { net: 900 },
  },
  {
    name: 'coupon-half-cent', level: 'easy', rule: 'Round a half-cent of coupon savings up in favor of the buyer.',
    before: 'Math.round(couponBase / 10)', after: 'Math.floor(couponBase / 10)',
    input: { qty: 1, cents: 1005, coupon: 1 }, expect: { couponSaving: 101, net: 904 },
  },
  {
    name: 'coupon-ceiling', level: 'easy', rule: 'The percentage discount cannot exceed dealCap cents.',
    before: 'Math.min(raw, p.dealCap ?? raw)', after: 'raw',
    input: { qty: 4, cents: 750, coupon: 1, dealCap: 150 }, expect: { net: 2850 },
  },
  {
    name: 'voucher-expiry', level: 'easy', rule: 'Reject a voucher presented after its last valid day.',
    before: '(p.priceDay ?? 0) > p.dealUntil', after: '(p.priceDay ?? 0) < p.dealUntil',
    input: { priceDay: 31, dealUntil: 30, dealVoucher: 100 }, status: 422, expect: {},
  },
  {
    name: 'exclusive-minimum', level: 'difficult', rule: 'An exclusive voucher qualifies before deducting the competing coupon.',
    before: 'subtotal - bundle - (stack ? code : 0)', after: 'subtotal - bundle - code',
    input: { coupon: 1, dealSolo: 1, dealVoucher: 200, dealMin: 950 }, expect: { voucherSaving: 200, net: 800 },
  },
  {
    name: 'stacked-minimum', level: 'medium', rule: 'A stackable voucher must meet its minimum after coupon savings.',
    before: 'room >= (p.dealMin ?? 0)', after: 'subtotal >= (p.dealMin ?? 0)',
    input: { coupon: 1, dealMin: 950, dealVoucher: 120 }, expect: { voucherSaving: 0, net: 900 },
  },
  {
    name: 'partial-voucher', level: 'easy', rule: 'Redeem an oversized voucher up to the outstanding merchandise balance.',
    before: 'eligible ? Math.min(face, room) : 0', after: 'eligible && face <= room ? face : 0',
    input: { qty: 1, cents: 150, dealVoucher: 200 }, expect: { voucherSaving: 150, net: 0 },
  },
  {
    name: 'best-offer', level: 'medium', rule: 'Keep the larger coupon when the competing exclusive voucher is worth less.',
    before: 'stack || claim > code', after: 'stack || claim > 0',
    input: { coupon: 1, dealSolo: 1, dealVoucher: 50 }, expect: { voucherSaving: 0, couponSaving: 100, net: 900 },
  },
  {
    name: 'voucher-exclusivity', level: 'medium', rule: 'When an exclusive voucher wins, do not also apply the coupon.',
    before: 'const couponSaving = !stack && voucher ? 0 : code;', after: 'const couponSaving = code;',
    input: { coupon: 1, dealSolo: 1, dealVoucher: 400 }, expect: { couponSaving: 0, net: 600 },
  },

  {
    name: 'delivery-service', level: 'easy', rule: 'Reject unsupported delivery modes even for domestic orders.',
    before: 'mode > 2 || zone > 2', after: 'mode > 2 && zone > 2',
    input: { shipMode: 3 }, status: 422, expect: {},
  },
  {
    name: 'pickup-override', level: 'easy', rule: 'Pickup incurs no delivery fees regardless of destination.',
    before: 'if (mode === 0) return 0;', after: 'if (mode === 0 && !zone) return 0;',
    input: { shipMode: 0, shipZone: 1, shipInsure: 1 }, expect: { shipping: 0, total: 1000 },
  },
  {
    name: 'remote-express', level: 'medium', rule: 'A remote address cannot receive express service.',
    before: 'mode === 2 && zone === 1', after: 'mode === 2 && zone === 2',
    input: { shipMode: 2, shipZone: 1 }, status: 422, expect: {},
  },
  {
    name: 'partial-parcel', level: 'easy', rule: 'Units left after filling parcels require another parcel.',
    before: 'Math.ceil(qty / p.shipPack)', after: 'Math.floor(qty / p.shipPack)',
    input: { qty: 5, shipMode: 1, shipPack: 2 }, expect: { shipping: 700 },
  },
  {
    name: 'first-parcel', level: 'medium', rule: 'The base rate includes the first parcel even for split shipments.',
    before: '(packs - 1) * 200', after: 'packs > 1 ? packs * 200 : 0',
    input: { qty: 4, shipMode: 1, shipPack: 2 }, expect: { shipping: 500 },
  },
  {
    name: 'shipment-weight', level: 'easy', rule: 'Shipping weight counts every unit in the order.',
    before: 'qty * (p.shipGrams ?? 0)', after: 'p.shipGrams ?? 0',
    input: { shipMode: 1, shipGrams: 1000 }, expect: { shipping: 380 },
  },
  {
    name: 'pooled-weight', level: 'difficult', rule: 'Pool one kilogram of included weight per parcel before charging overage.',
    before: 'grams - 1000 * packs', after: 'grams - 1000',
    input: { qty: 4, shipMode: 1, shipPack: 2, shipGrams: 500 }, expect: { shipping: 500 },
  },
  {
    name: 'started-kilogram', level: 'easy', rule: 'A fraction of an excess kilogram incurs a whole overage unit.',
    before: 'Math.ceil(excess / 1000)', after: 'Math.floor(excess / 1000)',
    input: { qty: 1, shipMode: 1, shipGrams: 1001 }, expect: { shipping: 380 },
  },
  {
    name: 'delivery-minimum', level: 'cross', rule: 'Use spend after voucher redemption to qualify for a waiver of taxable delivery.',
    before: 'net >= p.shipFreeAt', after: 'net + (p.dealVoucher ?? 0) >= p.shipFreeAt',
    input: { shipMode: 1, shipFreeAt: 1000, dealVoucher: 150, taxShip: 1, taxBps: 1000 },
    expect: { net: 850, shipping: 300, tax: 115, total: 1265 },
  },
  {
    name: 'express-upgrade', level: 'medium', rule: 'A shipping waiver leaves the express upgrade payable.',
    before: 'mode === 2 ? 500 : 0', after: 'mode === 2 && !waiver ? 500 : 0',
    input: { shipMode: 2, shipFreeAt: 900 }, expect: { shipping: 500 },
  },
  {
    name: 'remote-surcharge', level: 'medium', rule: 'Charge the remote area fee only once for a multi-parcel delivery.',
    before: 'zone === 1 ? 250 :', after: 'zone === 1 ? 250 * packs :',
    input: { qty: 4, shipMode: 1, shipZone: 1, shipPack: 2 }, expect: { shipping: 750 },
  },
  {
    name: 'delivery-insurance', level: 'cross', rule: 'Round the 1% premium on discounted merchandise up to a whole cent.',
    before: 'Math.ceil(net / 100)', after: 'Math.round(net / 100)',
    input: { cents: 551, dealVoucher: 100, shipMode: 1, shipInsure: 1 }, expect: { net: 1002, shipping: 311 },
  },

  {
    name: 'domestic-duty', level: 'medium', rule: 'Remote domestic deliveries are not imports.',
    before: 'p.shipZone !== 2', after: '!p.shipZone',
    input: { shipMode: 1, shipZone: 1, dutyBps: 1000 }, expect: { duty: 0, total: 1550 },
  },
  {
    name: 'duty-relief', level: 'cross', rule: 'Compare discounted goods alone to the duty-free limit, without freight.',
    before: 'net <= (p.dutyFree ?? 0)', after: 'net + shipping <= (p.dutyFree ?? 0)',
    input: { coupon: 1, shipMode: 1, shipZone: 2, dutyFree: 900, dutyBps: 1000 },
    expect: { net: 900, shipping: 900, duty: 0, total: 1800 },
  },
  {
    name: 'landed-value', level: 'cross', rule: 'Include the entire shipping charge in dutiable landed value.',
    before: 'const landed = net + shipping;', after: 'const landed = net;',
    input: { shipMode: 1, shipZone: 2, dutyBps: 1000 }, expect: { shipping: 900, duty: 190, total: 2090 },
  },
  {
    name: 'customs-rounding', level: 'medium', rule: 'Round import duty up even if the fraction is below half a cent.',
    before: 'Math.ceil(landed *', after: 'Math.round(landed *',
    input: { shipMode: 1, shipZone: 2, dutyBps: 501 }, expect: { duty: 96 },
  },

  {
    name: 'tax-exemption', level: 'cross', rule: 'An exempt buyer pays no sales tax even when freight is normally taxable.',
    before: 'if (p.taxExempt)', after: 'if (p.taxExempt && !p.taxShip)',
    input: { taxExempt: 1, taxBps: 1000, taxLocal: 500, shipMode: 1, taxShip: 1 }, expect: { tax: 0, total: 1300 },
  },
  {
    name: 'sponsored-redemption', level: 'cross', rule: 'Add back only the redeemed portion of a sponsored voucher for tax.',
    before: 'p.taxSponsor ? voucher : 0', after: 'p.taxSponsor ? (p.dealVoucher ?? 0) : 0',
    input: { dealVoucher: 2000, taxSponsor: 1, taxBps: 1000 }, expect: { net: 0, voucherSaving: 1000, tax: 100, total: 100 },
  },
  {
    name: 'goods-allowance', level: 'cross', rule: 'Unused merchandise allowance cannot shelter taxable freight.',
    before: 'Math.max(0, net + reimbursed - (p.taxAllowance ?? 0))', after: 'net + reimbursed - (p.taxAllowance ?? 0)',
    input: { taxAllowance: 1100, shipMode: 1, taxShip: 1, taxBps: 1000 }, expect: { tax: 30, total: 1330 },
  },
  {
    name: 'duty-tax', level: 'cross', rule: 'Duty is subject to sales tax even when freight is not.',
    before: 'const extras = duty +', after: 'const extras = (p.taxShip ? duty : 0) +',
    input: { shipMode: 1, shipZone: 2, dutyBps: 1000, taxBps: 1000 }, expect: { duty: 190, tax: 119, total: 2209 },
  },
  {
    name: 'freight-election', level: 'cross', rule: 'Do not tax domestic shipping unless taxShip is selected.',
    before: '(p.taxShip ? shipping : 0)', after: 'shipping',
    input: { shipMode: 1, taxBps: 750 }, expect: { shipping: 300, tax: 75, total: 1375 },
  },
  {
    name: 'embedded-rate', level: 'difficult', rule: 'Extract included state tax from the tax-inclusive merchandise price.',
    before: 'goods * rate / (10000 + rate)', after: 'goods * rate / 10000',
    input: { cents: 550, taxInside: 1, taxBps: 1000 }, expect: { included: 100, tax: 100 },
  },
  {
    name: 'mixed-tax-bases', level: 'cross', rule: 'Taxable freight is quoted before tax even when goods include state tax.',
    before: '(p.taxInside ? 0 : goods) + extras', after: 'p.taxInside ? 0 : goods + extras',
    input: { cents: 550, shipMode: 1, taxShip: 1, taxInside: 1, taxBps: 1000 },
    expect: { included: 100, tax: 130, total: 1430 },
  },
  {
    name: 'state-rounding', level: 'easy', rule: 'Round state tax to the nearest cent, with ties upward.',
    before: 'Math.round(base * rate / 10000)', after: 'Math.trunc(base * rate / 10000)',
    input: { qty: 1, cents: 1050, taxBps: 500 }, expect: { tax: 53, total: 1103 },
  },
  {
    name: 'local-net-base', level: 'difficult', rule: 'Exclude embedded state tax from the ordinary local tax base.',
    before: 'goods - included + extras', after: 'goods + extras',
    input: { cents: 550, taxInside: 1, taxBps: 1000, taxLocal: 500 }, expect: { tax: 150, total: 1150 },
  },
  {
    name: 'compound-local', level: 'difficult', rule: 'Compound local tax also applies to separately charged state tax.',
    before: 'p.taxCompound ? included + state : 0', after: 'p.taxCompound ? included : 0',
    input: { taxBps: 1000, taxLocal: 500, taxCompound: 1 }, expect: { tax: 155, total: 1155 },
  },
  {
    name: 'local-ceiling', level: 'medium', rule: 'The local tax ceiling is independent of state collections.',
    before: 'Math.min(city, p.taxLocalCap ?? city)', after: 'Math.min(city, Math.max(0, (p.taxLocalCap ?? Infinity) - state))',
    input: { taxBps: 1000, taxLocal: 1000, taxLocalCap: 70 }, expect: { tax: 170, total: 1170 },
  },
  {
    name: 'inclusive-invoice', level: 'cross', rule: 'Charge discounted goods with included tax once, then add freight and its tax.',
    before: 'net + shipping + duty + tax - included', after: 'net + shipping + duty + tax',
    input: { cents: 1100, coupon: 1, shipMode: 1, taxShip: 1, taxInside: 1, taxBps: 1000 },
    expect: { net: 1980, included: 180, shipping: 300, tax: 210, total: 2310 },
  },
  {
    name: 'split-tender', level: 'cross', rule: 'The exact card portion can cover delivery before cash rounding.',
    before: 'Math.min(invoice, p.cashCard ?? 0)', after: 'Math.min(net, p.cashCard ?? 0)',
    input: { shipMode: 1, cashCard: 1203, cashStep: 5 }, expect: { total: 1298 },
  },
  {
    name: 'cash-tie', level: 'easy', rule: 'Round a cash balance exactly between increments to the higher increment.',
    before: 'Math.round(balance / step)', after: 'Math.floor(balance / step)',
    input: { qty: 1, cents: 1005, cashStep: 10 }, expect: { total: 1010 },
  },
  {
    name: 'tender-total', level: 'medium', rule: 'The order total includes both payment portions, not just the cash balance.',
    before: 'total: card + cash', after: 'total: cash',
    input: { cashCard: 400, taxBps: 1000 }, expect: { tax: 100, total: 1100 },
  },
];
