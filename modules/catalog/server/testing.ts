import { ApiError } from '@mcrs/shared';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EventBus,
  HookRegistry,
  createHttpApp,
  createLogger,
  type ModuleContext,
} from '@mcrs/core-server';
import type { AuthProvider, AuthUser, CatalogProvider, StorageProvider } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import catalog from './index';

/** For the tests: a real HTTP server with only the catalog module, and a stand-in for auth. */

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

export async function startCatalog(
  storage: StorageProvider = createMemoryStorage(),
  /** Features an admin switched off (`features@1`). */
  off: string[] = [],
) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const events = new EventBus(log);
  const hooks = new HookRegistry(log);
  let provider: CatalogProvider | undefined;
  /** What the module pushed through live@1 (spec 10). */
  const published: Array<{ topic: string; payload: unknown }> = [];
  const live = {
    publish: (topic: string, payload: unknown = null) => void published.push({ topic, payload }),
  };
  const context = {
    id: 'catalog',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('catalog'),
    events: events.scoped('catalog'),
    hooks: hooks.scoped('catalog'),
    modules: [],
    capabilities: {
      get: () => storage,
      tryGet: (name: string) =>
        name === 'live@1'
          ? live
          : name === 'features@1'
            ? {
                require: async (id: string) => {
                  if (off.includes(id))
                    throw new ApiError(403, 'features.off', 'Switched off.', { feature: id });
                },
              }
            : undefined,
      provide: (name: string, implementation: CatalogProvider) => {
        if (name !== 'export.section@1') provider = implementation; // not the export section
      },
    },
  } as unknown as ModuleContext;
  await catalog.register(context);
  await storage.migrate();
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/catalog`;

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

  /** Admin shortcuts that fail the test when the server refuses. */
  const admin = {
    async category(name: string, parentId: string | null = null) {
      const answer = await call('POST', '/categories', 'admin', { name, parentId });
      if (answer.status !== 201) throw new Error(JSON.stringify(answer.body));
      return answer.body.category as { id: string };
    },
    async item(categoryId: string, name: string, priceCents: number) {
      const answer = await call('POST', '/items', 'admin', { categoryId, name, priceCents });
      if (answer.status !== 201) throw new Error(JSON.stringify(answer.body));
      return answer.body.item as { id: string };
    },
  };

  return { call, admin, storage, events, hooks, published, provider: () => provider! };
}
