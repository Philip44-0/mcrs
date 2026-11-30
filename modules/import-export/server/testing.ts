import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createHttpApp,
  createLogger,
  type InstalledModule,
  type ModuleContext,
} from '@mcrs/core-server';
import type {
  AuthProvider,
  AuthUser,
  ExportSection,
  ModuleManifest,
  StorageProvider,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import importExport from './index';

/** For the tests: a real HTTP server with only the import-export module and stand-ins around it. */

const servers: Server[] = [];
const silent = { debug() {}, info() {}, warn() {}, error() {} };

export async function stopAll(): Promise<void> {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
}

export const installed = (id: string, extra: Partial<ModuleManifest> = {}): InstalledModule => ({
  id,
  config: {},
  manifest: { id, name: id, version: '1.2.0', mcrs: '^1.0.0', parts: ['server'], ...extra },
});

const users: Record<string, AuthUser> = {
  admin: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
};
/** The user is named in the header X-Test-User. Anna's password is "secret". */
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
  checkPassword: async (userId, password) => userId === '1' && password === 'secret',
};

const TOKEN = 't'.repeat(43);

export interface Answer {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  headers: Headers;
}

export async function startImportExport(options: {
  modules: InstalledModule[];
  sections: ExportSection[];
  storage?: StorageProvider;
  config?: Record<string, unknown>;
}) {
  const storage = options.storage ?? createMemoryStorage();
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  /** What the module pushed through live@1. */
  const published: string[] = [];
  const live = { publish: (topic: string) => void published.push(topic) };
  const capabilities: Record<string, unknown> = { 'storage@1': storage, 'auth@1': auth };
  const context = {
    id: 'import-export',
    config: options.config ?? {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('import-export'),
    modules: options.modules,
    capabilities: {
      get: (name: string) => capabilities[name],
      tryGet: (name: string) => (name === 'live@1' ? live : capabilities[name]),
      getAll: () => options.sections,
    },
  } as unknown as ModuleContext;
  await importExport.register(context);
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/import-export`;

  /** `body` as a string is sent as the raw file (octet-stream); anything else as JSON. */
  async function call(method: string, path: string, as?: string, body?: unknown): Promise<Answer> {
    const raw = typeof body === 'string';
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(as === undefined ? {} : { 'x-test-user': as }),
        ...(body === undefined
          ? {}
          : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }),
        cookie: `mcrs_csrf=${TOKEN}`,
        'x-csrf-token': TOKEN,
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = text === '' ? null : JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: response.status, body: parsed, headers: response.headers };
  }

  return { call, storage, published };
}
