import type { EventBus, HookRegistry } from '@mcrs/core-server';
import {
  Reject,
  createId,
  type OrderCancelled,
  type Orderable,
  type SendOrderLine,
  type SentOrder,
  type StorageProvider,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { LEVELS, type LevelRecord } from './index';
import { startStock, stopAll } from './testing';

/**
 * Stock and the orders it serves (spec 13.3, 13.4, 13.7): sending reserves the quantities inside the
 * order's transaction, a cancellation restocks. Orders is a stand-in that does what stock sees of
 * the orders module (no module imports another, also in tests): it runs the guards
 * `orders.order.sending` inside a storage transaction, announces `orders.order.sent` after the
 * commit, and `orders.order.cancelled` after a cancellation.
 */

afterEach(stopAll);

const items: Orderable[] = [
  { id: 'cola', name: 'Cola', priceCents: 350, available: true, path: [] },
  { id: 'beer', name: 'Beer', priceCents: 400, available: true, path: [] },
  { id: 'wine', name: 'Wine', priceCents: 500, available: true, path: [] },
];

interface Answer {
  status: number;
  body: { order?: SentOrder; error?: { code: string; details: unknown } };
}

/** The orders module as stock sees it: guards inside the transaction, events after the commit. */
function standInOrders(storage: StorageProvider, events: EventBus, hooks: HookRegistry) {
  const own = { events: events.scoped('orders'), hooks: hooks.scoped('orders') };
  /** The orders that were committed. */
  const committed: SentOrder[] = [];

  const send = async (lines: SendOrderLine[], id = createId()): Promise<Answer> => {
    const outbox = own.events.outbox();
    try {
      const order = await storage.transaction(async (tx) => {
        await own.hooks.runGuards(
          'orders.order.sending',
          { orderId: id, tableId: 't1', lines },
          tx,
        );
        const sent: SentOrder = {
          id,
          billId: 'b1',
          tableId: 't1',
          lines: lines.map((line, index) => ({
            id: `${id}-${index}`,
            orderId: id,
            itemId: line.itemId,
            name: line.itemId,
            priceCents: 350,
            qty: line.qty,
            note: line.note ?? null,
          })),
        };
        outbox.emit('orders.order.sent', sent);
        return sent;
      });
      outbox.flush();
      committed.push(order);
      return { status: 201, body: { order } };
    } catch (error) {
      if (!(error instanceof Reject)) throw error;
      return { status: 409, body: { error: { code: error.code, details: error.details } } };
    }
  };

  /** Pieces of items cancelled (after the commit of the cancellation). */
  const cancel = async (lines: Array<{ itemId: string; qty: number }>) => {
    const cancelled: OrderCancelled = {
      billId: 'b1',
      tableId: 't1',
      reason: 'wrong item',
      userId: '2',
      cancelledAt: new Date().toISOString(),
      lines: lines.map((line, index) => ({
        lineId: `l${index}`,
        orderId: 'o1',
        itemId: line.itemId,
        name: line.itemId,
        priceCents: 350,
        note: null,
        qty: line.qty,
        left: 0,
      })),
    };
    own.events.emit('orders.order.cancelled', cancelled);
    await events.idle();
  };

  return { send, cancel, committed };
}

/** `settings`: what `settings@1` gives for the stock module (none: no settings module). */
async function start(
  storage: StorageProvider = createMemoryStorage(),
  settings?: Record<string, unknown>,
) {
  const app = await startStock(items, storage, settings);
  const orders = standInOrders(app.storage, app.events, app.hooks);
  const setLevel = (itemId: string, quantity: number | null) =>
    app.call('PUT', `/levels/${itemId}`, 'admin', { quantity });
  const level = async (itemId: string) =>
    (await app.storage.collection<LevelRecord>(LEVELS.name).get(itemId))?.quantity ?? null;
  const changes: unknown[] = [];
  app.events.on('stock.changed', (change) => void changes.push(change));
  return { ...app, ...orders, setLevel, level, changes };
}

describe('reserving stock when an order is sent', () => {
  it('counts limited items down and leaves unlimited ones alone', async () => {
    const { setLevel, send, level } = await start();
    await setLevel('cola', 5);

    const answer = await send([
      { itemId: 'cola', qty: 2 },
      { itemId: 'beer', qty: 9 },
    ]);

    expect(answer.status).toBe(201);
    expect(await level('cola')).toBe(3);
    expect(await level('beer')).toBeNull();
  });

  it('adds up the lines of the same item (different notes)', async () => {
    const { setLevel, send, level } = await start();
    await setLevel('cola', 3);

    const refused = await send([
      { itemId: 'cola', qty: 2 },
      { itemId: 'cola', qty: 2, note: 'no ice' },
    ]);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'stock.soldOut',
      details: { itemId: 'cola', remaining: 3 },
    });

    expect(
      (
        await send([
          { itemId: 'cola', qty: 2 },
          { itemId: 'cola', qty: 1, note: 'no ice' },
        ])
      ).status,
    ).toBe(201);
    expect(await level('cola')).toBe(0);
  });

  it('is all or nothing: a missing item gives back what was taken for the others', async () => {
    const { setLevel, send, level, committed } = await start();
    await setLevel('cola', 5);
    await setLevel('beer', 5);
    await setLevel('wine', 1);

    const answer = await send([
      { itemId: 'cola', qty: 2 },
      { itemId: 'beer', qty: 3 },
      { itemId: 'wine', qty: 2 },
    ]);

    expect(answer.body.error).toMatchObject({
      code: 'stock.soldOut',
      details: { itemId: 'wine', remaining: 1 },
    });
    expect([await level('cola'), await level('beer'), await level('wine')]).toEqual([5, 5, 1]);
    expect(committed).toEqual([]);
  });

  it('announces stock.changed after the commit, and nothing for a refused order', async () => {
    const { setLevel, send, events, changes } = await start();
    await setLevel('cola', 2);
    await events.idle();
    changes.length = 0;

    await send([
      { itemId: 'cola', qty: 1 },
      { itemId: 'beer', qty: 1 },
    ]);
    await send([{ itemId: 'cola', qty: 5 }]); // refused
    await events.idle();

    expect(changes).toEqual([{ itemId: 'cola', quantity: 1 }]);
  });

  it('sells the last pieces exactly once when many phones send at the same moment', async () => {
    const { setLevel, send, level, committed } = await start();
    await setLevel('cola', 3);

    const answers = await Promise.all(
      Array.from({ length: 20 }, () => send([{ itemId: 'cola', qty: 1 }])),
    );

    expect(answers.filter((a) => a.status === 201)).toHaveLength(3);
    expect(answers.filter((a) => a.body.error?.code === 'stock.soldOut')).toHaveLength(17);
    expect(await level('cola')).toBe(0);
    expect(committed).toHaveLength(3);
  });

  it('shows an item as sold out to waiters once an order took the last piece', async () => {
    const { setLevel, send, events, hooks } = await start();
    await setLevel('cola', 1);
    const shown = () =>
      (hooks.scoped('catalog').applyFilters('catalog.items.list', [items[0]!]) as Orderable[])[0]!;
    expect(shown().available).toBe(true);

    await send([{ itemId: 'cola', qty: 1 }]);
    await events.idle();

    expect(shown()).toMatchObject({ available: false, unavailableReason: 'sold-out' });
  });
});

