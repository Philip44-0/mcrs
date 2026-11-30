import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EventBus,
  HookRegistry,
  createHttpApp,
  createLogger,
  type ModuleContext,
  type ServerModule,
} from '@mcrs/core-server';
import orders from '@mcrs/module-orders/server/index';
import {
  createId,
  type AuthProvider,
  type OrdersProvider,
  type Orderable,
  type StorageProvider,
  type TableInfo,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import stock, { LEVELS, type LevelRecord } from './index';

/**
 * The real orders and stock modules together over HTTP (spec 13.3, 13.4): sending reserves the
 * quantities inside the order's transaction.
 */

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const TOKEN = 't'.repeat(43);
const auth: AuthProvider = {
  user: (request) =>
    (request as { header(n: string): string }).header('x-test-user') === 'waiter'
      ? { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter', 'admin'] }
      : null,
};
const items: Orderable[] = [
  { id: 'cola', name: 'Cola', priceCents: 350, available: true, path: [] },
  { id: 'beer', name: 'Beer', priceCents: 400, available: true, path: [] },
  { id: 'wine', name: 'Wine', priceCents: 500, available: true, path: [] },
];
const tables: TableInfo[] = [{ id: 't1', label: 'B1', active: true, sortOrder: 0, rev: 1 }];

/** `settings`: what `settings@1` gives for the stock module (none: no settings module). */
async function start(
  storage: StorageProvider = createMemoryStorage(),
  settings?: Record<string, unknown>,
) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const events = new EventBus(log);
  const hooks = new HookRegistry(log);
  const capabilities: Record<string, unknown> = {
    'storage@1': storage,
    'catalog@1': {
      getOrderable: async (id: string) => items.find((item) => item.id === id) ?? null,
    },
    'tables@1': {
      listTables: async () => tables,
      getTable: async (id: string) => tables.find((t) => t.id === id) ?? null,
    },
    ...(settings === undefined
      ? {}
      : { 'settings@1': { get: async (id: string) => (id === 'stock' ? settings : null) } }),
  };
  const context = (id: string) =>
    ({
      id,
      config: {},
      dataDir: '/data',
      log: silent,
      routes: http.routes.scoped(id),
      events: events.scoped(id),
      hooks: hooks.scoped(id),
      modules: [],
      capabilities: {
        get: (name: string) => capabilities[name],
        tryGet: (name: string) => capabilities[name],
        provide: (name: string, value: unknown) => void (capabilities[name] = value),
      },
    }) as unknown as ModuleContext;
  for (const [id, module] of [
    ['stock', stock],
    ['orders', orders],
  ] as Array<[string, ServerModule]>)
    await module.register(context(id));
  await storage.migrate();
  await stock.start?.(context('stock'));
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        'x-test-user': 'waiter',
        'content-type': 'application/json',
        cookie: `mcrs_csrf=${TOKEN}`,
        'x-csrf-token': TOKEN,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, body: text === '' ? null : (JSON.parse(text) as any) };
  };
  const setLevel = (itemId: string, quantity: number | null) =>
    call('PUT', `/stock/levels/${itemId}`, { quantity });
  const send = (lines: Array<{ itemId: string; qty: number; note?: string }>, id = createId()) =>
    call('POST', '/orders/bills/t1/orders', { id, lines });
  const level = async (itemId: string) =>
    (await storage.collection<LevelRecord>(LEVELS.name).get(itemId))?.quantity ?? null;
  const changes: unknown[] = [];
  events.on('stock.changed', (change) => void changes.push(change));
  const lineCount = async () => (await storage.collection('orders_lines').list({})).length;
  const cancel = async (lineIds: string[], qty: number) => {
    await (capabilities['orders@1'] as OrdersProvider).cancelLines({
      lineIds,
      qty,
      reason: 'wrong item',
      userId: '2',
    });
    await events.idle();
  };
  return { call, setLevel, send, level, events, hooks, changes, lineCount, cancel };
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
    const { setLevel, send, level, lineCount } = await start();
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
    expect(await lineCount()).toBe(0);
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

  it('does not reserve again for a repeated order id', async () => {
    const { setLevel, send, level } = await start();
    await setLevel('cola', 5);
    const id = createId();

    await send([{ itemId: 'cola', qty: 2 }], id);
    const again = await send([{ itemId: 'cola', qty: 2 }], id);

    expect(again.status).toBe(200);
    expect(await level('cola')).toBe(3);
  });

  it('sells the last pieces exactly once when many phones send at the same moment', async () => {
    const { setLevel, send, level, lineCount } = await start();
    await setLevel('cola', 3);

    const answers = await Promise.all(
      Array.from({ length: 20 }, () => send([{ itemId: 'cola', qty: 1 }])),
    );

    expect(answers.filter((a) => a.status === 201)).toHaveLength(3);
    expect(answers.filter((a) => a.body.error?.code === 'stock.soldOut')).toHaveLength(17);
    expect(await level('cola')).toBe(0);
    expect(await lineCount()).toBe(3);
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
  const lineIds = (answer: { body: { order: { lines: Array<{ id: string }> } } }) =>
    answer.body.order.lines.map((line) => line.id);

  it('puts cancelled pieces of limited items back and announces it', async () => {
    const { setLevel, send, level, cancel, events, changes } = await start();
    await setLevel('cola', 3);
    const sent = await send([
      { itemId: 'cola', qty: 3 },
      { itemId: 'beer', qty: 1 },
    ]);
    expect(await level('cola')).toBe(0);
    await events.idle();
    changes.length = 0;

    await cancel(lineIds(sent), 4); // all 3 Cola and the (unlimited) Beer

    expect(await level('cola')).toBe(3);
    expect(await level('beer')).toBeNull();
    expect(changes).toEqual([{ itemId: 'cola', quantity: 3 }]);
  });

  it('makes a sold-out item available to waiters again', async () => {
    const { setLevel, send, cancel, call } = await start();
    await setLevel('cola', 1);
    const sent = await send([{ itemId: 'cola', qty: 1 }]);
    expect(await send([{ itemId: 'cola', qty: 1 }])).toMatchObject({ status: 409 });

    await cancel(lineIds(sent), 1);

    expect((await send([{ itemId: 'cola', qty: 1 }])).status).toBe(201);
    expect((await call('GET', '/stock/levels/cola')).body.level.quantity).toBe(0);
  });

  it('leaves the stock alone with restockOnCancel false', async () => {
    const { setLevel, send, level, cancel, changes, events } = await start(createMemoryStorage(), {
      restockOnCancel: false,
    });
    await setLevel('cola', 2);
    const sent = await send([{ itemId: 'cola', qty: 2 }]);
    await events.idle();
    changes.length = 0;

    await cancel(lineIds(sent), 1);

    expect(await level('cola')).toBe(0);
    expect(changes).toEqual([]);
  });

  it('restocks with restockOnCancel true from the settings', async () => {
    const { setLevel, send, level, cancel } = await start(createMemoryStorage(), {
      restockOnCancel: true,
    });
    await setLevel('wine', 5);
    const sent = await send([{ itemId: 'wine', qty: 2 }]);

    await cancel(lineIds(sent), 1);

    expect(await level('wine')).toBe(4);
  });
});
