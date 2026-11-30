import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createHttpApp,
  createLogger,
  type InstalledModule,
  type ModuleContext,
} from '@mcrs/core-server';
import type { AuthProvider, AuthUser, SettingsProvider, StorageProvider } from '@mcrs/shared';
import { computeFingerprints } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import settings from './index';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

const silent = { debug() {}, info() {}, warn() {}, error() {} };

/** The installed modules: output has a configSchema (and a config block), tables has none. */
const modules: InstalledModule[] = [
  {
    id: 'output',
    manifest: {
      id: 'output',
      name: 'Output',
      version: '1.0.0',
      mcrs: '^1.0.0',
      parts: ['server'],
      configSchema: {
        type: 'object',
        properties: {
          host: { type: 'string', default: 'localhost' },
          port: { type: 'integer', minimum: 1, maximum: 65535, default: 9100 },
        },
        additionalProperties: false,
      },
    },
    config: { host: 'printer.local', port: 9100 },
  },
  {
    id: 'tables',
    manifest: { id: 'tables', name: 'Tables', version: '1.0.0', mcrs: '^1.0.0', parts: ['client'] },
    config: {},
  },
];

const users: Record<string, AuthUser> = {
  admin: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
};
/** A stand-in for the auth module: the user is named in the header X-Test-User. */
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};

const TOKEN = 't'.repeat(43);

async function start(storage: StorageProvider = createMemoryStorage()) {
  const http = createHttpApp({ log: createLogger('http', silent), auth: () => auth });
  let provider: SettingsProvider | undefined;
  const context = {
    id: 'settings',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('settings'),
    modules,
    capabilities: {
      get: () => storage,
      provide: (name: string, implementation: SettingsProvider) => {
        if (name !== 'export.section@1') provider = implementation; // not the export section
      },
    },
  } as unknown as ModuleContext;
  await settings.register(context);
  await storage.migrate();
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/settings`;

  async function call(method: string, moduleId: string, as?: string, body?: unknown) {
    const response = await fetch(`${base}/${moduleId}`, {
      method,
      headers: {
        ...(as === undefined ? {} : { 'x-test-user': as }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        cookie: `mcrs_csrf=${TOKEN}`,
        'x-csrf-token': TOKEN,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }
  return { call, storage, provider: () => provider! };
}

describe('global settings', () => {
  it('are only for admins', async () => {
    const { call } = await start();

    expect((await call('GET', 'output')).status).toBe(401);
    expect((await call('GET', 'output', 'waiter')).status).toBe(403);
    expect((await call('PUT', 'output', 'waiter', { values: { host: 'x' } })).status).toBe(403);
  });

  it('start with the config block from mcrs.config.json', async () => {
    const { call } = await start();

    expect(await call('GET', 'output', 'admin')).toEqual({
      status: 200,
      body: {
        moduleId: 'output',
        values: { host: 'printer.local', port: 9100 },
        source: 'config',
      },
    });
  });

  it('are saved after the configSchema checked them, with its defaults', async () => {
    const { call, storage } = await start();

    const saved = await call('PUT', 'output', 'admin', { values: { host: '192.168.0.50' } });

    expect(saved).toEqual({
      status: 200,
      body: { moduleId: 'output', values: { host: '192.168.0.50', port: 9100 }, source: 'stored' },
    });
    expect((await call('GET', 'output', 'admin')).body.values).toEqual({
      host: '192.168.0.50',
      port: 9100,
    });
    expect(await storage.collection('settings_values').list()).toHaveLength(1);

    await call('PUT', 'output', 'admin', { values: { host: 'other', port: 9101 } });
    expect(await storage.collection('settings_values').list()).toHaveLength(1); // replaced, not added
    expect((await call('GET', 'output', 'admin')).body.values.port).toBe(9101);
  });

  it('refuses values that do not fit the configSchema, and keeps the old ones', async () => {
    const { call } = await start();
    await call('PUT', 'output', 'admin', { values: { host: 'kept' } });

    const refused = await call('PUT', 'output', 'admin', {
      values: { port: 70000, colour: 'red' },
    });

    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('settings.invalid');
    expect(refused.body.error.details.problems).toEqual(
      expect.arrayContaining([expect.stringContaining('port'), expect.stringContaining('colour')]),
    );
    expect((await call('GET', 'output', 'admin')).body.values.host).toBe('kept');
    for (const body of [null, {}, { values: 'x' }, []])
      expect((await call('PUT', 'output', 'admin', body)).status).toBe(400);
  });

  it('exist only for installed modules with a configSchema', async () => {
    const { call } = await start();

    const unknown = await call('GET', 'nope', 'admin');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('settings.unknownModule');
    const plain = await call('PUT', 'tables', 'admin', { values: {} });
    expect(plain.status).toBe(404);
    expect(plain.body.error.code).toBe('settings.notConfigurable');
  });

  it('are what settings@1 gives other modules', async () => {
    const { call, provider } = await start();

    expect(await provider().get('output')).toEqual({ host: 'printer.local', port: 9100 });
    await call('PUT', 'output', 'admin', { values: { host: 'new' } });
    expect(await provider().get('output')).toEqual({ host: 'new', port: 9100 });
    expect(await provider().get('tables')).toBeNull();
    expect(await provider().get('nope')).toBeNull();
  });
});

describe('the module overview', () => {
  it('lists every installed module with id, name, version, parts, provides and requires', async () => {
    const { call } = await start();

    const answer = await call('GET', '_modules', 'admin');

    expect(answer.status).toBe(200);
    expect(answer.body.modules).toEqual([
      {
        id: 'output',
        name: 'Output',
        version: '1.0.0',
        parts: ['server'],
        provides: [],
        requires: [],
        optional: [],
      },
      {
        id: 'tables',
        name: 'Tables',
        version: '1.0.0',
        parts: ['client'],
        provides: [],
        requires: [],
        optional: [],
      },
    ]);
  });

  it('gives both fingerprints in full, as the handshake computes them', async () => {
    const { call } = await start();

    const answer = await call('GET', '_modules', 'admin');

    const expected = computeFingerprints(
      modules.map((module) => ({
        id: module.id,
        version: module.manifest.version,
        parts: module.manifest.parts,
      })),
    );
    expect(answer.body.fingerprint).toBe(expected.fingerprint);
    expect(answer.body.clientFingerprint).toBe(expected.clientFingerprint);
    expect(answer.body.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is only for admins, and only to read', async () => {
    const { call } = await start();

    expect((await call('GET', '_modules')).status).toBe(401);
    expect((await call('GET', '_modules', 'waiter')).status).toBe(403);
    for (const method of ['PUT', 'POST', 'PATCH', 'DELETE'])
      expect([404, 405]).toContain((await call(method, '_modules', 'admin', {})).status);
  });

  it('never shows the config blocks, which may hold secrets', async () => {
    const { call } = await start();

    const answer = await call('GET', '_modules', 'admin');

    expect(JSON.stringify(answer.body)).not.toContain('printer.local');
  });
});
