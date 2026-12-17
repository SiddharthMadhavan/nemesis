import type { Challenge } from './commerce-contract.js';

// Only the contract and inventory module are public checkout inputs.
export const fulfilmentContract = `Cart: ifRevision must match cartRevision (default 0) when supplied. Start with setQty if supplied, else qty; add addQty then subtract removeQty without overdrawing loose units. Loose units cost cents each and must be a multiple of looseStep (default 1). Each of packs adds packSize units (positive, default 1) for packCents (default packSize times cents). Return total qty and subtotal. Require a nonempty cart of at least minUnits; priorUnits plus qty cannot exceed maxUnits if set.
Inventory: stock includes damaged units and held units. Count inbound only if received=1. Of held, expired have lapsed and myHold belong to this cart; these are disjoint. Live holds must fit undamaged stock. Protect other live holds and a buffer of sound units, but honour myHold even inside that buffer. Allocate as much as possible, including the last unit. A shortage requires allowBackorder=1 and cannot exceed backLimit if set.
Order: cancel=1 before shipment releases the allocation and cancels backorders, retaining qty and subtotal for the record. Otherwise shipQty cannot exceed allocation. The shipment date shipDay must be on or after releaseDay (both default 0); shipTogether=1 forbids partial dispatch. Of shipped units, deliverQty are accepted and refusedQty are sent straight back by the carrier; of those refused, brokenQty cannot be restocked. Report stock after allocation and restocking, freeStock available for new orders, reserved unshipped allocation, backordered shortfall, parcels shipped (round up by parcelSize, default one parcel per shipment), inTransit units not yet accepted or refused, and closed=1 on cancellation or when all units are accepted or refused. Rule violations return 409.`;

export const fulfilment = `type Input = Record<string, number>;

function editCart(p: Input) {
  if (p.ifRevision !== undefined && p.ifRevision !== (p.cartRevision ?? 0)) throw new Error('cart');
  const base = p.setQty ?? p.qty;
  const updated = base + (p.addQty ?? 0);
  const removed = p.removeQty ?? 0;
  const packs = p.packs ?? 0;
  const size = p.packSize ?? 1;
  if (removed > updated || (packs > 0 && size < 1)) throw new Error('cart');

  const loose = updated - removed;
  const qty = loose + packs * size;
  const step = p.looseStep ?? 1;
  if (step < 1 || loose % step !== 0 || qty === 0) throw new Error('cart');
  if (qty < (p.minUnits ?? 0)) throw new Error('cart');
  if (p.maxUnits !== undefined && qty + (p.priorUnits ?? 0) > p.maxUnits) throw new Error('cart');

  const packCents = p.packCents ?? size * p.cents;
  const subtotal = loose * p.cents + packs * packCents;
  return { qty, subtotal };
}

function allocate(p: Input, qty: number) {
  const onHand = p.stock + (p.received === 1 ? p.inbound ?? 0 : 0);
  const damaged = p.damaged ?? 0;
  const sound = onHand - damaged;
  const held = p.held ?? 0;
  const expired = p.expired ?? 0;
  const mine = p.myHold ?? 0;
  if (mine + expired > held) throw new Error('stock');
  const live = held - expired;
  if (live > sound) throw new Error('stock');

  const other = live - mine;
  const buffer = p.buffer ?? 0;
  const capacity = Math.max(mine, sound - other - buffer);
  if (qty > capacity && p.allowBackorder !== 1) throw new Error('stock');
  const allocated = Math.min(qty, capacity);
  const waiting = qty - allocated;
  if (waiting > (p.backLimit ?? qty)) throw new Error('stock');
  return { onHand, damaged, other, buffer, allocated, waiting };
}

export function fulfil(p: Input) {
  const { qty, subtotal } = editCart(p);
  const { onHand, damaged, other, buffer, allocated, waiting } = allocate(p, qty);
  const cancelled = Number(p.cancel === 1);
  const shipped = p.shipQty ?? 0;
  const delivered = p.deliverQty ?? 0;
  const refused = p.refusedQty ?? 0;
  const broken = p.brokenQty ?? 0;
  if (cancelled && shipped > 0) throw new Error('order');
  if (shipped > allocated || delivered > shipped) throw new Error('order');
  if (shipped && p.shipTogether === 1 && shipped !== qty) throw new Error('order');
  if (shipped && p.releaseDay !== undefined && (p.shipDay ?? 0) < p.releaseDay) throw new Error('order');
  if (refused && delivered + refused > shipped) throw new Error('order');
  if (broken > refused) throw new Error('order');

  const committed = cancelled ? 0 : allocated;
  const reserved = committed - shipped;
  const backordered = cancelled ? 0 : waiting;
  const restocked = refused - broken;
  const stock = onHand - reserved - shipped + restocked;
  const freeStock = Math.max(0, stock - damaged - other - buffer);
  const parcels = Math.ceil(shipped / Math.max(1, p.parcelSize ?? shipped));
  const inTransit = shipped - delivered - refused;
  const closed = Number(cancelled || delivered + refused === qty);
  return { stock, qty, subtotal, cancelled, freeStock, reserved, backordered, parcels, inTransit, closed };
}
`;

