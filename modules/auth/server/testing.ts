import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CSRF_COOKIE,
  EventBus,
  createHttpApp,
  createLogger,
  type ModuleContext,
} from '@mcrs/core-server';
import type { AuthProvider, StorageProvider } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import auth from './index';

/** For the tests: a real HTTP server with only the auth module, as the core would run it. */

const servers: Server[] = [];
const folders: string[] = [];

const CSRF_TOKEN = 't'.repeat(43);

export const silent = { debug() {}, info() {}, warn() {}, error() {} };

/** Stops the servers and the module and removes the data directories. Call it in afterEach. */
export async function stopAll(): Promise<void> {
  await auth.stop?.({} as ModuleContext);
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
}

export async function tempDir(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), 'mcrs-auth-'));
  folders.push(folder);
  return folder;
}

export interface Answer {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  headers: Headers;
}

export interface StartOptions {
  config?: Record<string, unknown>;
  dataDir?: string;
  storage?: StorageProvider;
  /** Extra routes for the test, added under /api/test. */
  routes?: (add: ReturnType<ReturnType<typeof createHttpApp>['routes']['scoped']>['add']) => void;
}

export async function startAuth(options: StartOptions = {}) {
  const storage = options.storage ?? createMemoryStorage();
  const dataDir = options.dataDir ?? (await tempDir());
  let provider: AuthProvider | undefined;
  const http = createHttpApp({ log: createLogger('http', silent), auth: () => provider });
  const events = new EventBus(createLogger('events', silent));
  const context = {
    id: 'auth',
    config: { minPasswordLength: 8, secureCookie: 'auto', sessionHours: 12, ...options.config },
    dataDir,
    log: silent,
    routes: http.routes.scoped('auth'),
    events: events.scoped('auth'),
    capabilities: {
      get: () => storage,
      provide: (name: string, implementation: AuthProvider) => {
        if (name !== 'export.section@1') provider = implementation; // not the export section
      },
    },
  } as unknown as ModuleContext;

  await auth.register(context);
  options.routes?.(http.routes.scoped('test').add);
  await storage.migrate();
  await auth.start?.(context);
  http.finish();

  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  /**
   * Sends a request. A `cookie` header is sent as it is. POST, PUT, PATCH and DELETE also get a CSRF
   * token (cookie and header), as the client sends them, unless the test gives its own X-CSRF-Token.
   */
  async function call(
    method: string,
    route: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Answer> {
    const all: Record<string, string> = {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    };
    if (method !== 'GET' && all['x-csrf-token'] === undefined) {
      all['x-csrf-token'] = CSRF_TOKEN;
      all.cookie = [headers.cookie, `${CSRF_COOKIE}=${CSRF_TOKEN}`].filter(Boolean).join('; ');
    }
    const response = await fetch(`${base}${route}`, {
      method,
      headers: all,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text === '' ? null : JSON.parse(text),
      headers: response.headers,
    };
  }

  return { call, storage, dataDir, events, provider: () => provider! };
}
