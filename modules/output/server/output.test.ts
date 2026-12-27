import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { EventBus, createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import type {
  AuthProvider,
  AuthUser,
  BillLine,
  OutputJob,
  OutputRule,
  OutputTarget,
  OutputTargetSource,
  PaidBill,
  SentOrder,
} from '@mcrs/shared';
import output from './index';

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
};
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};

const paths: Record<string, string[]> = {
  beer: ['Drinks', 'Beer'],
  soup: ['Food', 'Starters'],
};

/** A target that records its jobs; `fail` makes it reject. */
function target(id: string, options: { fail?: string; accepts?: OutputTarget['accepts'] } = {}) {
  const jobs: OutputJob[] = [];
  const value: OutputTarget = {
    id,
    kind: 'printer',
    accepts: options.accepts ?? ['order-ticket', 'receipt'],
    send: async (job) => {
      if (options.fail !== undefined) throw new Error(options.fail);
      jobs.push(job);
    },
  };
  return Object.assign(value, { jobs });
}

async function start(
  targets: OutputTarget[],
  rules: OutputRule[] = [],
  sources: OutputTargetSource[] = [],
  /** The other settings of the module. */
  settings: Record<string, unknown> = {},
) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const events = new EventBus(log);
  const warnings: string[] = [];
  const published: string[] = [];
  const capabilities: Record<string, unknown> = {
    'settings@1': {
      get: async (id: string) => (id === 'output' ? { rules, ...settings } : null),
    },
    'tables@1': { getTable: async (id: string) => (id === 't1' ? { id, label: 'B1' } : null) },
    'catalog@1': {
      getOrderable: async (id: string) => (paths[id] ? { id, path: paths[id] } : null),
    },
  };
  const context = {
    id: 'output',
    config: {},
    dataDir: '/data',
    log: { ...silent, warn: (message: string) => void warnings.push(message) },
    routes: http.routes.scoped('output'),
    events: events.scoped('output'),
    modules: [],
    capabilities: {
      get: (name: string) => capabilities[name],
      tryGet: (name: string) =>
        name === 'live@1' ? { publish: (topic: string) => void published.push(topic) } : undefined,
      getAll: (name: string) => (name === 'output.targets@1' ? sources : targets),
    },
  } as unknown as ModuleContext;
  await output.register(context);
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/output`;
  const orders = events.scoped('orders');
  const get = async (path: string, as = 'admin') => {
    const response = await fetch(`${base}${path}`, { headers: { 'x-test-user': as } });
    return { status: response.status, body: await response.json() };
  };
  return { orders, events, get, warnings, published };
}

const billLine = (
  itemId: string,
  name: string,
  qty: number,
  note: string | null = null,
): BillLine => ({
  id: `l-${itemId}`,
  orderId: 'o1',
  itemId,
  name,
  priceCents: 450,
  qty,
  note,
});
const sent: SentOrder = {
  id: 'o1',
  billId: 'b1',
  tableId: 't1',
  lines: [
    billLine('beer', 'Beer', 2),
    billLine('soup', 'Soup', 1, 'no onions'),
    billLine('gone', 'Old', 1),
  ],
};
const paid: PaidBill = {
  id: 'b1',
  tableId: 't1',
  totalCents: 1800,
  paidAt: '2026-11-30T12:00:00.000Z',
  paidBy: '2',
  lines: sent.lines,
};

describe('the output module', () => {
  it('turns a sent order into a ticket per target, split by the routing rules', async () => {
    const bar = target('bar');
    const kitchen = target('kitchen');
    const { orders, events, published } = await start(
      [bar, kitchen],
      [
        { target: 'bar', job: 'order-ticket', category: 'Drinks' },
        { target: 'kitchen', job: 'order-ticket', category: 'food' },
      ],
    );

    orders.emit('orders.order.sent', sent);
    await events.idle();

    expect(bar.jobs).toHaveLength(1);
    expect(bar.jobs[0]).toMatchObject({
      type: 'order-ticket',
      table: { id: 't1', label: 'B1' },
      billId: 'b1',
      orderId: 'o1',
      lines: [{ itemId: 'beer', name: 'Beer', qty: 2, note: null, path: ['Drinks', 'Beer'] }],
    });
    expect(kitchen.jobs[0]!.lines).toEqual([
      {
        lineId: 'l-soup',
        itemId: 'soup',
        name: 'Soup',
        qty: 1,
        priceCents: 450,
        note: 'no onions',
        path: ['Food', 'Starters'],
      },
    ]);
    expect(bar.jobs[0]!.id).not.toBe(kitchen.jobs[0]!.id);
    expect(published).toEqual(['output.changed']);
  });

  it('turns a paid bill into a receipt with the total', async () => {
    const till = target('till', { accepts: ['receipt'] });
    const kitchen = target('kitchen', { accepts: ['order-ticket'] });
    const { orders, events } = await start([till, kitchen]);

    orders.emit('orders.bill.paid', paid);
    await events.idle();

    expect(kitchen.jobs).toEqual([]);
    expect(till.jobs[0]).toMatchObject({
      type: 'receipt',
      table: { label: 'B1' },
      billId: 'b1',
      totalCents: 1800,
      paidAt: '2026-11-30T12:00:00.000Z',
    });
    expect(till.jobs[0]!.lines.map((l) => l.name)).toEqual(['Beer', 'Soup', 'Old']);
    expect(till.jobs[0]!.orderId).toBeUndefined();
  });

  it('keeps the discounts of a bill on its receipt as lines of their own (#228)', async () => {
    const till = target('till', { accepts: ['receipt'] });
    const { orders, events } = await start([till]);
    const discount = {
      id: 'd1',
      orderId: 'od',
      itemId: 'discount',
      name: 'Staff',
      priceCents: -300,
      qty: 1,
      note: null,
      kind: 'discount' as const,
      reason: 'Staff',
    };

    orders.emit('orders.bill.paid', {
      ...paid,
      totalCents: 1500,
      lines: [...paid.lines, discount],
    });
    await events.idle();

    const lines = till.jobs[0]!.lines;
    expect(lines.at(-1)).toMatchObject({
      itemId: 'discount',
      name: 'Staff',
      priceCents: -300,
      kind: 'discount',
      path: [],
    });
    expect(lines.slice(0, -1).every((line) => line.kind === undefined)).toBe(true);
  });

  it('prints a receipt for a noted bill too, with who pays later', async () => {
    const till = target('till', { accepts: ['receipt'] });
    const { orders, events } = await start([till]);

    const { paidAt: _paidAt, paidBy: _paidBy, ...closed } = paid;
    orders.emit('orders.bill.noted', {
      ...closed,
      name: 'Fire brigade',
      notedAt: '2026-11-30T12:00:00.000Z',
      notedBy: 'u1',
    });
    await events.idle();

    expect(till.jobs[0]).toMatchObject({
      type: 'receipt',
      billId: 'b1',
      totalCents: 1800,
      payer: 'Fire brigade',
    });
    expect(till.jobs[0]!.paidAt).toBeUndefined();
  });

  it('keeps going when a target fails, logs it and lists it for the admins', async () => {
    const broken = target('bar', { fail: 'printer offline' });
    const kitchen = target('kitchen');
    const { orders, events, get, warnings } = await start([broken, kitchen]);

    orders.emit('orders.order.sent', sent);
    await events.idle();

    expect(kitchen.jobs).toHaveLength(1);
    expect(warnings).toEqual(['order-ticket for table B1 to "bar" failed: printer offline']);
    const answer = await get('/deliveries');
    expect(answer.status).toBe(200);
    const byTarget = Object.fromEntries(
      answer.body.deliveries.map((d: { target: string }) => [d.target, d]),
    );
    expect(byTarget.bar).toMatchObject({
      type: 'order-ticket',
      tableLabel: 'B1',
      lineCount: 3,
      status: 'failed',
      error: 'printer offline',
    });
    expect(byTarget.kitchen).toMatchObject({ status: 'sent' });
  });

  it('does nothing without targets', async () => {
    const { orders, events, get, published } = await start([]);
    orders.emit('orders.order.sent', sent);
    await events.idle();
    expect((await get('/deliveries')).body).toEqual({ deliveries: [] });
    expect(published).toEqual([]);
  });

  it('also takes the targets of a source (several printers), as they are when the job comes', async () => {
    const display = target('display');
    const bar = target('bar');
    const kitchen = target('kitchen');
    let printers: OutputTarget[] = [bar];
    const source: OutputTargetSource = { targets: async () => printers };
    const { orders, events, get } = await start(
      [display],
      [
        { target: 'bar', job: 'order-ticket', category: 'Drinks' },
        { target: 'kitchen', job: 'order-ticket', category: 'Food' },
      ],
      [source],
    );

    orders.emit('orders.order.sent', sent);
    await events.idle();
    expect(bar.jobs.map((job) => job.lines.map((line) => line.name))).toEqual([['Beer']]);

    printers = [bar, kitchen]; // a printer added on the settings page: no restart needed
    orders.emit('orders.order.sent', sent);
    await events.idle();
    expect(bar.jobs).toHaveLength(2);
    expect(kitchen.jobs.map((job) => job.lines.map((line) => line.name))).toEqual([['Soup']]);
    expect(display.jobs).toEqual([]); // rules exist, none for it
    expect((await get('/targets')).body.targets.map((t: { id: string }) => t.id)).toEqual([
      'display',
      'bar',
      'kitchen',
    ]);
  });

  it('lists the targets for admins only', async () => {
    const { get } = await start([target('bar', { accepts: ['order-ticket'] })]);

    expect((await get('/targets')).body).toEqual({
      targets: [{ id: 'bar', kind: 'printer', accepts: ['order-ticket'] }],
    });
    expect((await get('/targets', 'waiter')).status).toBe(403);
    expect((await get('/deliveries', 'waiter')).status).toBe(403);
  });
});

describe('when a receipt is printed (#243)', () => {
  const noted = {
    id: 'b2',
    tableId: 't1',
    totalCents: 900,
    name: 'Fire brigade',
    notedAt: '2026-11-30T12:00:00.000Z',
    notedBy: '2',
    lines: sent.lines,
  };

  async function run(settings: Record<string, unknown>, rules: OutputRule[] = []) {
    const bar = target('bar');
    const till = target('till');
    const { orders, events } = await start([bar, till], rules, [], settings);
    orders.emit('orders.order.sent', sent);
    orders.emit('orders.bill.paid', paid);
    orders.emit('orders.bill.noted', noted);
    await events.idle();
    const count = (jobs: OutputJob[], type: string, bill = 'b1') =>
      jobs.filter((job) => job.type === type && job.billId === bill).length;
    return { bar, till, count };
  }

  it('prints one for paying and one for noting by default', async () => {
    const { till, count } = await run({});

    expect(count(till.jobs, 'receipt')).toBe(1);
    expect(count(till.jobs, 'receipt', 'b2')).toBe(1);
    expect(count(till.jobs, 'order-ticket')).toBe(1);
  });

  it('prints none for paying when receiptOnPay is off; tickets and notes stay', async () => {
    const { till, count } = await run({ receiptOnPay: false });

    expect(count(till.jobs, 'receipt')).toBe(0);
    expect(count(till.jobs, 'receipt', 'b2')).toBe(1);
    expect(count(till.jobs, 'order-ticket')).toBe(1);
  });

  it('prints none for noting when receiptOnNote is off', async () => {
    const { till, count } = await run({ receiptOnNote: false });

    expect(count(till.jobs, 'receipt')).toBe(1);
    expect(count(till.jobs, 'receipt', 'b2')).toBe(0);
  });

  it('prints the copies of a receipt, never of a ticket, and only where the rules say', async () => {
    const rules: OutputRule[] = [
      { target: 'till', job: 'receipt' },
      { target: 'bar', job: 'order-ticket' },
    ];
    const { bar, till, count } = await run({ receiptCopies: 3 }, rules);

    expect(count(till.jobs, 'receipt')).toBe(3);
    expect(count(till.jobs, 'receipt', 'b2')).toBe(3);
    expect(count(bar.jobs, 'order-ticket')).toBe(1);
    expect(count(bar.jobs, 'receipt')).toBe(0);
    expect(new Set(till.jobs.map((job) => job.id)).size).toBe(till.jobs.length);
  });
});

describe('printing a closing report (#230)', () => {
  const closing = { id: 'c1', number: 12, to: '2026-11-30T22:00:00.000Z' };
  const printer = (id: string) =>
    target(id, { accepts: ['order-ticket', 'receipt', 'closing-report'] });

  async function print(rules: OutputRule[]) {
    const bar = printer('bar');
    const till = printer('till');
    const screen = target('screen', { accepts: ['order-ticket'] });
    const app = await start([bar, till, screen], rules);
    app.events.scoped('till').emit('till.report.requested', closing as never);
    await app.events.idle();
    return { bar, till, screen, app };
  }

  it('goes to every printer that accepts it, also with rules for other jobs', async () => {
    const { bar, till, screen, app } = await print([{ target: 'bar', job: 'order-ticket' }]);

    expect(bar.jobs).toHaveLength(1);
    expect(till.jobs[0]).toMatchObject({ type: 'closing-report', closing, lines: [] });
    expect(screen.jobs).toEqual([]);
    const deliveries = (await app.get('/deliveries')).body.deliveries;
    expect(deliveries[0]).toMatchObject({ type: 'closing-report', tableLabel: '#12' });
  });

  it('goes only where a rule for closing reports sends it', async () => {
    const { bar, till } = await print([{ target: 'till', job: 'closing-report' }]);

    expect(till.jobs).toHaveLength(1);
    expect(bar.jobs).toEqual([]);
  });
});
