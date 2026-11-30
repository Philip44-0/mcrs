import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import {
  ApiError,
  type AuthProvider,
  type AuthUser,
  type CancelRequest,
  type OrderCancelled,
  type OrdersProvider,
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
async function start() {
  const storage = createMemoryStorage();
  const asked: CancelRequest[] = [];
  let clock = 0;
  const orders: Pick<OrdersProvider, 'cancelLines'> = {
    cancelLines: async (request, record) => {
      asked.push(request);
      if (request.reason === 'fail')
        throw new ApiError(409, 'orders.billPaid', 'This bill was paid already.');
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
  const capabilities: Record<string, unknown> = { 'storage@1': storage, 'orders@1': orders };
  const context = {
    id: 'cancellations',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('cancellations'),
    modules: [],
    capabilities: { get: (name: string) => capabilities[name], tryGet: () => undefined },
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
  return { call, asked };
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
