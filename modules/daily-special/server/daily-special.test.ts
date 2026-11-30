import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import type { AuthProvider, AuthUser } from '@mcrs/shared';
import dailySpecial from './index';

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

const waiter: AuthUser = { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] };
/** Stands in for the auth module: the header X-Test-User says who calls. */
const auth: AuthProvider = {
  user: (request) =>
    (request as { header(n: string): string | undefined }).header('x-test-user') ? waiter : null,
};

/** The module alone on a real HTTP server, with `values` as its global settings. */
async function start(values: Record<string, unknown>) {
  const http = createHttpApp({ log: createLogger('test', silent), auth: () => auth });
  const context = {
    id: 'daily-special',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('daily-special'),
    modules: [],
    capabilities: { get: () => ({ get: async () => values }), tryGet: () => undefined },
  } as unknown as ModuleContext;
  await dailySpecial.register(context);
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/daily-special/today`;
  return (user?: string) => fetch(url, { headers: user ? { 'x-test-user': user } : {} });
}

describe('the daily special', () => {
  it('tells logged-in users the dish and price the admin set', async () => {
    const get = await start({ dish: ' Schnitzel ', priceCents: 1290 });
    const answer = await get('bert');
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ special: { dish: 'Schnitzel', priceCents: 1290 } });
  });

  it('has no special while no dish is set', async () => {
    const get = await start({ dish: '', priceCents: 0 });
    expect(await (await get('bert')).json()).toEqual({ special: null });
  });

  it('is only for logged-in users', async () => {
    const get = await start({ dish: 'Soup', priceCents: 550 });
    expect((await get()).status).toBe(401);
  });
});
