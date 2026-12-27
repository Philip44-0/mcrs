import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HookRegistry, createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import type {
  AuthProvider,
  AuthUser,
  ClosingFiguresProvider,
  ClosingRevenue,
  OrdersProvider,
  PaidBillLine,
  PaidBillSummary,
} from '@mcrs/shared';
import reports from './index';
import { buildReport, toCsv } from './report';

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

const line = (itemId: string, name: string, qty: number, priceCents: number, sentBy: string) =>
  ({
    id: `${itemId}-${qty}-${sentBy}`,
    orderId: 'o',
    itemId,
    name,
    priceCents,
    qty,
    note: null,
    sentBy,
    sentAt: '2026-11-29T20:00:00.000Z',
  }) satisfies PaidBillLine;

const bill = (
  id: string,
  tableId: string,
  tableLabel: string | null,
  paidAt: string,
  lines: PaidBillLine[],
): PaidBillSummary => ({
  id,
  tableId,
  tableLabel,
  paidAt,
  paidBy: 'u1',
  totalCents: lines.reduce((sum, l) => sum + l.qty * l.priceCents, 0),
  lines,
});

const BILLS = [
  // 23:30 in Berlin on the 29th (UTC 22:30)
  bill('b1', 't1', 'B1', '2026-11-29T22:30:00.000Z', [
    line('cola', 'Cola', 2, 350, 'u1'),
    line('soup', 'Soup', 1, 550, 'u2'),
  ]),
  // 00:30 in Berlin on the 30th (UTC 23:30 on the 29th)
  bill('b2', 't2', null, '2026-11-29T23:30:00.000Z', [
    line('cola', 'Cola', 1, 350, 'u2'),
    line('gone', 'Old special', 1, 900, 'u9'),
  ]),
];
const categories: Record<string, string> = { cola: 'Drinks', soup: 'Food' };
const names: Record<string, string> = { u1: 'Anna', u2: 'Bert' };
const options = {
  from: '2026-11-28T23:00:00.000Z',
  to: '2026-11-30T23:00:00.000Z',
  timeZone: 'Europe/Berlin',
  categoryOf: (id: string) => categories[id] ?? null,
  userName: (id: string) => names[id] ?? null,
};
const brief = (
  rows: Array<{
    key: string;
    name: string | null;
    pieces: number;
    bills: number;
    revenueCents: number;
  }>,
) => rows.map((r) => [r.name, r.pieces, r.bills, r.revenueCents]);

describe('a report', () => {
  it('adds up revenue per day (in the time zone), item, category, waiter and table', () => {
    const report = buildReport(BILLS, options);

    expect(report).toMatchObject({ bills: 2, pieces: 5, revenueCents: 2500 });
    expect(brief(report.days)).toEqual([
      ['2026-11-29', 3, 1, 1250],
      ['2026-11-30', 2, 1, 1250],
    ]);
    expect(brief(report.items)).toEqual([
      ['Cola', 3, 2, 1050],
      ['Old special', 1, 1, 900],
      ['Soup', 1, 1, 550],
    ]);
    expect(brief(report.categories)).toEqual([
      ['Drinks', 3, 2, 1050],
      [null, 1, 1, 900],
      ['Food', 1, 1, 550],
    ]);
    expect(brief(report.waiters)).toEqual([
      ['Bert', 2, 2, 900],
      [null, 1, 1, 900],
      ['Anna', 2, 1, 700],
    ]);
    expect(report.waiters.map((w) => w.key)).toEqual(['u2', 'u9', 'u1']);
    expect(brief(report.tables)).toEqual([
      ['B1', 3, 1, 1250],
      [null, 2, 1, 1250],
    ]);
  });

  it('is empty without bills', () => {
    const report = buildReport([], options);
    expect(report).toMatchObject({ bills: 0, pieces: 0, revenueCents: 0, days: [], items: [] });
  });

  it('exports as CSV with a total row, quoting where needed', () => {
    const csv = toCsv(
      buildReport(
        [
          bill('b1', 't1', 'Terrace, left', '2026-11-29T12:00:00.000Z', [
            line('x', 'Wine "Red"', 1, 1250, 'u1'),
          ]),
        ],
        options,
      ),
    );
    const rows = csv.replace('﻿', '').trimEnd().split('\r\n');

    expect(csv.startsWith('﻿')).toBe(true);
    expect(rows[0]).toBe('group,key,name,pieces,bills,revenue');
    expect(rows[1]).toBe('total,,,1,1,12.50');
    expect(rows).toContain('items,x,"Wine ""Red""",1,1,12.50');
    expect(rows).toContain('tables,t1,"Terrace, left",1,1,12.50');
    expect(rows).toContain('days,2026-11-29,2026-11-29,1,1,12.50');
    const formula = toCsv(
      buildReport(
        [bill('b1', 't1', '=1+2', '2026-11-29T12:00:00.000Z', [line('x', 'X', 1, 100, 'u1')])],
        options,
      ),
    );
    expect(formula).toContain("tables,t1,'=1+2,1,1,1.00");
  });
});

