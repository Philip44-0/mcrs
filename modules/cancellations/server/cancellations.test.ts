import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HookRegistry, createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import {
  ApiError,
  type AuthProvider,
  type AuthUser,
  type CancelRequest,
  type OrderCancelled,
  type OrdersProvider,
  type TillClosingCheck,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import cancellations from './index';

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

/** `orders@1` stand-in: answers with two cancelled lines, or fails when the reason is "fail". */
interface Options {
  /** What the settings module would give for `cancellations`; undefined: no settings module. */
  settings?: Record<string, unknown>;
  /** Features that are switched off. */
  off?: string[];
}

async function start({ settings, off = [] }: Options = {}) {
  const storage = createMemoryStorage();
  const asked: CancelRequest[] = [];
  let clock = 0;
  const orders: Pick<OrdersProvider, 'cancelLines'> = {
    cancelLines: async (request, record) => {
      asked.push(request);
      if (request.reason === 'fail')
        throw new ApiError(409, 'orders.billPaid', 'This bill was paid already.');
      if (request.reason === 'old' && request.sentAfter !== undefined)
        throw new ApiError(409, 'orders.cancelTooLate', 'Too late.');
      const cancelled: OrderCancelled = {
        billId: request.lineIds[0] === 'x1' ? 'b2' : 'b1',
        tableId: 't1',
        reason: request.reason,
        userId: request.userId,
        cancelledAt: new Date(Date.UTC(2026, 10, 30, 12, clock++)).toISOString(),
        lines: request.lineIds.map((lineId) => ({
          lineId,
          orderId: 'o1',
          itemId: 'cola',
          name: 'Cola',
          priceCents: 350,
          note: null,
          qty: 1,
          left: 0,
        })),
      };
      await storage.transaction((tx) => record!(cancelled, tx));
      return cancelled;
    },
  };
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const hooks = new HookRegistry(log);
  const capabilities: Record<string, unknown> = { 'storage@1': storage, 'orders@1': orders };
  const context = {
    id: 'cancellations',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('cancellations'),
    hooks: hooks.scoped('cancellations'),
    modules: [],
    capabilities: {
      get: (name: string) => capabilities[name],
      tryGet: (name: string) => {
        if (name === 'settings@1')
          return settings === undefined ? undefined : { get: async () => settings };
        if (name === 'features@1')
          return {
            allowed: async (id: string) => !off.includes(id),
            require: async (id: string) => {
              if (off.includes(id)) throw new ApiError(403, 'features.off', 'Switched off.');
            },
          };
        return undefined;
      },
    },
  } as unknown as ModuleContext;
  await cancellations.register(context);
  await storage.migrate();
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/cancellations`;
  const call = async (method: string, path: string, as: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        'x-test-user': as,
        cookie: `mcrs_csrf=${TOKEN}`,
        'x-csrf-token': TOKEN,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  };
  /** What the module adds to a closing of the till for a period (guard `till.closing`). */
  const closing = async (period: TillClosingCheck['period']) => {
    const check: TillClosingCheck = {
      force: false,
      period,
      openBills: { count: 0 },
      figures: {},
    };
    await storage.transaction((tx) => hooks.scoped('till').runGuards('till.closing', check, tx));
    return check.figures;
  };
  return { call, asked, closing };
}

describe('cancellations', () => {
  it('cancels through orders@1 for the user and keeps a log entry per line', async () => {
    const { call, asked } = await start();

    const answer = await call('POST', '', 'waiter', {
      lineIds: ['l1', 'l2'],
      qty: 2,
      reason: 'wrong table',
    });

    expect(answer.status).toBe(200);
    expect(answer.body.cancelled.lines).toHaveLength(2);
    expect(asked).toEqual([{ lineIds: ['l1', 'l2'], qty: 2, reason: 'wrong table', userId: '2' }]);
    const log = await call('GET', '/log', 'admin');
    expect(log.body.entries).toEqual([
      expect.objectContaining({
        lineId: 'l1',
        qty: 1,
        reason: 'wrong table',
        userId: '2',
        userName: 'Bert',
      }),
      expect.objectContaining({ lineId: 'l2', billId: 'b1', name: 'Cola', priceCents: 350 }),
    ]);
  });

  it('passes refusals on and logs nothing then', async () => {
    const { call } = await start();
    const answer = await call('POST', '', 'admin', { lineIds: ['l1'], qty: 1, reason: 'fail' });

    expect(answer.status).toBe(409);
    expect(answer.body.error.code).toBe('orders.billPaid');
    expect((await call('GET', '/log', 'admin')).body.entries).toEqual([]);
  });

  it('lists only a period of the log when asked (from included, to excluded, from optional)', async () => {
    const { call } = await start();
    for (const reason of ['a', 'b', 'c'])
      await call('POST', '', 'waiter', { lineIds: ['l1'], qty: 1, reason }); // 12:00, 12:01, 12:02

    const reasons = async (query: string) =>
      (await call('GET', `/log${query}`, 'admin')).body.entries.map(
        (e: { reason: string }) => e.reason,
      );
    const at = (minute: number) =>
      encodeURIComponent(new Date(Date.UTC(2026, 10, 30, 12, minute)).toISOString());
    expect(await reasons(`?from=${at(1)}&to=${at(2)}`)).toEqual(['b']);
    expect(await reasons(`?to=${at(2)}`)).toEqual(['b', 'a']);
    expect(await reasons(`?from=${at(1)}`)).toEqual(['c', 'b']);
    const bad = await call('GET', '/log?from=nonsense', 'admin');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('cancellations.invalidPeriod');
  });

  it('adds the pieces and the value cancelled in the period to a closing of the till', async () => {
    const { call, closing } = await start();
    for (const reason of ['a', 'b', 'c'])
      await call('POST', '', 'waiter', { lineIds: ['l1', 'l2'], qty: 1, reason }); // 2 lines each

    const at = (minute: number) => new Date(Date.UTC(2026, 10, 30, 12, minute)).toISOString();
    // Two lines of 350 per cancellation, at 12:00, 12:01 and 12:02.
    expect(await closing({ from: at(1), to: at(2) })).toEqual({
      cancellations: { count: 2, cents: 700 },
    });
    expect(await closing({ from: null, to: at(3) })).toEqual({
      cancellations: { count: 6, cents: 2100 },
    });
    expect(await closing({ from: at(5), to: at(6) })).toEqual({
      cancellations: { count: 0, cents: 0 },
    });
  });

  it('lists the log newest first, for one bill if asked, for admins only', async () => {
    const { call } = await start();
    await call('POST', '', 'waiter', { lineIds: ['l1'], qty: 1, reason: 'first' });
    await call('POST', '', 'waiter', { lineIds: ['x1'], qty: 1, reason: 'second' });

    const all = await call('GET', '/log', 'admin');
    expect(all.body.entries.map((e: { reason: string }) => e.reason)).toEqual(['second', 'first']);
    const one = await call('GET', '/log?billId=b1', 'admin');
    expect(one.body.entries.map((e: { reason: string }) => e.reason)).toEqual(['first']);

    expect((await call('GET', '/log', 'waiter')).status).toBe(403);
    expect(
      (await call('POST', '', 'screen', { lineIds: ['l1'], qty: 1, reason: 'x' })).status,
    ).toBe(403);
  });
});

describe('the rules for cancelling (#241)', () => {
  const body = (reason = 'wrong item') => ({ lineIds: ['l1'], qty: 1, reason });

  it('lets everybody cancel anything at any time without settings', async () => {
    const { call, asked } = await start();

    expect((await call('GET', '/config', 'waiter')).body).toEqual({
      mayCancel: true,
      onlyQuickReasons: false,
      quickReasons: null,
    });
    expect((await call('POST', '', 'waiter', body())).status).toBe(200);
    expect(asked[0]!.sentAfter).toBeUndefined();
  });

  it('lets only admins cancel when waiters may not', async () => {
    const { call, asked } = await start({ settings: { waitersMayCancel: false } });

    const refused = await call('POST', '', 'waiter', body());

    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('cancellations.notAllowed');
    expect(asked).toEqual([]);
    expect((await call('GET', '/config', 'waiter')).body.mayCancel).toBe(false);
    expect((await call('GET', '/config', 'admin')).body.mayCancel).toBe(true);
    expect((await call('POST', '', 'admin', body())).status).toBe(200);
  });

  it('asks orders only for lines sent in the last minutes, for waiters', async () => {
    const { call, asked } = await start({ settings: { waiterMinutes: 10 } });
    const before = Date.now();

    await call('POST', '', 'waiter', body());
    await call('POST', '', 'admin', body());

    const cut = Date.parse(asked[0]!.sentAfter!);
    expect(cut).toBeGreaterThanOrEqual(before - 600_000);
    expect(cut).toBeLessThanOrEqual(Date.now() - 600_000);
    expect(asked[1]!.sentAfter).toBeUndefined();

    const late = await call('POST', '', 'waiter', body('old'));
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('cancellations.tooLate');
    expect((await call('GET', '/log', 'admin')).body.entries).toHaveLength(2);
  });

  it('takes only the quick reasons when free text is off', async () => {
    const settings = { onlyQuickReasons: true, quickReasons: ['Spilled'] };
    const { call, asked } = await start({ settings });

    const refused = await call('POST', '', 'admin', body('something else'));

    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('cancellations.reasonNotAllowed');
    expect(asked).toEqual([]);
    expect((await call('POST', '', 'waiter', body(' Spilled '))).status).toBe(200);
    expect((await call('GET', '/config', 'waiter')).body).toMatchObject(settings);
  });

  it('keeps free text while the list of quick reasons is empty', async () => {
    const { call } = await start({ settings: { onlyQuickReasons: true, quickReasons: [] } });

    expect((await call('GET', '/config', 'waiter')).body.onlyQuickReasons).toBe(false);
    expect((await call('POST', '', 'waiter', body('anything'))).status).toBe(200);
  });

  it('refuses everybody when the feature is switched off', async () => {
    const { call, asked } = await start({ off: ['cancellations.use'] });

    for (const who of ['waiter', 'admin']) {
      const refused = await call('POST', '', who, body());
      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe('features.off');
    }
    expect(asked).toEqual([]);
  });
});
