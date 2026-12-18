import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EventBus,
  HookRegistry,
  createHttpApp,
  createLogger,
  type ModuleContext,
} from '@mcrs/core-server';
import type { AuthProvider, AuthUser, Orderable, StorageProvider, TableInfo } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import orders from './index';

/** For the tests: a real HTTP server with only the orders module, and stand-ins for auth and tables. */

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
  display: { id: '3', username: 'dora', displayName: 'Dora', roles: ['display'] },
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
 * `tables` stands in for the tables module (`tables@1`), in its order; `items` for the catalog
 * (`catalog@1`, `getOrderable`). The arrays can be changed while the test runs.
 */
export async function startOrders(
  tables: TableInfo[],
  storage: StorageProvider = createMemoryStorage(),
  items: Orderable[] = [],
  /** More capabilities, for example `features@1`. */
  extra: Record<string, unknown> = {},
) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const events = new EventBus(log);
  const hooks = new HookRegistry(log);
  /** How the orders module asked `tables@1`, for tests that care (a real storage waits for open transactions). */
  const seen = { listTables: 0, getTableInTransaction: 0 };
  const capabilities: Record<string, unknown> = {
    'storage@1': storage,
    'tables@1': {
      listTables: async () => {
        seen.listTables++;
        return tables;
      },
      getTable: async (id: string, tx?: unknown) => {
        if (tx !== undefined) seen.getTableInTransaction++;
        return tables.find((t) => t.id === id) ?? null;
      },
    },
    'catalog@1': {
      getOrderable: async (id: string) => items.find((item) => item.id === id) ?? null,
    },
    ...extra,
  };
  const provided = new Map<string, unknown>();
  const context = {
    id: 'orders',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('orders'),
    events: events.scoped('orders'),
    hooks: hooks.scoped('orders'),
    modules: [],
    capabilities: {
      get: (name: string) => capabilities[name],
      tryGet: (name: string) => capabilities[name],
      provide: (name: string, value: unknown) => void provided.set(name, value),
    },
  } as unknown as ModuleContext;
  await orders.register(context);
  await storage.migrate();
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/orders`;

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

  return { call, storage, events, hooks, provided, seen };
}
