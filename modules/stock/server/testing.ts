import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EventBus,
  HookRegistry,
  createHttpApp,
  createLogger,
  type ModuleContext,
} from '@mcrs/core-server';
import type {
  AuthProvider,
  AuthUser,
  Orderable,
  StockProvider,
  StorageProvider,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import stock from './index';

/** For the tests: a real HTTP server with only the stock module, and stand-ins for auth and catalog. */

const servers: Server[] = [];
const silent = { debug() {}, info() {}, warn() {}, error() {} };

export async function stopAll(): Promise<void> {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
}

const users: Record<string, AuthUser> = {
  admin: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
};
/** The user is named in the header X-Test-User. */
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};

const TOKEN = 't'.repeat(43);

export interface Answer {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * `items` stands in for the catalog (`catalog@1`, `getOrderable`); `settings` is what `settings@1`
 * gives for the stock module (without it there is no settings module).
 */
export async function startStock(
  items: Orderable[],
  storage: StorageProvider = createMemoryStorage(),
  settings?: Record<string, unknown>,
) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const events = new EventBus(log);
  const hooks = new HookRegistry(log);
  let provider: StockProvider | undefined;
  const capabilities: Record<string, unknown> = {
    'storage@1': storage,
    'catalog@1': {
      getOrderable: async (id: string) => items.find((item) => item.id === id) ?? null,
    },
    ...(settings === undefined
      ? {}
      : { 'settings@1': { get: async (id: string) => (id === 'stock' ? settings : null) } }),
  };
  /** What the module pushed through live@1 (spec 10). */
  const published: Array<{ topic: string; payload: unknown }> = [];
  const live = {
    publish: (topic: string, payload: unknown = null) => void published.push({ topic, payload }),
  };
  const context = {
    id: 'stock',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('stock'),
    events: events.scoped('stock'),
    hooks: hooks.scoped('stock'),
    modules: [],
    capabilities: {
      get: (name: string) => capabilities[name],
      tryGet: (name: string) => (name === 'live@1' ? live : capabilities[name]),
      provide: (name: string, implementation: StockProvider) => {
        if (name !== 'export.section@1') provider = implementation; // not the export section
      },
    },
  } as unknown as ModuleContext;
  await stock.register(context);
  await storage.migrate();
  await stock.start?.(context);
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/stock`;

  async function call(method: string, path: string, as?: string, body?: unknown): Promise<Answer> {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(as === undefined ? {} : { 'x-test-user': as }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        cookie: `mcrs_csrf=${TOKEN}`,
        'x-csrf-token': TOKEN,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  }

  return { call, storage, events, hooks, published, provider: () => provider! };
}
