import {
  ApiError,
  Reject,
  createId,
  type DiscountAdded,
  type DiscountAdjusted,
  type DiscountRemoved,
  type Orderable,
  type OrdersProvider,
  type PaidBill,
  type TableInfo,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table = (id: string, label: string): TableInfo => ({
  id,
  label,
  active: true,
  sortOrder: 0,
  rev: 1,
});
const item = (id: string, name: string, priceCents: number): Orderable => ({
  id,
  name,
  priceCents,
  available: true,
  path: ['Food', 'Mains'],
});

/** B1 with 3 Schnitzel (9.00) in one order and 1 Cola (3.50) in another. */
async function start() {
  const app = await startOrders([table('t1', 'B1'), table('t2', 'B2')], createMemoryStorage(), [
    item('schnitzel', 'Schnitzel', 900),
    item('cola', 'Cola', 350),
  ]);
  const orders = app.provided.get('orders@1') as OrdersProvider;
  const added: DiscountAdded[] = [];
  const removed: DiscountRemoved[] = [];
  const adjusted: DiscountAdjusted[] = [];
  const paid: PaidBill[] = [];
  app.events.on('orders.bill.discounted', (d) => void added.push(d as DiscountAdded));
  app.events.on('orders.discount.removed', (d) => void removed.push(d as DiscountRemoved));
  app.events.on('orders.discount.adjusted', (d) => void adjusted.push(d as DiscountAdjusted));
  app.events.on('orders.bill.paid', (bill) => void paid.push(bill as PaidBill));
  const send = async (tableId: string, lines: Array<{ itemId: string; qty: number }>) =>
    (await app.call('POST', `/bills/${tableId}/orders`, 'waiter', { id: createId(), lines })).body
      .order as { billId: string };
  const first = await send('t1', [{ itemId: 'schnitzel', qty: 3 }]);
  await send('t1', [{ itemId: 'cola', qty: 1 }]);
  const bill = async (tableId = 't1') =>
    (await app.call('GET', `/bills/${tableId}`, 'waiter')).body.bill as {
      id: string;
      lines: Array<{
        id: string;
        name: string;
        qty: number;
        priceCents: number;
        kind?: string;
        reason?: string;
        forLineIds?: string[];
      }>;
    } | null;
  const lines = (await bill())!.lines;
  const schnitzel = lines.find((l) => l.name === 'Schnitzel')!;
  const cola = lines.find((l) => l.name === 'Cola')!;
  const total = async (tableId = 't1') =>
    ((await bill(tableId))?.lines ?? []).reduce((sum, l) => sum + l.qty * l.priceCents, 0);
  const give = (
    request: Record<string, unknown>,
    record?: Parameters<OrdersProvider['addDiscount']>[1],
  ) =>
    orders.addDiscount(
      { billId: first.billId, reason: 'Staff', userId: '2', ...request } as never,
      record,
    );
  return {
    ...app,
    orders,
    added,
    removed,
    adjusted,
    paid,
    send,
    bill,
    total,
    give,
    billId: first.billId,
    schnitzel,
    cola,
  };
}

const code = async (work: Promise<unknown>): Promise<string | undefined> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof ApiError) return error.code;
    if (error instanceof Reject) return error.code;
    throw error;
  }
  return undefined;
};