export const fulfilmentRules: Challenge[] = [
  {
    name: 'stale-cart', level: 'easy', rule: 'Reject an edit based on an earlier cart revision.',
    before: 'p.ifRevision !== (p.cartRevision ?? 0)', after: 'p.ifRevision > (p.cartRevision ?? 0)',
    input: { ifRevision: 2, cartRevision: 3, addQty: 1 }, status: 409, expect: {},
  },
  {
    name: 'clear-loose-line', level: 'medium', rule: 'Clearing the loose line before adding units discards its previous quantity.',
    before: 'p.setQty ?? p.qty', after: 'p.setQty || p.qty',
    input: { setQty: 0, addQty: 4 }, expect: { qty: 4, subtotal: 2000 },
  },
  {
    name: 'append-units', level: 'easy', rule: 'Add units to the replacement quantity rather than replacing it again.',
    before: 'base + (p.addQty ?? 0)', after: 'p.addQty ?? base',
    input: { setQty: 5, addQty: 3 }, expect: { qty: 8, stock: 12 },
  },
  {
    name: 'sealed-packs', level: 'difficult', rule: 'Removing loose units cannot draw from sealed packs.',
    before: 'removed > updated', after: 'removed > updated + packs * size',
    input: { removeQty: 3, packs: 2, packSize: 3 }, status: 409, expect: {},
  },
  {
    name: 'net-cart-edit', level: 'medium', rule: 'Remove units from the line after additions, retaining the balance.',
    before: 'updated - removed', after: 'removed ? base - removed : updated',
    input: { addQty: 4, removeQty: 1 }, expect: { qty: 5, stock: 15 },
  },
  {
    name: 'pack-allocation', level: 'cross', rule: 'Reserve stock for every unit of every pack in addition to loose units.',
    before: 'loose + packs * size', after: 'loose + packs',
    input: { packs: 2, packSize: 4 }, expect: { qty: 10, stock: 10, reserved: 10 },
  },
  {
    name: 'pack-only-cart', level: 'easy', rule: 'Removing all loose units does not empty a cart that still contains packs.',
    before: 'qty === 0', after: 'loose === 0',
    input: { removeQty: 2, packs: 1, packSize: 3 }, expect: { qty: 3, stock: 17 },
  },
  {
    name: 'loose-increment', level: 'medium', rule: 'Apply the loose sales increment independently of packs.',
    before: 'loose % step', after: 'qty % step',
    input: { looseStep: 2, packs: 1, packSize: 3 }, expect: { qty: 5 },
  },
  {
    name: 'combined-minimum', level: 'medium', rule: 'Both loose and packed units count toward the order minimum.',
    before: 'qty < (p.minUnits ?? 0)', after: 'loose < (p.minUnits ?? 0)',
    input: { minUnits: 5, packs: 1, packSize: 4 }, expect: { qty: 6 },
  },
  {
    name: 'purchase-quota', level: 'medium', rule: 'Previous purchases count against the customer unit limit.',
    before: 'qty + (p.priorUnits ?? 0) > p.maxUnits', after: 'qty > p.maxUnits',
    input: { maxUnits: 6, priorUnits: 5 }, status: 409, expect: {},
  },
  {
    name: 'pack-rate', level: 'easy', rule: 'Charge the quoted pack price once per pack, not once per packed unit.',
    before: 'packs * packCents', after: 'packs * size * packCents',
    input: { packs: 2, packSize: 3, packCents: 1200 }, expect: { subtotal: 3400 },
  },
  {
    name: 'unquoted-pack', level: 'medium', rule: 'Without a pack quote, charge the ordinary unit price for each packed item.',
    before: 'p.packCents ?? size * p.cents', after: 'p.packCents ?? p.cents',
    input: { cents: 250, packs: 2, packSize: 4 }, expect: { subtotal: 2500 },
  },
  {
    name: 'edited-subtotal', level: 'cross', rule: 'Price the loose units left at checkout, not the pre-edit quantity.',
    before: 'loose * p.cents', after: 'base * p.cents',
    input: { qty: 5, removeQty: 3, cents: 125 }, expect: { qty: 2, subtotal: 250 },
  },
  {
    name: 'pack-integrity', level: 'easy', rule: 'A pack offered for sale must contain at least one unit.',
    before: 'size < 1', after: 'size < 0',
    input: { packs: 2, packSize: 0, packCents: 150 }, status: 409, expect: {},
  },
  {
    name: 'inbound-receipt', level: 'easy', rule: 'Goods still in transit cannot satisfy a reservation.',
    before: '(p.received === 1 ? p.inbound ?? 0 : 0)', after: '(p.inbound ?? 0)',
    input: { stock: 1, inbound: 4, received: 0 }, status: 409, expect: {},
  },
  {
    name: 'quarantine', level: 'easy', rule: 'Keep damaged units out of sellable inventory.',
    before: 'const sound = onHand - damaged;', after: 'const sound = onHand;',
    input: { stock: 4, damaged: 3 }, status: 409, expect: {},
  },
  {
    name: 'hold-solvency', level: 'difficult', rule: 'Reject live commitments exceeding sound stock even when this cart has its own hold.',
    before: 'live > sound', after: 'live > onHand',
    input: { stock: 5, damaged: 2, held: 4, myHold: 2 }, status: 409, expect: {},
  },
  {
    name: 'disjoint-holds', level: 'difficult', rule: 'An expired hold cannot simultaneously belong to the active cart.',
    before: 'mine + expired > held', after: 'Math.max(mine, expired) > held',
    input: { held: 3, myHold: 2, expired: 2 }, status: 409, expect: {},
  },
  {
    name: 'hold-expiry', level: 'medium', rule: 'Expired commitments release capacity for a new reservation.',
    before: 'const live = held - expired;', after: 'const live = held;',
    input: { stock: 6, qty: 4, held: 5, expired: 3 }, expect: { stock: 2, freeStock: 0 },
  },
  {
    name: 'reuse-reservation', level: 'difficult', rule: 'The cart can combine its existing reservation with unclaimed stock.',
    before: 'const other = live - mine;', after: 'const other = live;',
    input: { stock: 6, qty: 4, held: 4, myHold: 2 }, expect: { stock: 2, reserved: 4 },
  },
  {
    name: 'safety-stock', level: 'medium', rule: 'Do not allocate the stock buffer to new demand.',
    before: 'sound - other - buffer', after: 'sound - other',
    input: { stock: 4, buffer: 3 }, status: 409, expect: {},
  },
  {
    name: 'honour-commitment', level: 'difficult', rule: 'A raised stock buffer cannot revoke an existing reservation.',
    before: 'Math.max(mine,', after: 'Math.max(0,',
    input: { stock: 5, held: 3, myHold: 3, buffer: 4, qty: 3 }, expect: { stock: 2, freeStock: 0 },
  },
  {
    name: 'backorder-consent', level: 'easy', rule: 'Reject insufficient stock without explicit consent to backorder.',
    before: 'p.allowBackorder !== 1', after: 'p.allowBackorder === 0',
    input: { stock: 1 }, status: 409, expect: {},
  },
  {
    name: 'last-unit', level: 'easy', rule: 'An order may take the last available unit.',
    before: 'qty > capacity', after: 'qty >= capacity',
    input: { stock: 1, qty: 1 }, expect: { stock: 0, reserved: 1 },
  },
  {
    name: 'released-capacity', level: 'cross', rule: 'After cancellation only other live holds, damage and buffer restrict free stock.',
    before: 'stock - damaged - other - buffer', after: 'stock - damaged - (p.held ?? 0) - buffer',
    input: { stock: 10, held: 5, myHold: 3, expired: 1, damaged: 1, buffer: 1, cancel: 1 },
    expect: { stock: 10, freeStock: 7 },
  },
  {
    name: 'backorder-ceiling', level: 'cross', rule: 'Apply the backorder ceiling to missing units, not the size of the edited cart.',
    before: 'waiting > (p.backLimit ?? qty)', after: 'qty > (p.backLimit ?? qty)',
    input: { stock: 6, packs: 2, packSize: 3, allowBackorder: 1, backLimit: 2 },
    expect: { qty: 8, reserved: 6, backordered: 2 },
  },
  {
    name: 'physical-balance', level: 'difficult', rule: 'Backorders do not consume protected inventory before it becomes available.',
    before: 'onHand - reserved - shipped + restocked', after: 'onHand - reserved - shipped - waiting + restocked',
    input: { stock: 9, held: 4, qty: 7, allowBackorder: 1 }, expect: { stock: 4, reserved: 5 },
  },
  {
    name: 'split-allocation', level: 'medium', rule: 'Queue only units not covered by immediately available stock.',
    before: 'const waiting = qty - allocated;', after: 'const waiting = allocated < qty ? qty : 0;',
    input: { stock: 3, qty: 8, allowBackorder: 1 }, expect: { reserved: 3, backordered: 5 },
  },
  {
    name: 'cancel-release', level: 'easy', rule: 'Cancellation restores stock and leaves no allocation outstanding.',
    before: 'cancelled ? 0 : allocated', after: 'allocated',
    input: { cancel: 1, qty: 4 }, expect: { stock: 20, reserved: 0, cancelled: 1 },
  },
  {
    name: 'cancel-queue', level: 'cross', rule: 'Cancelling a partially allocated order also withdraws its queued demand.',
    before: 'cancelled ? 0 : waiting', after: 'waiting',
    input: { qty: 6, stock: 2, allowBackorder: 1, cancel: 1 }, expect: { backordered: 0, closed: 1 },
  },
  {
    name: 'dispatch-cutoff', level: 'medium', rule: 'Cancellation closes at first dispatch, before delivery.',
    before: 'cancelled && shipped > 0', after: 'cancelled && delivered > 0',
    input: { cancel: 1, shipQty: 1 }, status: 409, expect: {},
  },
  {
    name: 'dispatch-capacity', level: 'cross', rule: 'A shipment cannot contain units still on backorder.',
    before: 'shipped > allocated', after: 'shipped > qty',
    input: { stock: 4, held: 3, allowBackorder: 1, shipQty: 2 }, status: 409, expect: {},
  },
  {
    name: 'delivery-proof', level: 'easy', rule: 'Only dispatched units can be recorded as delivered.',
    before: 'delivered > shipped', after: 'delivered > allocated',
    input: { shipQty: 1, deliverQty: 2 }, status: 409, expect: {},
  },
  {
    name: 'delivery-disposition', level: 'medium', rule: 'The same dispatched unit cannot be both accepted and refused.',
    before: 'delivered + refused > shipped', after: 'refused > shipped',
    input: { shipQty: 2, deliverQty: 1, refusedQty: 2 }, status: 409, expect: {},
  },
  {
    name: 'release-date', level: 'easy', rule: 'Preorders may ship on the release day itself.',
    before: '(p.shipDay ?? 0) < p.releaseDay', after: '(p.shipDay ?? 0) <= p.releaseDay',
    input: { shipQty: 2, shipDay: 7, releaseDay: 7 }, expect: { inTransit: 2 },
  },
  {
    name: 'inspection-count', level: 'medium', rule: 'Breakage at inspection cannot exceed the quantity refused at the door.',
    before: 'broken > refused', after: 'broken > shipped',
    input: { shipQty: 2, refusedQty: 1, brokenQty: 2 }, status: 409, expect: {},
  },
  {
    name: 'resale-condition', level: 'cross', rule: 'Only intact refusals replenish stock available for the next order.',
    before: 'const restocked = refused - broken;', after: 'const restocked = refused;',
    input: { qty: 5, shipQty: 5, deliverQty: 1, refusedQty: 3, brokenQty: 1, buffer: 2 },
    expect: { stock: 17, freeStock: 15 },
  },
  {
    name: 'transit-balance', level: 'medium', rule: 'Refusals are no longer in transit to the buyer.',
    before: 'const inTransit = shipped - delivered - refused;', after: 'const inTransit = shipped - delivered;',
    input: { qty: 6, shipQty: 4, deliverQty: 2, refusedQty: 1 }, expect: { reserved: 2, inTransit: 1 },
  },
  {
    name: 'dispatch-handoff', level: 'difficult', rule: 'A partial shipment consumes its reservation without charging stock twice.',
    before: 'const reserved = committed - shipped;', after: 'const reserved = committed;',
    input: { stock: 9, qty: 5, shipQty: 2 }, expect: { reserved: 3, stock: 4 },
  },
  {
    name: 'open-remainder', level: 'cross', rule: 'Delivering all available goods does not close an order with a backordered remainder.',
    before: 'delivered + refused === qty', after: 'delivered + refused === allocated',
    input: { stock: 3, qty: 5, allowBackorder: 1, shipQty: 3, deliverQty: 3 },
    expect: { closed: 0, backordered: 2 },
  },
  {
    name: 'dispatch-manifest', level: 'medium', rule: 'Exclude reserved but unshipped units from the dispatch manifest.',
    before: 'Math.ceil(shipped /', after: 'Math.ceil((shipped ? qty : 0) /',
    input: { qty: 7, shipQty: 5, parcelSize: 2 }, expect: { parcels: 3 },
  },
  {
    name: 'single-dispatch', level: 'cross', rule: 'Ship-together orders must wait for the missing inventory before dispatch.',
    before: 'shipped !== qty', after: 'shipped !== allocated',
    input: { stock: 3, qty: 4, allowBackorder: 1, shipTogether: 1, shipQty: 3 }, status: 409, expect: {},
  },
];
