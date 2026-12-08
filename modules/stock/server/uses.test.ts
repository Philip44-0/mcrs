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
  orderable('withChips', 'schnitzel'),
  orderable('withSalad', 'schnitzel'),
  orderable('chips'),
  orderable('burger'),
];

async function start() {
  const storage = createMemoryStorage();
  const app = await startStock(items, storage);
  const set = (itemId: string, quantity: number) =>
    app.call('PUT', `/levels/${itemId}`, 'admin', { quantity });
  const use = (itemId: string, usesId: string | null) =>
    app.call('PUT', `/uses/${itemId}`, 'admin', { usesId });
  const left = async (id: string) => (await app.provider().getLevel(id)).quantity;
  type Line = { itemId: string; qty: number; parentId?: string };
  const send = (lines: Line[], orderId = 'o') =>
    storage.transaction((tx) =>
      app.hooks.runGuards('orders.order.sending', { orderId, tableId: 't', lines }, tx),
    );
  const cancel = async (line: Line, orderId = 'o') => {
    app.events.scoped('orders').emit('orders.order.cancelled', {
      billId: 'b',
      tableId: 't',
      reason: 'r',
      userId: '2',
      cancelledAt: new Date().toISOString(),
      lines: [{ ...line, lineId: 'l', orderId, name: 'x', priceCents: 1, note: null, left: 0 }],
    });
    await app.events.idle();
  };
  const shown = async () =>
    ((await app.hooks.applyFilters('catalog.items.list', items, undefined)) as Orderable[])
      .filter((item) => item.unavailableReason === 'sold-out')
      .map((item) => item.id);
  await set('schnitzel', 10);
  await set('chips', 3);
  return { ...app, set, use, left, send, cancel, shown };
}

const withChips = { itemId: 'withChips', parentId: 'schnitzel' };

describe('an item that also uses the stock of another (#189)', () => {
  it('is set and read by admins, for another item with a stock of its own', async () => {
    const { use, call } = await start();

    expect((await use('withChips', 'chips')).body).toEqual({ usesId: 'chips' });
    expect((await call('GET', '/uses/withChips', 'admin')).body).toEqual({ usesId: 'chips' });
    expect((await call('GET', '/targets', 'admin')).body).toEqual({
      targets: [
        { id: 'schnitzel', name: 'schnitzel' },
        { id: 'chips', name: 'chips' },
      ],
    });
    expect((await use('withChips', null)).body).toEqual({ usesId: null });

    for (const target of ['withChips', 'schnitzel', 'withSalad']) {
      const answer = await use('withChips', target);
      expect(answer.body.error.code).toBe('stock.invalidUses');
    }
    expect((await use('withChips', 'nothing')).status).toBe(404);
    expect((await call('PUT', '/uses/withChips', 'waiter', { usesId: 'chips' })).status).toBe(403);
  });

  it('counts down both, shared with the item sold alone, and refuses without enough', async () => {
    const { use, send, left } = await start();
    await use('withChips', 'chips');

    await send([
      { ...withChips, qty: 2 },
      { itemId: 'chips', qty: 1 },
    ]);
    expect([await left('schnitzel'), await left('chips')]).toEqual([8, 0]);

    const refused = await send([{ ...withChips, qty: 1 }], 'o2').catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Reject);
    expect((refused as Reject).details).toEqual({
      itemId: 'withChips',
      name: 'chips',
      remaining: 0,
    });
    expect(await left('schnitzel')).toBe(8);
  });

  it('shows what needs a sold-out item as sold out, and nothing else', async () => {
    const { use, set, shown } = await start();
    await use('withChips', 'chips');
    await use('burger', 'chips');

    await set('chips', 0);

    expect(await shown()).toEqual(['withChips', 'chips', 'burger']);
  });

  it('applies what an item uses to its choices without a setting of their own', async () => {
    const { use, send, left } = await start();
    await use('schnitzel', 'chips');

    await send([{ itemId: 'withSalad', parentId: 'schnitzel', qty: 1 }]);

    expect(await left('chips')).toBe(2);
  });

  it('gives both back on a cancellation, also when the setting changed meanwhile', async () => {
    const { use, send, cancel, left, published } = await start();
    await use('withChips', 'chips');
    await send([{ ...withChips, qty: 2 }]);
    await use('withChips', null);

    await cancel({ ...withChips, qty: 1 });

    expect([await left('schnitzel'), await left('chips')]).toEqual([9, 2]);
    expect(published.at(-1)!.payload).toEqual({ itemId: 'chips', quantity: 2 });
  });

  it('gives nothing back that was not taken', async () => {
    const { use, send, cancel, left } = await start();
    await send([{ ...withChips, qty: 1 }]);
    await use('withChips', 'chips');

    await cancel({ ...withChips, qty: 1 });

    expect(await left('chips')).toBe(3);
  });
});
