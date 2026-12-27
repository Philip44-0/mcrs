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
import {
  Reject,
  type AuthProvider,
  type AuthUser,
  type BackupProvider,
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
async function start(backup?: BackupProvider, settings?: Record<string, unknown>) {
  const storage = createMemoryStorage();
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
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  };
  return { call, hooks, events, closed, published };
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