const noted = (name: string, totalCents: number) => ({
  id: `n-${name}-${totalCents}`,
  tableId: 't1',
  tableLabel: 'B1',
  name,
  totalCents,
  notedAt: '2026-11-29T12:00:00.000Z',
});

describe('noted bills in a report (#179)', () => {
  it('lists them per name beside the revenue, highest first, also in the CSV', () => {
    const report = buildReport([], options, [
      noted('Anna', 100),
      noted('Fire brigade', 700),
      noted('Anna', 250),
    ]);
    expect(report.revenueCents).toBe(0);
    expect(report.noted).toEqual([
      { name: 'Fire brigade', bills: 1, totalCents: 700 },
      { name: 'Anna', bills: 2, totalCents: 350 },
    ]);
    expect(toCsv(report)).toContain('noted,Anna,Anna,,2,3.50');
  });

  it('counts a bill that was paid later as revenue, but for no waiter', () => {
    const settled = bill('b9', 't1', 'B1', '2026-11-29T12:00:00.000Z', [
      line('x', 'X', 2, 100, 'u1'),
    ]);
    const report = buildReport([{ ...settled, payer: 'Anna' }], options);
    expect(report.revenueCents).toBe(200);
    expect(report.items).toHaveLength(1);
    expect(report.waiters).toEqual([]);
  });
});

