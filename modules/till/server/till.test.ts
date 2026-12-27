import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EventBus,
  HookRegistry,
  createHttpApp,
  createLogger,
  type ModuleContext,
} from '@mcrs/core-server';
import {
  Reject,
  type AuthProvider,
  type AuthUser,
  type BackupProvider,
  type BaseRecord,
  type ClosingFiguresProvider,
  type StorageProvider,
  type TillClosing,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import till from './index';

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
const TOKEN = 't'.repeat(43);

/** `backup` stands in for `backup@1` (left out: the storage cannot back up). */
async function start(
  backup?: BackupProvider,
  settings?: Record<string, unknown>,
  figures: ClosingFiguresProvider[] = [],
  storage: StorageProvider = createMemoryStorage(),
) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const events = new EventBus(log);
  const hooks = new HookRegistry(log);
  const closed: TillClosing[] = [];
  events.on('till.closed', (closing) => void closed.push(closing as TillClosing));
  const published: string[] = [];
  const optional: Record<string, unknown> = {
    'backup@1': backup,
    'settings@1': settings && { get: async () => settings },
    'live@1': { publish: (topic: string) => void published.push(topic) },
  };
  const context = {
    id: 'till',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('till'),
    events: events.scoped('till'),
    hooks: hooks.scoped('till'),
    modules: [],
    capabilities: {
      get: (name: string) => (name === 'storage@1' ? storage : undefined),
      tryGet: (name: string) => optional[name],
      getAll: (name: string) => (name === 'till.figures@1' ? figures : []),
    },
  } as unknown as ModuleContext;
  await till.register(context);
  await storage.migrate();
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/till`;
  const call = async (method: string, path: string, as = 'admin', body?: unknown) => {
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
    const json = response.headers.get('content-type')?.includes('application/json');
    return {
      status: response.status,
      body: text === '' ? null : json ? JSON.parse(text) : text,
      headers: response.headers,
    };
  };
  return { call, hooks, events, closed, published, context, storage };
}

/** A backup that counts its copies; `fail` makes it fail. */
function fakeBackup(fail = false) {
  const made: string[] = [];
  const backup: BackupProvider = {
    backUp: async () => {
      if (fail) throw new Error('disk full');
      const file = `mcrs-copy-${made.length + 1}.db`;
      made.push(file);
      return { file };
    },
  };
  return { backup, made };
}

describe('closing the till', () => {
  it('backs up first, records the period and announces it after the commit', async () => {
    const { backup, made } = fakeBackup();
    const { call, events, closed, published } = await start(backup);

    const first = await call('POST', '/closings', 'admin', {});
    expect(first.status).toBe(201);
    expect(made).toEqual(['mcrs-copy-1.db']);
    expect(first.body.closing).toMatchObject({
      from: null,
      closedBy: { id: '1', name: 'Anna' },
      openBills: 0,
      backup: 'mcrs-copy-1.db',
    });
    expect(first.body.closing.to).toMatch(/^\d{4}-\d\d-\d\dT/);

    const second = await call('POST', '/closings', 'admin', {});
    expect(second.body.closing.from).toBe(first.body.closing.to); // the next period starts there

    await events.idle();
    expect(closed.map((closing) => closing.id)).toEqual([
      first.body.closing.id,
      second.body.closing.id,
    ]);
    expect(published).toEqual(['till.changed', 'till.changed']);

    const list = await call('GET', '/closings');
    expect(list.status).toBe(200);
    expect(list.body.closings.map((closing: TillClosing) => closing.id)).toEqual([
      second.body.closing.id,
      first.body.closing.id,
    ]); // newest first
    expect(list.body.since).toBe(second.body.closing.to);
  });

  it('gives the guards the period, and keeps the figures they add with the closing', async () => {
    const { call, hooks } = await start();
    const periods: Array<{ from: string | null; to: string }> = [];
    hooks.scoped('cancellations').guard('till.closing', async (check) => {
      periods.push({ ...check.period });
      check.figures['cancellations'] = { count: periods.length, cents: 350 };
    });

    const first = await call('POST', '/closings', 'admin', {});
    const second = await call('POST', '/closings', 'admin', {});

    // The check and the closing itself see the same period; the second starts where the first ended.
    expect(periods[0]).toEqual({ from: null, to: periods[1]!.to });
    expect(periods[1]!.to).toBe(first.body.closing.to);
    expect(periods[3]).toEqual({ from: first.body.closing.to, to: second.body.closing.to });
    expect(first.body.closing.figures).toEqual({ cancellations: { count: 2, cents: 350 } });
    const list = await call('GET', '/closings');
    expect(list.body.closings[0].figures).toEqual({ cancellations: { count: 4, cents: 350 } });
  });

  it('keeps no figures when no module adds any', async () => {
    const { call } = await start();
    expect((await call('POST', '/closings', 'admin', {})).body.closing.figures).toEqual({});
  });

  it('says when the period started: never closed yet is null', async () => {
    const { call } = await start();
    expect((await call('GET', '/closings')).body).toMatchObject({ closings: [], since: null });
  });

  it('refuses with the reason of a guard (open bills), and closes anyway when forced', async () => {
    const { backup, made } = fakeBackup();
    const { call, hooks, events, closed } = await start(backup);
    hooks.scoped('orders').guard('till.closing', async (check) => {
      check.openBills.count = 2;
      if (!check.force) throw new Reject('orders.openBills', { count: 2, tables: ['B1', 'B2'] });
    });

    const refused = await call('POST', '/closings', 'admin', {});
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'orders.openBills',
      details: { count: 2, tables: ['B1', 'B2'] },
    });
    expect(made).toEqual([]); // no backup for a closing that does not happen
    expect((await call('GET', '/closings')).body.closings).toEqual([]);

    const forced = await call('POST', '/closings', 'admin', { force: true });
    expect(forced.status).toBe(201);
    expect(forced.body.closing.openBills).toBe(2);
    expect(made).toHaveLength(1);
    await events.idle();
    expect(closed).toHaveLength(1);
  });

  it('does not close when the backup fails', async () => {
    const { call, events, closed } = await start(fakeBackup(true).backup);
    const answer = await call('POST', '/closings', 'admin', {});
    expect(answer.status).toBe(502);
    expect(answer.body.error).toMatchObject({ code: 'till.backupFailed', message: 'disk full' });
    expect((await call('GET', '/closings')).body.closings).toEqual([]);
    await events.idle();
    expect(closed).toEqual([]);
  });

  it('closes without a backup when the storage cannot make one, and says so', async () => {
    const { call } = await start();
    const answer = await call('POST', '/closings', 'admin', {});
    expect(answer.status).toBe(201);
    expect(answer.body.closing.backup).toBeNull();
  });

  it('is for admins only, and checks the body', async () => {
    const { call } = await start();
    expect((await call('GET', '/closings', 'waiter')).status).toBe(403);
    expect((await call('POST', '/closings', 'waiter', {})).status).toBe(403);
    const bad = await call('POST', '/closings', 'admin', { force: 'yes' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('till.invalid');
  });
});

describe('the settings of closing the till (#248)', () => {
  it('allows forcing and backs up without settings', async () => {
    const { backup, made } = fakeBackup();
    const { call } = await start(backup);

    expect((await call('GET', '/closings')).body.allowForce).toBe(true);
    expect((await call('POST', '/closings', 'admin', { force: true })).status).toBe(201);
    expect(made).toHaveLength(1);
  });

  it('refuses to force when the admin does not allow it, and changes nothing', async () => {
    const { backup, made } = fakeBackup();
    const { call } = await start(backup, { allowForce: false });

    const refused = await call('POST', '/closings', 'admin', { force: true });

    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('till.forceNotAllowed');
    expect(made).toEqual([]);
    const list = await call('GET', '/closings');
    expect(list.body).toEqual({
      closings: [],
      since: null,
      allowForce: false,
      backupOnClose: true,
      autoBackup: { at: null, lastGood: null, lastError: null },
    });
    expect((await call('POST', '/closings', 'admin', {})).status).toBe(201);
  });

  it('closes without a backup when the admin switched it off', async () => {
    const { backup, made } = fakeBackup();
    const { call } = await start(backup, { backupOnClose: false });

    const answer = await call('POST', '/closings', 'admin', {});

    expect(answer.status).toBe(201);
    expect(answer.body.closing.backup).toBeNull();
    expect(made).toEqual([]);
  });
});

describe('the closing report (#230)', () => {
  const sales: ClosingFiguresProvider = {
    id: 'reports',
    figures: async (period) => ({ revenueCents: 100, from: period.from }),
  };

  it('numbers the closings 1, 2, 3, also when two admins close at once', async () => {
    const { call } = await start();

    await call('POST', '/closings', 'admin', {});
    await Promise.all([
      call('POST', '/closings', 'admin', {}),
      call('POST', '/closings', 'admin', {}),
    ]);
    await call('POST', '/closings', 'admin', {});

    const numbers = (await call('GET', '/closings')).body.closings.map(
      (closing: TillClosing) => closing.number,
    );
    expect(numbers).toEqual([...numbers].map((_n, i) => numbers.length - i));
  });

  it('keeps what till.figures providers say at the moment of closing', async () => {
    let revenue = 100;
    const changing: ClosingFiguresProvider = {
      id: 'reports',
      figures: async () => ({ revenueCents: revenue }),
    };
    const { call } = await start(undefined, undefined, [changing]);

    const first = await call('POST', '/closings', 'admin', {});
    revenue = 999;

    expect(first.body.closing.figures.reports).toEqual({ revenueCents: 100 });
    expect((await call('GET', '/closings')).body.closings[0].figures.reports.revenueCents).toBe(
      100,
    );
  });

  it('closes nothing when the figures cannot be made', async () => {
    const broken: ClosingFiguresProvider = {
      id: 'reports',
      figures: async () => {
        throw new Error('broken');
      },
    };
    const { call } = await start(undefined, undefined, [broken]);

    const answer = await call('POST', '/closings', 'admin', {});

    expect(answer.status).toBe(502);
    expect(answer.body.error.code).toBe('till.reportFailed');
    expect((await call('GET', '/closings')).body.closings).toEqual([]);
  });

  it('asks for a printout after closing and on request, unless switched off', async () => {
    for (const [settings, expected] of [
      [undefined, 2],
      [{ printReport: false }, 1],
    ] as const) {
      const { call, events } = await start(undefined, settings && { ...settings }, [sales]);
      const printed: TillClosing[] = [];
      events.on('till.report.requested', (closing) => void printed.push(closing as TillClosing));

      const { closing } = (await call('POST', '/closings', 'admin', {})).body;
      const again = await call('POST', `/closings/${closing.id}/print`, 'admin', {});
      await events.idle();

      expect(again.status).toBe(202);
      expect(printed).toHaveLength(expected);
      expect(printed.at(-1)!.number).toBe(1);
    }
  });

  it('exports the report as txt, csv and json, for admins', async () => {
    const { call } = await start(undefined, undefined, [sales]);
    const { closing } = (await call('POST', '/closings', 'admin', {})).body;
    const get = (format: string, as = 'admin') =>
      call('GET', `/closings/${closing.id}/report?format=${format}&lang=de`, as);

    const txt = await get('txt');
    expect(txt.body).toContain('Abschluss Nr. 1');
    expect(txt.headers.get('content-disposition')).toContain('mcrs-closing-1-');
    expect((await get('csv')).body).toContain('closing,number,1');
    expect((await get('json')).body.number).toBe(1);
    expect((await get('txt', 'waiter')).status).toBe(403);
    expect((await call('GET', '/closings/nope/report?format=txt')).status).toBe(404);
  });

  it('numbers the closings made before, in their order', async () => {
    const first = await start();
    const rows = first.storage.collection<BaseRecord & Record<string, unknown>>('till_closings');
    for (const to of ['2026-02-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'])
      await rows.insert({
        from: null,
        to,
        closedById: '1',
        closedByName: 'Anna',
        openBills: 0,
        backup: null,
        figures: {},
      });

    await till.start!(first.context);
    await till.stop!(first.context);

    const list = (await first.call('GET', '/closings')).body.closings as TillClosing[];
    expect(list.map((c) => [c.to.slice(0, 7), c.number])).toEqual([
      ['2026-02', 2],
      ['2026-01', 1],
    ]);
  });
});

describe('the automatic backup (#230)', () => {
  afterEach(() => vi.useRealTimers());
  const at = (text: string) => new Date(`2026-12-10T${text}:00`);

  async function running(now: Date, fail = { now: false }, settings = { autoBackupAt: '03:00' }) {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(now);
    const made: Array<{ automatic?: boolean }> = [];
    const pruned: number[] = [];
    const backup: BackupProvider = {
      backUp: async (options) => {
        if (fail.now) throw new Error('disk full');
        made.push(options ?? {});
        return { file: `auto-${made.length}.db` };
      },
      prune: async (keep) => {
        pruned.push(keep);
        return 0;
      },
    };
    const app = await start(backup, settings);
    const events: string[] = [];
    app.events.on('till.backup.done', () => void events.push('done'));
    app.events.on('till.backup.failed', () => void events.push('failed'));
    await till.start!(app.context);
    const pass = async (minutes: number) => {
      await vi.advanceTimersByTimeAsync(minutes * 60_000);
      await app.events.idle();
    };
    const status = async () => (await app.call('GET', '/closings')).body.autoBackup;
    const stop = () => till.stop!(app.context);
    return { ...app, made, pruned, seen: events, pass, status, stop };
  }

  it('catches up at the start, then runs once a day at the time, and keeps the last 30', async () => {
    const app = await running(at('12:00'));
    await app.pass(1);
    expect(app.made).toEqual([{ automatic: true }]);

    await app.pass(14 * 60); // 02:01 the next day
    expect(app.made).toHaveLength(1);
    await app.pass(60);
    expect(app.made).toHaveLength(2);
    expect(app.pruned).toEqual([30, 30]);
    expect(app.seen).toEqual(['done', 'done']);
    await app.stop();
  });

  it('says why it failed and when the last good one was, and tries again the next day', async () => {
    const fail = { now: false };
    const app = await running(at('02:00'), fail);
    await app.pass(1);
    const good = (await app.status()).lastGood;
    fail.now = true;

    await app.pass(90); // past 03:00
    expect(await app.status()).toEqual({ at: '03:00', lastGood: good, lastError: 'disk full' });
    await app.pass(30);
    expect(app.seen).toEqual(['done', 'failed']); // not again every minute

    fail.now = false;
    await app.pass(24 * 60);
    expect((await app.status()).lastError).toBeNull();
    await app.stop();
  });

  it('does nothing when it is off', async () => {
    const app = await running(at('12:00'), { now: false }, { autoBackupAt: '' });
    await app.pass(48 * 60);
    expect(app.made).toEqual([]);
    expect((await app.status()).at).toBeNull();
    await app.stop();
  });
});
