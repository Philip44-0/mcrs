import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { EventBus, createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import type { AuthProvider, AuthUser, OutputJob, OutputTarget } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import kitchenDisplay from './index';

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
  screen: { id: '3', username: 'kitchen', displayName: 'Kitchen', roles: ['display'] },
  admin: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
};
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};
const TOKEN = 't'.repeat(43);

async function start() {
  const storage = createMemoryStorage();
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const events = new EventBus(log);
  let target: OutputTarget | undefined;
  const published: Array<{ topic: string; roles?: string[] }> = [];
  const context = {
    id: 'kitchen-display',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('kitchen-display'),
    events: events.scoped('kitchen-display'),
    modules: [],
    capabilities: {
      get: () => storage,
      tryGet: () => ({
        publish: (topic: string, _payload: unknown, options?: { roles?: string[] }) =>
          void published.push({ topic, roles: options?.roles }),
      }),
      provide: (_name: string, value: OutputTarget) => void (target = value),
    },
  } as unknown as ModuleContext;
  await kitchenDisplay.register(context);
  await storage.migrate();
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/kitchen-display`;
  const call = async (method: string, path: string, as = 'screen') => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'x-test-user': as, cookie: `mcrs_csrf=${TOKEN}`, 'x-csrf-token': TOKEN },
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  };
  return { target: target!, call, published, events };
}

const job = (label: string, createdAt: string, extra: Partial<OutputJob> = {}): OutputJob => ({
  id: `j-${label}`,
  type: 'order-ticket',
  createdAt,
  table: { id: `t-${label}`, label },
  billId: 'b1',
  orderId: `o-${label}`,
  lines: [
    { itemId: 'soup', name: 'Soup', qty: 2, priceCents: 550, note: 'no onions', path: ['Food'] },
  ],
  ...extra,
});

describe('the kitchen display', () => {
  it('is an output target for order tickets', async () => {
    const { target } = await start();
    expect(target).toMatchObject({
      id: 'kitchen-display',
      kind: 'display',
      accepts: ['order-ticket'],
    });
  });

  it('keeps the tickets it gets and lists them oldest first, and says so live', async () => {
    const { target, call, published } = await start();
    await target.send(job('B2', '2026-11-30T12:05:00.000Z'));
    await target.send(job('B1', '2026-11-30T12:00:00.000Z'));

    const answer = await call('GET', '/tickets');

    expect(answer.status).toBe(200);
    expect(answer.body.tickets.map((t: { table: { label: string } }) => t.table.label)).toEqual([
      'B1',
      'B2',
    ]);
    expect(answer.body.tickets[0]).toMatchObject({
      table: { id: 't-B1', label: 'B1' },
      orderId: 'o-B1',
      lines: [{ name: 'Soup', qty: 2, note: 'no onions' }],
      createdAt: '2026-11-30T12:00:00.000Z',
    });
    expect(published).toEqual([
      { topic: 'kitchen-display.changed', roles: ['display', 'admin'] },
      { topic: 'kitchen-display.changed', roles: ['display', 'admin'] },
    ]);
  });

  it('takes a ticket off the screen when it is done', async () => {
    const { target, call } = await start();
    await target.send(job('B1', '2026-11-30T12:00:00.000Z'));
    const [ticket] = (await call('GET', '/tickets')).body.tickets;

    expect((await call('POST', `/tickets/${ticket.id}/done`)).status).toBe(204);
    expect((await call('GET', '/tickets')).body.tickets).toEqual([]);
    const again = await call('POST', `/tickets/${ticket.id}/done`);
    expect(again.status).toBe(404);
    expect(again.body.error.code).toBe('kitchen-display.notFound');
  });

  it('starts empty after the till was closed (event till.closed)', async () => {
    const { target, call, published, events } = await start();
    await target.send(job('B1', '2026-11-30T12:00:00.000Z'));
    await target.send(job('B2', '2026-11-30T12:05:00.000Z'));
    published.length = 0;

    events.scoped('till').emit('till.closed', {
      id: 'c1',
      from: null,
      to: '2026-11-30T23:40:00.000Z',
      closedBy: { id: '1', name: 'Anna' },
      openBills: 0,
      backup: null,
      figures: {},
    });
    await events.idle();

    expect((await call('GET', '/tickets')).body.tickets).toEqual([]);
    expect(published).toEqual([{ topic: 'kitchen-display.changed', roles: ['display', 'admin'] }]);
  });

  it('is for display screens and admins only', async () => {
    const { call } = await start();
    expect((await call('GET', '/tickets', 'admin')).status).toBe(200);
    expect((await call('GET', '/tickets', 'waiter')).status).toBe(403);
    expect((await call('POST', '/tickets/x/done', 'waiter')).status).toBe(403);
  });
});
