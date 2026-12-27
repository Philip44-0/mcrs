import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EventBus,
  HookRegistry,
  createHttpApp,
  createLogger,
  type ModuleContext,
} from '@mcrs/core-server';
import type { AuthProvider, AuthUser, BaseRecord, OutputJob, OutputTarget } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import kitchenDisplay, { TICKETS } from './index';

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

async function start(settings?: Record<string, unknown>) {
  const storage = createMemoryStorage();
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const events = new EventBus(log);
  const hooks = new HookRegistry(log);
  let target: OutputTarget | undefined;
  const published: Array<{ topic: string; roles?: string[] }> = [];
  const context = {
    id: 'kitchen-display',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('kitchen-display'),
    events: events.scoped('kitchen-display'),
    hooks: hooks.scoped('kitchen-display'),
    modules: [],
    capabilities: {
      get: () => storage,
      tryGet: (name: string) =>
        name === 'settings@1'
          ? settings && { get: async () => settings }
          : {
              publish: (topic: string, _payload: unknown, options?: { roles?: string[] }) =>
                void published.push({ topic, roles: options?.roles }),
            },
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
  /** Every stored ticket, also removed ones. */
  const stored = () =>
    storage
      .collection<BaseRecord & { tableLabel: string }>(TICKETS.name)
      .list({ includeDeleted: true });
  return { target: target!, call, published, events, storage, context, stored, hooks };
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

  it('keeps no ticket that is done, and answers two screens at the same moment once', async () => {
    const { target, call, stored } = await start();
    await target.send(job('B1', '2026-11-30T12:00:00.000Z'));
    await target.send(job('B2', '2026-11-30T12:05:00.000Z'));
    const [first, second] = (await call('GET', '/tickets')).body.tickets;

    await call('POST', `/tickets/${first.id}/done`);
    const both = await Promise.all([
      call('POST', `/tickets/${second.id}/done`),
      call('POST', `/tickets/${second.id}/done`),
    ]);

    expect(both.map((answer) => answer.status).sort()).toEqual([204, 404]);
    expect(await stored()).toEqual([]);
  });

  it('deletes the tickets that earlier versions only removed, when it starts', async () => {
    const { target, call, storage, context, stored } = await start();
    await target.send(job('B1', '2026-11-30T12:00:00.000Z'));
    await target.send(job('B2', '2026-11-30T12:05:00.000Z'));
    await target.send(job('B3', '2026-11-30T12:10:00.000Z'));
    const [b1, b2] = (await call('GET', '/tickets')).body.tickets;
    // What "Done" did up to version 1.1.0: a soft delete.
    await storage.collection(TICKETS.name).remove(b1.id);
    await storage.collection(TICKETS.name).remove(b2.id);

    await kitchenDisplay.start!(context);

    expect((await stored()).map((ticket) => ticket.tableLabel)).toEqual(['B3']);
    expect((await call('GET', '/tickets')).body.tickets).toHaveLength(1);
    await kitchenDisplay.start!(context); // nothing left to do
    expect(await stored()).toHaveLength(1);
  });

  it('starts empty after the till was closed (event till.closed)', async () => {
    const { target, call, published, events, stored } = await start();
    await target.send(job('B1', '2026-11-30T12:00:00.000Z'));
    await target.send(job('B2', '2026-11-30T12:05:00.000Z'));
    published.length = 0;

    events.scoped('till').emit('till.closed', {
      id: 'c1',
      from: null,
      to: '2026-11-30T23:40:00.000Z',
      closedBy: { id: '1', name: 'Anna' },
      number: 1,
      openBills: 0,
      backup: null,
      figures: {},
    });
    await events.idle();

    expect((await call('GET', '/tickets')).body.tickets).toEqual([]);
    expect(await stored()).toEqual([]);
    expect(published).toEqual([{ topic: 'kitchen-display.changed', roles: ['display', 'admin'] }]);
  });

  it('marks cancelled pieces on the open ticket, and says so live (#185)', async () => {
    const { target, call, published, events } = await start();
    const line = { priceCents: 550, note: null, path: ['Food'] };
    await target.send(
      job('B1', '2026-11-30T12:00:00.000Z', {
        lines: [
          { ...line, lineId: 'l1', itemId: 'soup', name: 'Soup', qty: 3 },
          { ...line, lineId: 'l2', itemId: 'bread', name: 'Bread', qty: 1 },
        ],
      }),
    );
    published.length = 0;
    const cancel = async (lineId: string, qty: number, orderId = 'o-B1') => {
      events.scoped('orders').emit('orders.order.cancelled', {
        billId: 'b1',
        tableId: 't-B1',
        reason: 'wrong',
        userId: '2',
        cancelledAt: '2026-11-30T12:01:00.000Z',
        lines: [
          { lineId, orderId, itemId: 'x', name: 'x', priceCents: 1, note: null, qty, left: 0 },
        ],
      });
      await events.idle();
    };
    const lines = async () => (await call('GET', '/tickets')).body.tickets[0].lines;

    await cancel('l1', 1);
    await cancel('l1', 1);
    await cancel('l2', 1);

    expect(await lines()).toMatchObject([
      { name: 'Soup', qty: 3, cancelled: 2 },
      { name: 'Bread', qty: 1, cancelled: 1 },
    ]);
    expect(published).toHaveLength(3);

    // A line that is not on a ticket (done already, or routed elsewhere) changes nothing.
    await cancel('l9', 1);
    await cancel('l1', 1, 'another order');
    expect(published).toHaveLength(3);
  });

  it('shows the new table on the tickets of a bill that moved, and says where from (#227)', async () => {
    const { target, call, published, events } = await start();
    await target.send(job('B1', '2026-11-30T12:00:00.000Z'));
    await target.send(job('B7', '2026-11-30T12:05:00.000Z'));
    published.length = 0;
    const moved = async (orderIds: string[]) => {
      events.scoped('orders').emit('orders.bill.moved', {
        billId: 'b1',
        intoBillId: null,
        fromTable: { id: 't-B1', label: 'B1' },
        toTable: { id: 't-B3', label: 'B3' },
        orderIds,
      });
      await events.idle();
    };

    await moved(['o-B1']);

    const tickets = (await call('GET', '/tickets')).body.tickets;
    expect(tickets[0]).toMatchObject({
      table: { id: 't-B3', label: 'B3' },
      movedFrom: 'B1',
    });
    expect(tickets[1].table.label).toBe('B7'); // another bill's ticket
    expect(tickets[1].movedFrom).toBeUndefined();
    expect(published).toHaveLength(1);

    // Orders without an open ticket change nothing, not even a live message.
    await moved(['gone']);
    expect(published).toHaveLength(1);
  });

  it('is for display screens and admins only', async () => {
    const { call } = await start();
    expect((await call('GET', '/tickets', 'admin')).status).toBe(200);
    expect((await call('GET', '/tickets', 'waiter')).status).toBe(403);
    expect((await call('POST', '/tickets/x/done', 'waiter')).status).toBe(403);
  });
});

describe('when a ticket counts as late (#247)', () => {
  const config = async (settings?: Record<string, unknown>, as = 'screen') =>
    (await start(settings)).call('GET', '/config', as);

  it('is 15 minutes with the age shown and no warning without settings', async () => {
    expect((await config()).body).toEqual({
      lateAfterMinutes: 15,
      showMinutes: true,
      warnAfterMinutes: null,
    });
  });

  it('is what the admin set, for screens and admins only', async () => {
    const set = { lateAfterMinutes: 30, showMinutes: false, warnAfterMinutes: 20 };

    expect((await config(set)).body).toEqual(set);
    expect((await config(set, 'admin')).status).toBe(200);
    expect((await config(set, 'waiter')).status).toBe(403);
  });

  it('leaves out a warning that is not before late', async () => {
    const answer = await config({ lateAfterMinutes: 10, warnAfterMinutes: 10 });

    expect(answer.body.warnAfterMinutes).toBeNull();
  });

  it('refuses saving a warning that is not before late', async () => {
    const { hooks } = await start();
    const save = (values: Record<string, unknown>, moduleId = 'kitchen-display') =>
      hooks.scoped('settings').runGuards('settings.values.saving', { moduleId, values }, {});

    await expect(save({ lateAfterMinutes: 10, warnAfterMinutes: 10 })).rejects.toMatchObject({
      code: 'kitchen-display.warn.invalid',
    });
    await expect(save({ warnAfterMinutes: 20 })).rejects.toMatchObject({
      code: 'kitchen-display.warn.invalid',
    });
    await expect(save({ lateAfterMinutes: 10, warnAfterMinutes: 9 })).resolves.toBeUndefined();
    await expect(save({ warnAfterMinutes: 99 }, 'other')).resolves.toBeUndefined();
  });
});