const users: Record<string, AuthUser> = {
  admin: { id: 'u1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: 'u2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
};
const TOKEN = 't'.repeat(43);

async function start() {
  const provided = new Map<string, unknown>();
  const auth: AuthProvider = {
    user: (request) =>
      users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
    findUser: async (id) => Object.values(users).find((user) => user.id === id) ?? null,
  };
  const asked: Array<{ from: string; to: string }> = [];
  const orders: Pick<OrdersProvider, 'listPaidBills' | 'listNotedBills'> = {
    listNotedBills: async () => [noted('Fire brigade', 700)],
    listPaidBills: async (range) => {
      asked.push(range);
      return BILLS;
    },
  };
  const capabilities: Record<string, unknown> = {
    'auth@1': auth,
    'orders@1': orders,
    'catalog@1': {
      getOrderable: async (id: string) =>
        categories[id] ? { id, path: [categories[id], 'Sub'] } : null,
    },
  };
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const context = {
    id: 'reports',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('reports'),
    hooks: new HookRegistry(createLogger('test', silent)).scoped('reports'),
    modules: [],
    capabilities: {
      get: (name: string) => capabilities[name],
      tryGet: () => undefined,
      provide: (name: string, value: unknown) => void provided.set(name, value),
    },
  } as unknown as ModuleContext;
  await reports.register(context);
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/reports`;
  const get = (path: string, as = 'admin') =>
    fetch(`${base}${path}`, {
      headers: { 'x-test-user': as, cookie: `mcrs_csrf=${TOKEN}`, 'x-csrf-token': TOKEN },
    });
  return { get, asked, provided };
}

const range = `from=${options.from}&to=${options.to}&tz=Europe/Berlin`;

describe('the reports routes', () => {
  it('answer admins with the report of the range', async () => {
    const { get, asked } = await start();
    const response = await get(`/summary?${range}`);

    expect(response.status).toBe(200);
    const { report } = await response.json();
    expect(asked).toEqual([{ from: options.from, to: options.to }]);
    expect(report.timeZone).toBe('Europe/Berlin');
    expect(report.revenueCents).toBe(2500);
    expect(report.waiters[0]).toMatchObject({ key: 'u2', name: 'Bert' });
    expect(report.categories[0]).toMatchObject({ name: 'Drinks' });
    expect(report.noted).toEqual([{ name: 'Fire brigade', bills: 1, totalCents: 700 }]);
  });

  it('export the report as a JSON or CSV file', async () => {
    const { get } = await start();

    const json = await get(`/export?${range}&format=json`);
    expect(json.headers.get('content-disposition')).toMatch(/mcrs-report-2026-11-29\.json/);
    expect((await json.json()).bills).toBe(2);

    const csv = await get(`/export?${range}&format=csv`);
    expect(csv.headers.get('content-type')).toMatch(/^text\/csv/);
    expect(csv.headers.get('content-disposition')).toMatch(/mcrs-report-2026-11-29\.csv/);
    expect(await csv.text()).toContain('total,,,5,2,25.00');
  });

  it('are for admins, and check the range', async () => {
    const { get } = await start();
    expect((await get(`/summary?${range}`, 'waiter')).status).toBe(403);

    const bad = async (query: string) => {
      const response = await get(`/summary?${query}`);
      return [response.status, (await response.json()).error.code];
    };
    const invalid = [400, 'reports.invalidRange'];
    expect(await bad('from=x&to=y')).toEqual(invalid);
    expect(await bad(`from=${options.to}&to=${options.from}`)).toEqual(invalid);
    expect(await bad('from=2024-01-01T00:00:00Z&to=2026-01-01T00:00:00Z')).toEqual(invalid);
    expect(await bad(`${range}x`)).toEqual(invalid); // tz Europe/Berlinx
  });
});

describe('tips (#188)', () => {
  const options = {
    from: '2026-11-29T00:00:00.000Z',
    to: '2026-12-01T00:00:00.000Z',
    timeZone: 'UTC',
    categoryOf: () => null,
    userName: (id: string) => (id === 'u1' ? 'Anna' : 'Bert'),
  };
  const tipped = (id: string, paidBy: string, tipCents?: number): PaidBillSummary => ({
    ...bill(id, 't1', 'B1', '2026-11-30T10:00:00.000Z', [line('cola', 'Cola', 1, 350, 'u1')]),
    paidBy,
    ...(tipCents ? { tipCents } : {}),
  });

  it('are summed per waiter who took the payment, and are no revenue', () => {
    const report = buildReport(
      [
        tipped('b1', 'u1', 50),
        tipped('b2', 'u2', 300),
        tipped('b3', 'u1', 100),
        tipped('b4', 'u2'),
      ],
      options,
    );

    expect(report.revenueCents).toBe(1400);
    expect(report.tips).toEqual({
      totalCents: 450,
      waiters: [
        { key: 'u2', name: 'Bert', tipCents: 300 },
        { key: 'u1', name: 'Anna', tipCents: 150 },
      ],
    });
    const csv = toCsv(report);
    expect(csv).toContain('tip-total,,,,,4.50');
    expect(csv).toContain('tip,u2,Bert,,,3.00');
  });
});

describe('discounts (#228)', () => {
  const options = {
    from: '2026-11-29T00:00:00.000Z',
    to: '2026-12-01T00:00:00.000Z',
    timeZone: 'UTC',
    categoryOf: (itemId: string) => (itemId === 'schnitzel' ? 'Food' : null),
    userName: (id: string) => (id === 'u1' ? 'Anna' : 'Bert'),
  };
  const discount = (id: string, reason: string, cents: number, sentBy = 'u1'): PaidBillLine => ({
    id,
    orderId: 'od',
    itemId: 'discount',
    name: reason,
    priceCents: -cents,
    qty: 1,
    note: null,
    kind: 'discount',
    reason,
    sentBy,
    sentAt: '2026-11-29T20:00:00.000Z',
  });
  const party = (): PaidBillSummary[] => [
    bill('b1', 't1', 'B1', '2026-11-30T10:00:00.000Z', [
      line('schnitzel', 'Schnitzel', 2, 900, 'u1'), // 1800
      discount('d1', 'Staff', 300),
    ]),
    bill('b2', 't2', 'B2', '2026-11-30T11:00:00.000Z', [
      line('schnitzel', 'Schnitzel', 1, 900, 'u2'),
      discount('d2', 'Staff', 100, 'u2'),
      discount('d3', 'Helper', 200, 'u2'),
    ]),
  ];

  it('are taken off the revenue of the totals, the days, the waiters and the tables', () => {
    const report = buildReport(party(), options);

    expect(report.revenueCents).toBe(2700 - 600);
    expect(report.pieces).toBe(3); // a discount is no piece
    expect(report.days[0]).toMatchObject({ pieces: 3, bills: 2, revenueCents: 2100 });
    expect(report.waiters.map((r) => [r.name, r.revenueCents, r.pieces])).toEqual([
      ['Anna', 1500, 2],
      ['Bert', 600, 1],
    ]);
    expect(report.tables.map((r) => [r.name, r.revenueCents])).toEqual([
      ['B1', 1500],
      ['B2', 600],
    ]);
  });

  it('do not appear as items or categories, which show the revenue before discounts', () => {
    const report = buildReport(party(), options);

    expect(report.items.map((r) => [r.name, r.pieces, r.revenueCents])).toEqual([
      ['Schnitzel', 3, 2700],
    ]);
    expect(report.categories.map((r) => [r.name, r.revenueCents])).toEqual([['Food', 2700]]);
  });

  it('are summed apart, per reason, highest first', () => {
    const report = buildReport(party(), options);

    expect(report.discounts).toEqual({
      totalCents: 600,
      reasons: [
        { reason: 'Staff', count: 2, cents: 400 },
        { reason: 'Helper', count: 1, cents: 200 },
      ],
    });
    const csv = toCsv(report);
    expect(csv).toContain('discount-total,,,,,6.00');
    expect(csv).toContain('discount,Staff,Staff,,2,4.00');
    expect(csv).toContain('discount,Helper,Helper,,1,2.00');
  });

  it('are an empty figure when there were none', () => {
    const report = buildReport([tippedBill()], options);

    expect(report.discounts).toEqual({ totalCents: 0, reasons: [] });
    expect(toCsv(report)).not.toContain('discount');
  });

  function tippedBill(): PaidBillSummary {
    return bill('b9', 't1', 'B1', '2026-11-30T10:00:00.000Z', [line('cola', 'Cola', 1, 350, 'u1')]);
  }
});

describe('the time zone setting (#244)', () => {
  const save = async (values: Record<string, unknown>, moduleId = 'reports') => {
    const hooks = new HookRegistry(createLogger('test', silent));
    reports.register({
      id: 'reports',
      routes: { add() {} },
      hooks: hooks.scoped('reports'),
      capabilities: { get: () => ({}), tryGet: () => undefined, provide() {} },
    } as unknown as ModuleContext);
    await hooks.scoped('settings').runGuards('settings.values.saving', { moduleId, values }, {});
  };

  it('takes a zone the platform knows, or none', async () => {
    await expect(save({ timeZone: 'Europe/Vienna' })).resolves.toBeUndefined();
    await expect(save({ timeZone: '' })).resolves.toBeUndefined();
    await expect(save({})).resolves.toBeUndefined();
  });

  it('refuses one it does not know, for this module only', async () => {
    await expect(save({ timeZone: 'Mars/Olympus' })).rejects.toMatchObject({
      code: 'reports.timeZone.invalid',
    });
    await expect(save({ timeZone: 'Mars/Olympus' }, 'other')).resolves.toBeUndefined();
  });
});

describe('the figures of a closing (#230)', () => {
  it('are the sales of its period, per category and per who took the payment', async () => {
    const { provided } = await start();
    const provider = provided.get('till.figures@1') as ClosingFiguresProvider;

    const figures = (await provider.figures({
      from: null,
      to: '2027-01-01T00:00:00.000Z',
    })) as ClosingRevenue;

    expect(provider.id).toBe('reports');
    expect(figures).toMatchObject({ bills: 2, pieces: 5, revenueCents: 2500, notedCents: 700 });
    expect(figures.categories).toEqual([
      { name: 'Drinks', cents: 1050 },
      { name: null, cents: 900 },
      { name: 'Food', cents: 550 },
    ]);
    expect(figures.takers).toEqual([{ name: 'Anna', cents: 2500 }]);
  });
});
