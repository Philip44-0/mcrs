import type { TableInfo } from '@mcrs/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { BILLS, LINES, type BillRecord, type LineRecord } from './index';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table = (id: string, label: string, sortOrder: number, active = true): TableInfo => ({
  id,
  label,
  active,
  sortOrder,
  rev: 1,
});
const b1 = table('t1', 'B1', 0);
const b2 = table('t2', 'B2', 1);
const off = table('t3', '7', 2, false);
const b3 = table('t4', 'B3', 3);

describe('GET /api/orders/tables', () => {
  it('lists the active tables in their order, without open bills at first', async () => {
    const { call } = await startOrders([b1, b2, off, b3]);

    const answer = await call('GET', '/tables', 'waiter');

    expect(answer.status).toBe(200);
    expect(answer.body.tables).toEqual([
      { id: 't1', label: 'B1', openBillId: null },
      { id: 't2', label: 'B2', openBillId: null },
      { id: 't4', label: 'B3', openBillId: null },
    ]);
  });

  it('names the open bill of a table; paid bills do not count', async () => {
    const { call, storage } = await startOrders([b1, b2, b3]);
    const bills = storage.collection<BillRecord>(BILLS.name);
    const open = await bills.insert({ tableId: 't2', status: 'open' });
    await bills.insert({ tableId: 't1', status: 'paid' });

    const answer = await call('GET', '/tables', 'waiter');

    expect(answer.body.tables.map((t: { openBillId: string | null }) => t.openBillId)).toEqual([
      null,
      open.id,
      null,
    ]);
  });

  it('is for waiters and admins only', async () => {
    const { call } = await startOrders([b1]);

    expect((await call('GET', '/tables', 'admin')).status).toBe(200);
    expect((await call('GET', '/tables', 'display')).status).toBe(403);
    expect((await call('GET', '/tables')).status).toBe(401);
  });
});

describe('GET /api/orders/bills/:tableId', () => {
  it('gives the table without a bill when nothing was sent', async () => {
    const { call } = await startOrders([b1, b2]);

    const answer = await call('GET', '/bills/t1', 'waiter');

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ table: { id: 't1', label: 'B1' }, bill: null });
  });

  it('gives the open bill with its sent lines in the order they were sent', async () => {
    const { call, storage } = await startOrders([b1, b2]);
    const bills = storage.collection<BillRecord>(BILLS.name);
    const lines = storage.collection<LineRecord>(LINES.name);
    await bills.insert({ tableId: 't1', status: 'paid' });
    const bill = await bills.insert({ tableId: 't1', status: 'open' });
    const line = (
      orderId: string,
      name: string,
      qty: number,
      position: number,
      note: string | null = null,
    ) =>
      lines.insert({
        orderId,
        billId: bill.id,
        itemId: `i-${name}`,
        name,
        priceCents: 350,
        qty,
        note,
        position,
      });
    const beer = await line('o2', 'Beer', 1, 1, 'no foam'); // inserted first, sent second
    const cola = await line('o1', 'Cola', 2, 0);

    const answer = await call('GET', '/bills/t1', 'waiter');

    expect(answer.body.bill).toEqual({
      id: bill.id,
      status: 'open',
      lines: [
        {
          id: cola.id,
          orderId: 'o1',
          itemId: 'i-Cola',
          name: 'Cola',
          priceCents: 350,
          qty: 2,
          note: null,
        },
        {
          id: beer.id,
          orderId: 'o2',
          itemId: 'i-Beer',
          name: 'Beer',
          priceCents: 350,
          qty: 1,
          note: 'no foam',
        },
      ],
    });
  });

  it('answers 404 for an unknown table and 403 for other roles', async () => {
    const { call } = await startOrders([b1]);

    const unknown = await call('GET', '/bills/nope', 'waiter');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('orders.tableNotFound');
    expect((await call('GET', '/bills/t1', 'display')).status).toBe(403);
  });
});
