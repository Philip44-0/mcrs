import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HookRegistry, createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import {
  ApiError,
  type AuthProvider,
  type AuthUser,
  type DiscountAdded,
  type DiscountAdjusted,
  type DiscountRemoved,
  type DiscountRequest,
  type FeaturesProvider,
  type OrdersProvider,
  type TillClosingCheck,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { EventBus } from '@mcrs/core-server';
import discounts from './index';

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

const users: Record<string, AuthUser> = {
  admin: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
  screen: { id: '3', username: 'kitchen', displayName: 'Kitchen', roles: ['display'] },
};
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};
const TOKEN = 't'.repeat(43);

interface Options {
  /** What the settings module would give for `discounts`; undefined: no settings module. */
  settings?: Record<string, unknown>;
  /** Features that are switched off. */
  off?: string[];
}

/** `orders@1` stand-in: answers like the real one, and calls `record` inside a transaction. */
async function start({ settings, off = [] }: Options = {}) {
  const storage = createMemoryStorage();
  const asked: DiscountRequest[] = [];
  const removedIds: string[] = [];
  let clock = 0;
  const at = () => new Date(Date.UTC(2026, 10, 30, 12, clock++)).toISOString();
  const orders: Pick<OrdersProvider, 'addDiscount' | 'removeDiscount'> = {
    addDiscount: async (request, record) => {
      asked.push(request);
      if (request.reason === 'fail')
        throw new ApiError(409, 'orders.billPaid', 'This bill was paid already.');
      const added: DiscountAdded = {
        id: `d${asked.length}`,
        billId: request.billId,
        tableId: 't1',
        lineIds: request.lineIds ?? null,
        qty: request.qty ?? null,
        kind: request.percent !== undefined ? 'percent' : 'amount',
        percent: request.percent ?? null,
        amountCents: request.amountCents ?? 100,
        baseCents: 1000,
        reason: request.reason,
        userId: request.userId,
        at: at(),
      };
      await storage.transaction((tx) => record!(added, tx));
      return added;
    },
    removeDiscount: async ({ discountId, userId }, record) => {
      removedIds.push(discountId);
      if (discountId === 'nope')
        throw new ApiError(404, 'orders.discountNotFound', 'There is no such discount.');
      const removed: DiscountRemoved = {
        id: discountId,
        billId: 'b1',
        tableId: 't1',
        lineIds: null,
        amountCents: 250,
        reason: 'Staff',
        userId,
        at: at(),
      };
      await storage.transaction((tx) => record!(removed, tx));
      return removed;
    },
  };
  const features: FeaturesProvider = {
    allowed: async (id) => !off.includes(id),
    require: async (id) => {
      if (off.includes(id))
        throw new ApiError(403, 'features.off', 'This function is switched off.', { feature: id });
    },
  };
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const hooks = new HookRegistry(log);
  const events = new EventBus(log);
  const capabilities: Record<string, unknown> = {
    'storage@1': storage,
    'orders@1': orders,
    'features@1': features,
    ...(settings === undefined
      ? {}
      : { 'settings@1': { get: async (id: string) => (id === 'discounts' ? settings : null) } }),
  };
  const context = {
    id: 'discounts',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('discounts'),
    hooks: hooks.scoped('discounts'),
    events: events.scoped('discounts'),
    modules: [],
    capabilities: {
      get: (name: string) => capabilities[name],
      tryGet: (name: string) => capabilities[name],
    },
  } as unknown as ModuleContext;
  await discounts.register(context);
  await storage.migrate();
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/discounts`;
  const call = async (method: string, path: string, as?: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(as === undefined ? {} : { 'x-test-user': as }),
        cookie: `mcrs_csrf=${TOKEN}`,
        'x-csrf-token': TOKEN,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  };
  const give = (as: string, body: Record<string, unknown> = {}) =>
    call('POST', '', as, { billId: 'b1', percent: 10, reason: 'Staff', ...body });
  const closing = async (period: TillClosingCheck['period']) => {
    const check: TillClosingCheck = {
      force: false,
      period,
      openBills: { count: 0 },
      figures: {},
    };
    await hooks.runGuards('till.closing', check, undefined as never);
    return check.figures['discounts'];
  };
  return { call, give, closing, asked, removedIds, events };
}

describe('giving a discount (#228)', () => {
  it('passes it to orders with the user, and answers with what orders booked', async () => {
    const { give, asked } = await start();

    const answer = await give('admin', { lineIds: ['l1'], qty: 2, amountCents: undefined });

    expect(answer.status).toBe(200);
    expect(answer.body.discount).toMatchObject({ id: 'd1', billId: 'b1', reason: 'Staff' });
    expect(asked[0]).toMatchObject({
      billId: 'b1',
      lineIds: ['l1'],
      qty: 2,
      percent: 10,
      reason: 'Staff',
      userId: '1',
      maxPercent: null,
    });
  });

  it('is for waiters and admins, and a waiter may give one unless the admin says no', async () => {
    const both = await start();
    expect((await both.give('waiter')).status).toBe(200);
    expect((await both.give('screen')).status).toBe(403);
    expect((await both.call('POST', '', undefined, {})).status).toBe(401);

    const adminsOnly = await start({ settings: { waitersMayGive: false } });
    const refused = await adminsOnly.give('waiter');
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('discounts.notAllowed');
    expect((await adminsOnly.give('admin')).status).toBe(200);
    expect(adminsOnly.asked).toHaveLength(1);
  });

  it('limits a waiter, but not an admin, to the maximum percent', async () => {
    const { give, asked } = await start({ settings: { maxWaiterPercent: 30 } });

    await give('waiter');
    await give('admin');

    expect(asked.map((a) => a.maxPercent)).toEqual([30, null]);
  });

  it('can be restricted to the quick reasons', async () => {
    const free = await start({ settings: { onlyQuickReasons: false, quickReasons: ['Staff'] } });
    expect((await free.give('waiter', { reason: 'Birthday' })).status).toBe(200);

    const only = await start({
      settings: { onlyQuickReasons: true, quickReasons: ['Staff', 'Helper'] },
    });
    const refused = await only.give('waiter', { reason: 'Birthday' });
    expect(refused.body.error.code).toBe('discounts.reasonNotAllowed');
    expect((await only.give('waiter', { reason: ' Helper ' })).status).toBe(200);
    expect(only.asked).toHaveLength(1);
  });

  it('is refused while the feature is switched off, and orders is not asked', async () => {
    const { give, asked } = await start({ off: ['discounts.use'] });

    const refused = await give('admin');

    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'features.off',
      details: { feature: 'discounts.use' },
    });
    expect(asked).toEqual([]);
  });

  it('shows what orders refuses', async () => {
    const { give } = await start();

    const refused = await give('waiter', { reason: 'fail' });

    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('orders.billPaid');
  });
});

describe('removing a discount (#228)', () => {
  it('goes through orders by the same rules, and is logged', async () => {
    const { call, removedIds } = await start({ settings: { waitersMayGive: false } });

    expect((await call('DELETE', '/d1', 'waiter')).body.error.code).toBe('discounts.notAllowed');
    const answer = await call('DELETE', '/d1', 'admin');

    expect(answer.status).toBe(200);
    expect(answer.body.removed).toMatchObject({ id: 'd1', amountCents: 250 });
    expect(removedIds).toEqual(['d1']);
    expect((await call('DELETE', '/nope', 'admin')).body.error.code).toBe(
      'orders.discountNotFound',
    );
  });

  it('is refused while the feature is switched off', async () => {
    const { call, removedIds } = await start({ off: ['discounts.use'] });

    expect((await call('DELETE', '/d1', 'admin')).status).toBe(403);
    expect(removedIds).toEqual([]);
  });
});

describe('the settings a waiter needs (#228)', () => {
  it('are the defaults without a settings module', async () => {
    const { call } = await start();

    expect((await call('GET', '/config', 'waiter')).body).toEqual({
      mayGive: true,
      maxPercent: null,
      onlyQuickReasons: false,
      quickReasons: ['Staff', 'Helper', 'Complaint', 'Invitation'],
    });
  });

  it('say what this user may do', async () => {
    const { call } = await start({
      settings: {
        waitersMayGive: false,
        maxWaiterPercent: 40,
        onlyQuickReasons: true,
        quickReasons: ['Birthday'],
      },
    });

    expect((await call('GET', '/config', 'waiter')).body).toEqual({
      mayGive: false,
      maxPercent: 40,
      onlyQuickReasons: true,
      quickReasons: ['Birthday'],
    });
    expect((await call('GET', '/config', 'admin')).body).toMatchObject({
      mayGive: true,
      maxPercent: null, // an admin has no limit
    });
    expect((await call('GET', '/config', 'screen')).status).toBe(403);
  });
});

describe('the audit log of discounts (#228)', () => {
  it('lists what was given and removed, newest first, for admins only', async () => {
    const { give, call } = await start();
    await give('waiter', { lineIds: ['l1'], qty: 1 });
    await give('admin', { percent: undefined, amountCents: 300 });
    await call('DELETE', '/d1', 'admin');

    expect((await call('GET', '/log', 'waiter')).status).toBe(403);
    const entries = (await call('GET', '/log', 'admin')).body.entries;

    expect(
      entries.map((e: { action: string; discountId: string }) => [e.action, e.discountId]),
    ).toEqual([
      ['removed', 'd1'],
      ['given', 'd2'],
      ['given', 'd1'],
    ]);
    expect(entries[2]).toMatchObject({
      billId: 'b1',
      tableId: 't1',
      lineIds: ['l1'],
      kind: 'percent',
      percent: 10,
      reason: 'Staff',
      userId: '2',
      userName: 'Bert',
    });
    expect(entries[1]).toMatchObject({ kind: 'amount', amountCents: 300, userName: 'Anna' });
  });

  it('cuts out a period and one bill', async () => {
    const { give, call } = await start();
    await give('admin', { billId: 'b1' }); // 12:00
    await give('admin', { billId: 'b2' }); // 12:01
    await give('admin', { billId: 'b1' }); // 12:02

    const only = (path: string) =>
      call('GET', path, 'admin').then((r) =>
        r.body.entries.map((e: { discountId: string }) => e.discountId),
      );
    expect(await only('/log?billId=b1')).toEqual(['d3', 'd1']);
    expect(await only(`/log?from=${encodeURIComponent('2026-11-30T12:01:00.000Z')}`)).toEqual([
      'd3',
      'd2',
    ]);
    expect(await only(`/log?to=${encodeURIComponent('2026-11-30T12:01:00.000Z')}`)).toEqual(['d1']);
    expect((await call('GET', '/log?from=yesterday', 'admin')).body.error.code).toBe(
      'discounts.invalidPeriod',
    );
  });

  it('notes a discount that became smaller because pieces were cancelled', async () => {
    const { give, call, events } = await start();
    await give('admin');
    const adjusted: DiscountAdjusted = {
      id: 'd1',
      billId: 'b1',
      tableId: 't1',
      reason: 'Staff',
      fromCents: 500,
      toCents: 200,
      at: '2026-11-30T13:00:00.000Z',
    };

    events.scoped('orders').emit('orders.discount.adjusted', adjusted);
    await events.idle();

    const entry = (await call('GET', '/log', 'admin')).body.entries[0];
    expect(entry).toMatchObject({ action: 'adjusted', discountId: 'd1', amountCents: 300 });
  });
});

describe('the closing of the till (#228)', () => {
  it('counts what was given in the period, less what was removed or became smaller', async () => {
    const { give, call, closing, events } = await start();
    await give('admin', { percent: undefined, amountCents: 500 }); // d1, 12:00
    await give('admin', { percent: undefined, amountCents: 300 }); // d2, 12:01
    await call('DELETE', '/d1', 'admin'); // 12:02, 250 cents
    events.scoped('orders').emit('orders.discount.adjusted', {
      id: 'd2',
      billId: 'b1',
      tableId: 't1',
      reason: 'Staff',
      fromCents: 300,
      toCents: 100,
      at: '2026-11-30T12:03:00.000Z',
    });
    await events.idle();

    expect(await closing({ from: null, to: '2026-11-30T13:00:00.000Z' })).toEqual({
      count: 1,
      cents: 500 + 300 - 250 - 200,
    });
    expect(
      await closing({ from: '2026-11-30T12:01:00.000Z', to: '2026-11-30T13:00:00.000Z' }),
    ).toEqual({ count: 0, cents: 300 - 250 - 200 });
  });
});