describe('restocking after a cancellation (spec 13.4, 13.7)', () => {
  it('puts cancelled pieces of limited items back and announces it', async () => {
    const { setLevel, send, level, cancel, events, changes } = await start();
    await setLevel('cola', 3);
    await send([
      { itemId: 'cola', qty: 3 },
      { itemId: 'beer', qty: 1 },
    ]);
    expect(await level('cola')).toBe(0);
    await events.idle();
    changes.length = 0;

    await cancel([
      { itemId: 'cola', qty: 3 },
      { itemId: 'beer', qty: 1 }, // unlimited
    ]);

    expect(await level('cola')).toBe(3);
    expect(await level('beer')).toBeNull();
    expect(changes).toEqual([{ itemId: 'cola', quantity: 3 }]);
  });

  it('adds up the cancelled lines of the same item', async () => {
    const { setLevel, level, cancel } = await start();
    await setLevel('cola', 0);

    await cancel([
      { itemId: 'cola', qty: 1 },
      { itemId: 'cola', qty: 2 },
    ]);

    expect(await level('cola')).toBe(3);
  });

  it('makes a sold-out item available to waiters again', async () => {
    const { setLevel, send, cancel, call } = await start();
    await setLevel('cola', 1);
    expect((await send([{ itemId: 'cola', qty: 1 }])).status).toBe(201);
    expect(await send([{ itemId: 'cola', qty: 1 }])).toMatchObject({ status: 409 });

    await cancel([{ itemId: 'cola', qty: 1 }]);

    expect((await send([{ itemId: 'cola', qty: 1 }])).status).toBe(201);
    expect((await call('GET', '/levels/cola', 'waiter')).body.level.quantity).toBe(0);
  });

  it('leaves the stock alone with restockOnCancel false', async () => {
    const { setLevel, send, level, cancel, changes, events } = await start(createMemoryStorage(), {
      restockOnCancel: false,
    });
    await setLevel('cola', 2);
    await send([{ itemId: 'cola', qty: 2 }]);
    await events.idle();
    changes.length = 0;

    await cancel([{ itemId: 'cola', qty: 1 }]);

    expect(await level('cola')).toBe(0);
    expect(changes).toEqual([]);
  });

  it('restocks with restockOnCancel true from the settings', async () => {
    const { setLevel, send, level, cancel } = await start(createMemoryStorage(), {
      restockOnCancel: true,
    });
    await setLevel('wine', 5);
    await send([{ itemId: 'wine', qty: 2 }]);

    await cancel([{ itemId: 'wine', qty: 1 }]);

    expect(await level('wine')).toBe(4);
  });
});
