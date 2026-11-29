import type { TableInfo } from '@mcrs/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { BILLS, type BillRecord } from './index';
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
