import { Reject, createId, type Orderable, type SentOrder, type TableInfo } from '@mcrs/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { BILLS, LINES, ORDERS, type BillRecord, type LineRecord, type OrderRecord } from './index';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table = (id: string, label: string, active = true): TableInfo => ({
  id,
  label,
  active,
  sortOrder: 0,
  rev: 1,
});
const item = (id: string, name: string, priceCents: number, extra: Partial<Orderable> = {}) =>
  ({
    id,
    name,
    priceCents,
    available: true,
    path: ['Drinks', 'Soft'],
    ...extra,
  }) satisfies Orderable;

async function start() {
  const tables = [table('t1', 'B1'), table('t2', 'B2'), table('t3', '7', false)];
  const items = [
    item('cola', 'Cola', 350),
    item('beer', 'Beer', 400),
    item('off', 'Wine', 500, { available: false, unavailableReason: 'inactive' }),
  ];
  const app = await startOrders(tables, createMemoryStorage(), items);
  const sent: SentOrder[] = [];
  app.events.on('orders.order.sent', (order) => void sent.push(order as SentOrder));
  const count = async (name: string) => (await app.storage.collection(name).list({})).length;
  const send = (tableId: string, body: unknown, as = 'waiter') =>
    app.call('POST', `/bills/${tableId}/orders`, as, body);
  return { ...app, items, sent, count, send };
}