describe('giving a discount on a row (#228)', () => {
  it('takes an amount off some pieces of a row, as a line with a negative price', async () => {
    const { give, bill, total, added, events, schnitzel, billId } = await start();

    const answer = await give({ lineIds: [schnitzel.id], qty: 2, amountCents: 300 });
    await events.idle();

    expect(answer).toMatchObject({
      billId,
      tableId: 't1',
      lineIds: [schnitzel.id],
      qty: 2,
      kind: 'amount',
      percent: null,
      amountCents: 300,
      baseCents: 1800,
      reason: 'Staff',
      userId: '2',
    });
    const discount = (await bill())!.lines.find((l) => l.kind === 'discount')!;
    expect(discount).toMatchObject({
      name: 'Staff',
      reason: 'Staff',
      priceCents: -300,
      qty: 1,
      forLineIds: [schnitzel.id],
    });
    expect(await total()).toBe(2700 + 350 - 300);
    expect(added).toEqual([answer]);
  });

  it('takes a percent of the chosen pieces and turns it into an amount, rounded half up', async () => {
    const { give, cola, schnitzel } = await start();

    expect((await give({ lineIds: [schnitzel.id], qty: 2, percent: 50 })).amountCents).toBe(900);
    expect(await give({ lineIds: [cola.id], qty: 1, percent: 15 })).toMatchObject({
      kind: 'percent',
      percent: 15,
      amountCents: 53, // 52.5
      baseCents: 350,
    });
  });

  it('never gives more than the pieces cost, also over several discounts', async () => {
    const { give, schnitzel, total } = await start();
    await give({ lineIds: [schnitzel.id], qty: 1, amountCents: 600 }); // of 2700 for all pieces

    expect(await code(give({ lineIds: [schnitzel.id], qty: 1, amountCents: 901 }))).toBe(
      'orders.discountTooHigh',
    );
    await give({ lineIds: [schnitzel.id], qty: 3, amountCents: 2100 }); // exactly what is left
    expect(await code(give({ lineIds: [schnitzel.id], qty: 1, amountCents: 1 }))).toBe(
      'orders.discountTooHigh',
    );
    expect(await total()).toBe(350);
  });

  it('stays within the limit for waiters', async () => {
    const { give, schnitzel } = await start();

    expect(await code(give({ lineIds: [schnitzel.id], qty: 2, percent: 60, maxPercent: 50 }))).toBe(
      'orders.discountTooHigh',
    );
    expect(
      await code(give({ lineIds: [schnitzel.id], qty: 2, amountCents: 901, maxPercent: 50 })),
    ).toBe('orders.discountTooHigh');
    expect(
      (await give({ lineIds: [schnitzel.id], qty: 2, percent: 50, maxPercent: 50 })).amountCents,
    ).toBe(900);
  });

  it('refuses what makes no sense', async () => {
    const { give, schnitzel, cola, billId, orders, pay } = await start().then((app) => ({
      ...app,
      pay: (id: string) => app.call('POST', `/bills/${id}/pay`, 'waiter', {}),
    }));
    const on = { lineIds: [schnitzel.id], qty: 1 };
    const invalid = 'orders.discountInvalid';

    expect(await code(give({ ...on }))).toBe(invalid); // neither percent nor amount
    expect(await code(give({ ...on, percent: 10, amountCents: 10 }))).toBe(invalid);
    for (const percent of [0, 101, 1.5]) expect(await code(give({ ...on, percent }))).toBe(invalid);
    for (const amountCents of [0, -5, 1.5])
      expect(await code(give({ ...on, amountCents }))).toBe(invalid);
    for (const reason of ['', '   ', 'x'.repeat(201)])
      expect(await code(give({ ...on, percent: 10, reason }))).toBe(invalid);
    expect(await code(give({ qty: 1, percent: 10 }))).toBe(invalid); // qty without lineIds
    expect(await code(give({ lineIds: [schnitzel.id], percent: 10 }))).toBe(invalid); // lineIds without qty
    expect(await code(give({ lineIds: [schnitzel.id], qty: 4, percent: 10 }))).toBe(
      'orders.discountTooMany',
    );
    expect(await code(give({ lineIds: ['nope'], qty: 1, percent: 10 }))).toBe(
      'orders.lineNotFound',
    );
    const row = await give({ ...on, percent: 10 });
    expect(await code(give({ lineIds: [row.id], qty: 1, percent: 10 }))).toBe(
      'orders.lineNotFound',
    );
    expect(
      await code(orders.addDiscount({ billId: 'nope', reason: 'x', userId: '2', percent: 10 })),
    ).toBe('orders.billNotFound');
    await pay(billId);
    expect(await code(give({ ...on, percent: 10 }))).toBe('orders.billPaid');
    void cola;
  });
});

