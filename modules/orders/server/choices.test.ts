import { createId, type Orderable, type OrderCancelled, type TableInfo } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table: TableInfo = { id: 't1', label: 'B1', active: true, sortOrder: 0, rev: 1 };
const chips: Orderable = {
  id: 'chips',
  parentId: 'schnitzel',
  name: 'Schnitzel with chips',
  priceCents: 1200,
  available: true,
  path: ['Food', 'Mains'],
};

describe('ordering a choice (#180)', () => {
  it('keeps its item on the line, for the guards, the events and cancellations', async () => {
    const app = await startOrders([table], createMemoryStorage(), [chips]);
    const guarded: unknown[] = [];
    app.hooks.scoped('other').guard('orders.order.sending', (order) => {
      guarded.push(...order.lines);
    });

    const sent = await app.call('POST', '/bills/t1/orders', 'waiter', {
      id: createId(),
      // What the client claims about the item of a choice is not taken.
      lines: [{ itemId: 'chips', qty: 2, parentId: 'something else' }],
    });

    expect(guarded).toEqual([{ itemId: 'chips', qty: 2, parentId: 'schnitzel' }]);
    const line = sent.body.order.lines[0];
    expect(line).toMatchObject({
      itemId: 'chips',
      parentId: 'schnitzel',
      name: 'Schnitzel with chips',
    });

    const orders = app.provided.get('orders@1') as {
      cancelLines(request: unknown): Promise<OrderCancelled>;
    };
    const cancelled = await orders.cancelLines({
      lineIds: [line.id],
      qty: 1,
      reason: 'wrong',
      userId: '2',
    });
    expect(cancelled.lines[0]).toMatchObject({ itemId: 'chips', parentId: 'schnitzel' });
  });
});
