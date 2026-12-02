import { Reject, type Orderable } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startStock, stopAll } from './testing';

afterEach(stopAll);

const orderable = (id: string, parentId?: string): Orderable => ({
  id,
  ...(parentId ? { parentId } : {}),
  name: id,
  priceCents: 100,
  available: true,
  path: [],
});
const items = [
  orderable('schnitzel'),
  orderable('chips', 'schnitzel'),
  orderable('salad', 'schnitzel'),
];

async function start() {
  const storage = createMemoryStorage();
  const app = await startStock(items, storage);
  const set = (itemId: string, quantity: number) =>
    app.call('PUT', `/levels/${itemId}`, 'admin', { quantity });
  const left = async () => (await app.provider().getLevel('schnitzel')).quantity;
  const send = (lines: Array<{ itemId: string; qty: number; parentId?: string }>) =>
    storage.transaction((tx) =>
      app.hooks.runGuards('orders.order.sending', { orderId: 'o', tableId: 't', lines }, tx),
    );
  await set('schnitzel', 5);
  return { ...app, set, left, send };
}

describe('choices share the stock of their item (#180)', () => {
  it('counts every choice down on the item, and refuses when there is not enough', async () => {
    const { send, left } = await start();

    await send([
      { itemId: 'chips', parentId: 'schnitzel', qty: 2 },
      { itemId: 'salad', parentId: 'schnitzel', qty: 1 },
    ]);
    expect(await left()).toBe(2);

    const refused = await send([
      { itemId: 'chips', parentId: 'schnitzel', qty: 2 },
      { itemId: 'salad', parentId: 'schnitzel', qty: 1 },
    ]).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Reject);
    // Named by an ordered line, so the waiter's screen can say which.
    // The message names the item: what is left is shared by its choices.
    expect((refused as Reject).details).toEqual({
      itemId: 'chips',
      name: 'schnitzel',
      remaining: 2,
    });
    expect(await left()).toBe(2);
  });

  it('gives cancelled choices back to the item, and announces the item', async () => {
    const { send, left, events, published } = await start();
    const line = { itemId: 'chips', parentId: 'schnitzel', qty: 2 };
    await send([line]);

    events.scoped('orders').emit('orders.order.sent', {
      id: 'o',
      billId: 'b',
      tableId: 't',
      lines: [{ ...line, id: 'l', orderId: 'o', name: 'x', priceCents: 1, note: null }],
    });
    await events.idle();
    expect(published.at(-1)!.payload).toEqual({ itemId: 'schnitzel', quantity: 3 });

    events.scoped('orders').emit('orders.order.cancelled', {
      billId: 'b',
      tableId: 't',
      reason: 'r',
      userId: '2',
      cancelledAt: new Date().toISOString(),
      lines: [
        { ...line, lineId: 'l', orderId: 'o', name: 'x', priceCents: 1, note: null, left: 0 },
      ],
    });
    await events.idle();
    expect(await left()).toBe(5);
  });

  it('shows the item and its choices as sold out together', async () => {
    const { set, hooks } = await start();
    await set('schnitzel', 0);

    const shown = (await hooks.applyFilters('catalog.items.list', items, undefined)) as Orderable[];

    expect(shown.map((item) => item.unavailableReason)).toEqual([
      'sold-out',
      'sold-out',
      'sold-out',
    ]);
  });

  it('has no level of its own for a choice', async () => {
    const { set } = await start();

    const answer = await set('chips', 3);

    expect(answer.status).toBe(400);
    expect(answer.body.error.code).toBe('stock.choice');
  });
});