describe('POST /api/orders/bills/:tableId/orders', () => {
  it('opens the bill and stores order and lines with a snapshot of name and price', async () => {
    const { send, storage, events, sent, items } = await start();
    const id = createId();

    const answer = await send('t1', {
      id,
      lines: [
        { itemId: 'cola', qty: 2 },
        { itemId: 'beer', qty: 1, note: '  no foam ' },
      ],
    });

    expect(answer.status).toBe(201);
    const order = answer.body.order as SentOrder;
    expect(order).toMatchObject({ id, tableId: 't1' });
    expect(order.lines.map((l) => [l.name, l.priceCents, l.qty, l.note])).toEqual([
      ['Cola', 350, 2, null],
      ['Beer', 400, 1, 'no foam'],
    ]);
    const [bill] = await storage.collection<BillRecord>(BILLS.name).list({});
    expect(bill).toMatchObject({ id: order.billId, tableId: 't1', status: 'open' });
    const stored = await storage.collection<OrderRecord>(ORDERS.name).get(id);
    expect(stored).toMatchObject({ billId: bill!.id, sentBy: '2' });

    // The snapshot stays when the catalog changes later.
    items[0]!.name = 'Cola Zero';
    items[0]!.priceCents = 999;
    const lines = await storage
      .collection<LineRecord>(LINES.name)
      .list({ orderBy: [['position', 'asc']] });
    expect(lines.map((l) => [l.name, l.priceCents, l.position])).toEqual([
      ['Cola', 350, 0],
      ['Beer', 400, 1],
    ]);

    await events.idle();
    expect(sent).toEqual([order]);
  });

  it('adds later orders to the same open bill, after the lines sent before', async () => {
    const { send, call } = await start();
    const first = await send('t1', { id: createId(), lines: [{ itemId: 'cola', qty: 1 }] });
    const second = await send('t1', { id: createId(), lines: [{ itemId: 'beer', qty: 3 }] });

    expect(second.body.order.billId).toBe(first.body.order.billId);
    const bill = (await call('GET', '/bills/t1', 'waiter')).body.bill;
    expect(bill.lines.map((l: { name: string; qty: number }) => [l.name, l.qty])).toEqual([
      ['Cola', 1],
      ['Beer', 3],
    ]);
    const tables = (await call('GET', '/tables', 'waiter')).body.tables;
    expect(tables[0].openBillId).toBe(first.body.order.billId);
  });

  it('runs the guards inside the transaction; a rejection rolls everything back', async () => {
    const { send, hooks, count, events, sent } = await start();
    let seen: unknown;
    hooks.scoped('stock').guard('orders.order.sending', async (payload, tx) => {
      seen = { payload, hasTx: tx !== undefined };
      throw new Reject('stock.soldOut', { itemId: 'cola' });
    });
    const id = createId();

    const answer = await send('t1', { id, lines: [{ itemId: 'cola', qty: 2, note: 'cold' }] });

    expect(answer.status).toBe(409);
    expect(answer.body.error).toMatchObject({ code: 'stock.soldOut', details: { itemId: 'cola' } });
    expect(seen).toEqual({
      payload: { orderId: id, tableId: 't1', lines: [{ itemId: 'cola', qty: 2, note: 'cold' }] },
      hasTx: true,
    });
    expect([await count(BILLS.name), await count(ORDERS.name), await count(LINES.name)]).toEqual([
      0, 0, 0,
    ]);
    await events.idle();
    expect(sent).toEqual([]);
  });

  it('refuses unavailable and unknown items, and switched-off or unknown tables', async () => {
    const { send, count } = await start();
    const line = (itemId: string) => ({ id: createId(), lines: [{ itemId, qty: 1 }] });

    const off = await send('t1', line('off'));
    expect(off.status).toBe(409);
    expect(off.body.error).toMatchObject({
      code: 'orders.itemUnavailable',
      details: { itemId: 'off', reason: 'inactive' },
    });
    expect((await send('t1', line('nope'))).body.error.details).toEqual({
      itemId: 'nope',
      reason: 'unknown',
    });
    expect((await send('t3', line('cola'))).body.error.code).toBe('orders.tableInactive');
    expect((await send('t9', line('cola'))).status).toBe(404);
    expect(await count(BILLS.name)).toBe(0);
  });

  it('checks the body', async () => {
    const { send } = await start();
    const bad = async (body: unknown) => (await send('t1', body)).body.error?.code;

    expect(await bad({ lines: [{ itemId: 'cola', qty: 1 }] })).toBe('orders.invalidOrder');
    expect(await bad({ id: createId(), lines: [] })).toBe('orders.invalidOrder');
    expect(await bad({ id: createId(), lines: [{ itemId: 'cola', qty: 0 }] })).toBe(
      'orders.invalidOrder',
    );
    expect(await bad({ id: createId(), lines: [{ itemId: 'cola', qty: 1.5 }] })).toBe(
      'orders.invalidOrder',
    );
    expect(await bad({ id: createId(), lines: [{ itemId: 'cola', qty: 1, note: 5 }] })).toBe(
      'orders.invalidOrder',
    );
  });

  it('refuses an order id that the storage would refuse with 400, not 500', async () => {
    const { send, count } = await start();
    const lines = [{ itemId: 'cola', qty: 1 }];

    for (const id of ['a b', 'Bestellung/1', 'ü', 'x'.repeat(65), '']) {
      const answer = await send('t1', { id, lines });
      expect(answer.status).toBe(400);
      expect(answer.body.error.code).toBe('orders.invalidOrder');
    }
    expect((await send('t1', { id: 'order_7-a', lines })).status).toBe(201);
    expect(await count(ORDERS.name)).toBe(1);
  });

  it('answers a repeat with identical content with the stored order, and stores nothing twice', async () => {
    const { send, count, events, sent, hooks } = await start();
    let guardRuns = 0;
    hooks.scoped('stock').guard('orders.order.sending', async () => void guardRuns++);
    const body = {
      id: createId(),
      lines: [
        { itemId: 'cola', qty: 2 },
        { itemId: 'beer', qty: 1, note: 'no foam' },
      ],
    };

    const first = await send('t1', body);
    // The answer got lost; the phone sends the same order again (the note with other spaces).
    const again = await send('t1', {
      ...body,
      lines: [body.lines[0], { ...body.lines[1], note: ' no foam ' }],
    });

    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.order).toEqual(first.body.order);
    expect([await count(ORDERS.name), await count(LINES.name)]).toEqual([1, 2]);
    expect(guardRuns).toBe(1);
    await events.idle();
    expect(sent).toHaveLength(1);
  });

  it('answers a repeat even when an item cannot be ordered any more', async () => {
    const { send, items } = await start();
    const body = { id: createId(), lines: [{ itemId: 'cola', qty: 1 }] };
    await send('t1', body);
    items[0]!.available = false; // sold out meanwhile

    expect((await send('t1', body)).status).toBe(200);
  });

  it('refuses an order id that was used before with other content', async () => {
    const { send } = await start();
    const id = createId();
    await send('t1', { id, lines: [{ itemId: 'cola', qty: 1 }] });

    for (const other of [
      send('t1', { id, lines: [{ itemId: 'cola', qty: 2 }] }),
      send('t1', { id, lines: [{ itemId: 'cola', qty: 1, note: 'warm' }] }),
      send('t1', {
        id,
        lines: [
          { itemId: 'cola', qty: 1 },
          { itemId: 'beer', qty: 1 },
        ],
      }),
      send('t2', { id, lines: [{ itemId: 'cola', qty: 1 }] }),
    ]) {
      const answer = await other;
      expect(answer.status).toBe(409);
      expect(answer.body.error).toMatchObject({
        code: 'orders.orderConflict',
        details: { orderId: id },
      });
    }
  });

  it('stores an order once when the same request arrives twice at the same moment', async () => {
    const { send, count } = await start();
    const body = { id: createId(), lines: [{ itemId: 'cola', qty: 1 }] };

    const answers = await Promise.all([send('t1', body), send('t1', body), send('t1', body)]);

    expect(answers.map((a) => a.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(answers.map((a) => a.body.order.id))).toEqual(new Set([body.id]));
    expect([await count(BILLS.name), await count(ORDERS.name), await count(LINES.name)]).toEqual([
      1, 1, 1,
    ]);
  });

  it('lets waiters and admins send, nobody else', async () => {
    const { send, call } = await start();
    const body = () => ({ id: createId(), lines: [{ itemId: 'cola', qty: 1 }] });

    expect((await send('t1', body(), 'admin')).status).toBe(201);
    expect((await send('t1', body(), 'display')).status).toBe(403);
    expect((await call('POST', '/bills/t1/orders', undefined, body())).status).toBe(401);
  });
});