describe('giving a discount on the whole bill (#228)', () => {
  it('takes a percent of the bill as it is, or an amount, and never below nothing', async () => {
    const { give, bill, total } = await start(); // 3050

    const percent = await give({ percent: 10 });
    expect(percent).toMatchObject({ lineIds: null, qty: null, baseCents: 3050, amountCents: 305 });
    expect((await bill())!.lines.find((l) => l.kind === 'discount')!.forLineIds).toBeUndefined();
    expect(await total()).toBe(3050 - 305);

    expect(await code(give({ amountCents: 2746 }))).toBe('orders.discountTooHigh');
    await give({ amountCents: 2745 });
    expect(await total()).toBe(0);
    expect(await code(give({ amountCents: 1 }))).toBe('orders.discountTooHigh');
  });

  it('asks the guards first, and a refusal changes nothing', async () => {
    const { give, hooks, total, added, events, billId } = await start();
    let seen: unknown;
    hooks.scoped('other').guard('orders.bill.discounting', async (payload) => {
      seen = payload;
      throw new Reject('other.notYet');
    });

    expect(await code(give({ percent: 10 }))).toBe('other.notYet');
    await events.idle();

    expect(seen).toEqual({
      billId,
      tableId: 't1',
      amountCents: 305,
      reason: 'Staff',
      userId: '2',
    });
    expect(await total()).toBe(3050);
    expect(added).toEqual([]);
  });

  it('runs the audit log in the same transaction, so a failure there changes nothing', async () => {
    const { give, total, added } = await start();
    const records: unknown[] = [];

    await give({ percent: 10 }, async (entry) => void records.push(entry));
    expect(records).toHaveLength(1);
    expect(await total()).toBe(2745);

    await expect(
      give({ percent: 10 }, async () => {
        throw new Error('log failed');
      }),
    ).rejects.toThrow('log failed');
    expect(await total()).toBe(2745);
    expect(added).toHaveLength(1 as never);
  });
});

describe('removing a discount (#228)', () => {
  it('takes the line away and announces it', async () => {
    const { give, orders, total, removed, events, billId } = await start();
    const discount = await give({ percent: 10 });

    const answer = await orders.removeDiscount({ discountId: discount.id, userId: '1' });
    await events.idle();

    expect(answer).toMatchObject({
      id: discount.id,
      billId,
      amountCents: 305,
      reason: 'Staff',
      userId: '1',
    });
    expect(await total()).toBe(3050);
    expect(removed).toEqual([answer]);
  });

  it('refuses unknown and non-discount lines, and a paid bill', async () => {
    const { give, orders, schnitzel, billId, call } = await start();
    const discount = await give({ percent: 10 });

    expect(await code(orders.removeDiscount({ discountId: 'nope', userId: '1' }))).toBe(
      'orders.discountNotFound',
    );
    expect(await code(orders.removeDiscount({ discountId: schnitzel.id, userId: '1' }))).toBe(
      'orders.discountNotFound',
    );
    await call('POST', `/bills/${billId}/pay`, 'waiter', {});
    expect(await code(orders.removeDiscount({ discountId: discount.id, userId: '1' }))).toBe(
      'orders.billPaid',
    );
  });
});

describe('paying with discounts (#228)', () => {
  it('pays the total after the discounts, and the receipt lines show them', async () => {
    const { give, call, billId, paid, events, schnitzel } = await start();
    await give({ lineIds: [schnitzel.id], qty: 2, amountCents: 300 });
    await give({ percent: 10 }); // of 3050 - 300

    const answer = await call('POST', `/bills/${billId}/pay`, 'waiter', {});
    await events.idle();

    expect(answer.body.bill.totalCents).toBe(2750 - 275);
    expect(paid[0]!.lines.filter((l) => l.kind === 'discount').map((l) => l.priceCents)).toEqual([
      -300, -275,
    ]);
  });

  it('lets a row discount go along with its pieces when a part is paid', async () => {
    const { give, call, billId, bill, paid, events, schnitzel } = await start();
    await give({ lineIds: [schnitzel.id], qty: 3, amountCents: 300 }); // on all three

    const answer = await call('POST', `/bills/${billId}/pay`, 'waiter', {
      lines: [{ lineId: schnitzel.id, qty: 1 }],
    });
    await events.idle();

    expect(answer.body.bill.totalCents).toBe(900 - 100); // a third of the discount
    expect(paid[0]!.lines.map((l) => [l.name, l.priceCents * l.qty])).toEqual([
      ['Schnitzel', 900],
      ['Staff', -100],
    ]);
    const rest = (await bill())!;
    const left = rest.lines.find((l) => l.kind === 'discount')!;
    expect(left).toMatchObject({ priceCents: -200, forLineIds: [schnitzel.id] });
    expect(rest.lines.find((l) => l.id === schnitzel.id)!.qty).toBe(2);
  });

  it('pays a discount on the whole bill only when it is chosen', async () => {
    const { give, call, billId, bill, cola } = await start();
    const whole = await give({ amountCents: 500 });

    const without = await call('POST', `/bills/${billId}/pay`, 'waiter', {
      lines: [{ lineId: cola.id, qty: 1 }],
    });
    expect(without.body.bill.totalCents).toBe(350);
    expect((await bill())!.lines.some((l) => l.id === whole.id)).toBe(true);

    const rest = await call('POST', `/bills/${billId}/pay`, 'waiter', {
      lines: [{ lineId: whole.id, qty: 1 }],
    });
    expect(rest.body.bill.totalCents).toBe(-500); // chosen alone: a group that gets the discount
  });

  it('is the whole bill when everything that can be named is chosen', async () => {
    const { give, call, billId, schnitzel, cola } = await start();
    const whole = await give({ amountCents: 500 });
    await give({ lineIds: [schnitzel.id], qty: 3, amountCents: 300 });

    const answer = await call('POST', `/bills/${billId}/pay`, 'waiter', {
      lines: [
        { lineId: schnitzel.id, qty: 3 },
        { lineId: cola.id, qty: 1 },
        { lineId: whole.id, qty: 1 },
      ],
    });

    expect(answer.body.bill.id).toBe(billId); // the bill itself was paid, not a part
    expect(answer.body.bill.totalCents).toBe(3050 - 500 - 300);
  });

  it('refuses to name a discount on a row', async () => {
    const { give, call, billId, schnitzel } = await start();
    const row = await give({ lineIds: [schnitzel.id], qty: 1, amountCents: 100 });

    const answer = await call('POST', `/bills/${billId}/pay`, 'waiter', {
      lines: [{ lineId: row.id, qty: 1 }],
    });

    expect(answer.body.error.code).toBe('orders.lineNotFound');
  });
});

describe('moving with discounts (#228)', () => {
  it('takes the share of a row discount along when some pieces move', async () => {
    const { give, call, billId, schnitzel, bill, total } = await start();
    await give({ lineIds: [schnitzel.id], qty: 3, amountCents: 300 });

    await call('POST', `/bills/${billId}/move`, 'waiter', {
      tableId: 't2',
      lines: [{ lineId: schnitzel.id, qty: 2 }],
    });

    expect(await total('t2')).toBe(1800 - 200);
    expect(await total('t1')).toBe(900 + 350 - 100);
    const moved = (await bill('t2'))!.lines;
    expect(moved.find((l) => l.kind === 'discount')!.forLineIds).toEqual([
      moved.find((l) => l.name === 'Schnitzel')!.id,
    ]);
  });
});

describe('cancelling pieces that a discount belongs to (#228)', () => {
  it('makes the discount smaller when it would be more than what is left, and removes it at nothing', async () => {
    const { give, orders, schnitzel, bill, adjusted, events, billId, total } = await start();
    const discount = await give({ lineIds: [schnitzel.id], qty: 3, amountCents: 1500 });
    const cancel = (qty: number) =>
      orders.cancelLines({ lineIds: [schnitzel.id], qty, reason: 'wrong', userId: '2' });

    await cancel(1); // 1800 left: still more than 1500
    expect((await bill())!.lines.find((l) => l.kind === 'discount')!.priceCents).toBe(-1500);
    await cancel(1); // 900 left: the discount shrinks to it
    await events.idle();
    expect((await bill())!.lines.find((l) => l.kind === 'discount')!.priceCents).toBe(-900);
    expect(adjusted).toEqual([
      expect.objectContaining({ id: discount.id, billId, fromCents: 1500, toCents: 900 }),
    ]);
    await cancel(1); // nothing left
    await events.idle();
    expect((await bill())!.lines.some((l) => l.kind === 'discount')).toBe(false);
    expect(adjusted[1]).toMatchObject({ fromCents: 900, toCents: 0 });
    expect(await total()).toBe(350);
  });
});
