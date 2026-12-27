import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  EventBus,
  HookRegistry,
  createHttpApp,
  createLogger,
  type InstalledModule,
  type ModuleContext,
} from '@mcrs/core-server';
import type {
  AuthProvider,
  AuthUser,
  FeaturesProvider,
  SettingsProvider,
  StorageProvider,
} from '@mcrs/shared';
import { Reject, computeFingerprints } from '@mcrs/shared';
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
    id: 'theme',
    manifest: {
      id: 'theme',
      name: 'Theme',
      version: '1.0.0',
      mcrs: '^1.0.0',
      parts: ['client'],
      configSchema: {
        'x-public': true,
        type: 'object',
        properties: { defaultMode: { enum: ['system', 'light', 'dark'], default: 'system' } },
        additionalProperties: false,
      },
    },
    config: {},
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
  waiter2: { id: '4', username: 'carl', displayName: 'Carl', roles: ['waiter'] },
};
/** A stand-in for the auth module: the user is named in the header X-Test-User. */
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};

const TOKEN = 't'.repeat(43);

async function start(storage: StorageProvider = createMemoryStorage()) {
  const http = createHttpApp({ log: createLogger('http', silent), auth: () => auth });
  const provided = new Map<string, unknown>();
  const published: Array<{ topic: string; options?: unknown }> = [];
  const payloads: unknown[] = [];
  const live = {
    publish: (topic: string, payload?: unknown, options?: unknown) => {
      published.push({ topic, options });
      payloads.push(payload);
    },
  };
  const hooks = new HookRegistry(createLogger('hooks', silent));
  const events = new EventBus(createLogger('events', silent));
  const context = {
    id: 'settings',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('settings'),
    hooks: hooks.scoped('settings'),
    events: events.scoped('settings'),
    modules,
    capabilities: {
      get: () => storage,
      tryGet: (name: string) => (name === 'live@1' ? live : undefined),
      provide: (name: string, implementation: unknown) => void provided.set(name, implementation),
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
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  }
  return {
    call,
    storage,
    published,
    payloads,
    hooks,
    events,
    provider: () => provided.get('settings@1') as SettingsProvider,
    features: () => provided.get('features@1') as FeaturesProvider,
  };
}

describe('global settings, announced and checked by others (#229)', () => {
  it('are announced to everybody, with the module, after they are saved', async () => {
    const { call, published, payloads } = await start();

    await call('PUT', 'output', 'admin', { values: { host: 'x' } });

    expect(published).toEqual([{ topic: 'settings.changed', options: undefined }]);
    expect(payloads).toEqual([{ moduleId: 'output' }]);
  });

  it('are not announced when they are refused', async () => {
    const { call, published } = await start();

    await call('PUT', 'output', 'admin', { values: { port: 'no' } });

    expect(published).toEqual([]);
  });

  it('go through the guard settings.values.saving, which can refuse and then nothing is saved', async () => {
    const { call, hooks, published } = await start();
    const seen: unknown[] = [];
    hooks.scoped('output').guard('settings.values.saving', (payload) => {
      seen.push(payload);
      if (payload.values['host'] === 'bad') throw new Reject('output.host.invalid');
    });

    const refused = await call('PUT', 'output', 'admin', { values: { host: 'bad' } });
    const accepted = await call('PUT', 'output', 'admin', { values: { host: 'good' } });

    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('output.host.invalid');
    expect(accepted.status).toBe(200);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual({ moduleId: 'output', values: { host: 'good', port: 9100 } });
    expect((await call('GET', 'output', 'admin')).body.values.host).toBe('good');
    expect(published).toHaveLength(1);
  });
});

describe('personal settings (#237)', () => {
  const dark = { values: { mode: 'dark' } };

  it('are for the logged-in user only, and start empty', async () => {
    const { call } = await start();

    expect((await call('GET', '_me')).status).toBe(401);
    expect((await call('PUT', '_me/theme', undefined, dark)).status).toBe(401);
    expect(await call('GET', '_me', 'waiter')).toEqual({ status: 200, body: { modules: {} } });
  });

  it('are saved per user and per module, and nobody else can see them', async () => {
    const { call } = await start();

    const saved = await call('PUT', '_me/theme', 'waiter', dark);
    await call('PUT', '_me/i18n', 'waiter', { values: { language: 'de' } });
    await call('PUT', '_me/theme', 'waiter2', { values: { mode: 'light' } });

    expect(saved).toEqual({
      status: 200,
      body: { moduleId: 'theme', values: { mode: 'dark' }, rev: 1 },
    });
    expect((await call('GET', '_me', 'waiter')).body).toEqual({
      modules: {
        theme: { values: { mode: 'dark' }, rev: 1 },
        i18n: { values: { language: 'de' }, rev: 1 },
      },
    });
    expect((await call('GET', '_me', 'waiter2')).body).toEqual({
      modules: { theme: { values: { mode: 'light' }, rev: 1 } },
    });
    // an admin has no way to read another user's: the routes only know the caller
    expect((await call('GET', '_me', 'admin')).body).toEqual({ modules: {} });
  });

  it('take the id of anything a phone keeps, also of what is no module (features)', async () => {
    const { call } = await start();

    expect(
      (await call('PUT', '_me/features', 'waiter', { values: { 'orders.move': false } })).status,
    ).toBe(200);
  });

  it('are replaced by the last save, and a stale ifRev is refused', async () => {
    const { call } = await start();
    await call('PUT', '_me/theme', 'waiter', dark);

    const second = await call('PUT', '_me/theme', 'waiter', {
      values: { mode: 'light' },
      ifRev: 1,
    });
    const stale = await call('PUT', '_me/theme', 'waiter', {
      values: { mode: 'system' },
      ifRev: 1,
    });
    const latest = await call('PUT', '_me/theme', 'waiter', { values: { mode: 'system' } });

    expect(second.body.rev).toBe(2);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('settings.conflict');
    expect(latest.body).toEqual({ moduleId: 'theme', values: { mode: 'system' }, rev: 3 });
    expect((await call('GET', '_me', 'waiter')).body.modules.theme.values).toEqual({
      mode: 'system',
    });
  });

  it('refuse an ifRev for settings that are not there', async () => {
    const { call } = await start();

    const answer = await call('PUT', '_me/theme', 'waiter', { values: {}, ifRev: 1 });

    expect(answer.status).toBe(409);
    expect(answer.body.error.code).toBe('settings.conflict');
  });

  it('refuse values that are not an object, a bad id, and too many bytes', async () => {
    const { call } = await start();
    const code = async (path: string, body: unknown) => {
      const answer = await call('PUT', path, 'waiter', body);
      return [answer.status, answer.body.error?.code];
    };

    expect(await code('_me/theme', {})).toEqual([400, 'settings.invalid']);
    expect(await code('_me/theme', { values: [1] })).toEqual([400, 'settings.invalid']);
    expect(await code('_me/theme', { values: 'dark' })).toEqual([400, 'settings.invalid']);
    expect(await code('_me/theme', { values: null })).toEqual([400, 'settings.invalid']);
    expect(await code('_me/theme', { values: { mode: 'x' }, ifRev: 'one' })).toEqual([
      400,
      'settings.invalid',
    ]);
    expect(await code('_me/Bad_Id', dark)).toEqual([400, 'settings.invalid']);
    expect(await code('_me/_features', dark)).toEqual([400, 'settings.invalid']);
    expect(await code('_me/theme', { values: { text: 'x'.repeat(16 * 1024) } })).toEqual([
      400,
      'settings.invalid',
    ]);
    // just below the limit still works
    expect(await code('_me/theme', { values: { text: 'x'.repeat(16 * 1024 - 20) } })).toEqual([
      200,
      undefined,
    ]);
  });

  it('are limited to 50 modules for a user; changing one of them still works', async () => {
    const { call } = await start();
    for (let i = 0; i < 50; i++)
      expect((await call('PUT', `_me/m${i}`, 'waiter', dark)).status).toBe(200);

    const over = await call('PUT', '_me/m50', 'waiter', dark);
    const again = await call('PUT', '_me/m3', 'waiter', { values: { mode: 'light' } });

    expect(over.status).toBe(400);
    expect(over.body.error.code).toBe('settings.invalid');
    expect(again.status).toBe(200);
    // another user has their own 50
    expect((await call('PUT', '_me/m50', 'waiter2', dark)).status).toBe(200);
  });

  it('can be removed again (reset to default), also when there is nothing to remove', async () => {
    const { call } = await start();
    await call('PUT', '_me/theme', 'waiter', dark);
    await call('PUT', '_me/theme', 'waiter2', dark);

    expect((await call('DELETE', '_me/theme', 'waiter')).status).toBe(204);
    expect((await call('DELETE', '_me/theme', 'waiter')).status).toBe(204);

    expect((await call('GET', '_me', 'waiter')).body).toEqual({ modules: {} });
    expect(Object.keys((await call('GET', '_me', 'waiter2')).body.modules)).toEqual(['theme']);
    // saved again after a removal: a fresh start
    expect((await call('PUT', '_me/theme', 'waiter', dark)).body.rev).toBe(1);
  });

  it('are announced to the same user only, on all their phones', async () => {
    const { call, published, payloads } = await start();

    await call('PUT', '_me/theme', 'waiter', dark);
    await call('DELETE', '_me/theme', 'waiter');
    await call('DELETE', '_me/theme', 'waiter'); // nothing there: nothing to announce

    expect(published).toEqual([
      { topic: 'settings.me.changed', options: { userIds: ['2'] } },
      { topic: 'settings.me.changed', options: { userIds: ['2'] } },
    ]);
    expect(payloads).toEqual([{ moduleId: 'theme' }, { moduleId: 'theme' }]);
  });

  it('are removed with the user (auth.user.deleted), and only theirs', async () => {
    const { call, events } = await start();
    await call('PUT', '_me/theme', 'waiter', dark);
    await call('PUT', '_me/i18n', 'waiter', dark);
    await call('PUT', '_me/theme', 'waiter2', dark);

    events.scoped('auth').emit('auth.user.deleted', { userId: '2' });
    await events.idle();

    expect((await call('GET', '_me', 'waiter')).body).toEqual({ modules: {} });
    expect(Object.keys((await call('GET', '_me', 'waiter2')).body.modules)).toEqual(['theme']);
  });

  it('do not clash with the settings of a module, and a module id _me is no module', async () => {
    const { call } = await start();

    expect((await call('GET', 'output', 'admin')).body.moduleId).toBe('output');
    expect((await call('GET', '_me', 'admin')).body.moduleId).toBeUndefined();
  });
});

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
        id: 'theme',
        name: 'Theme',
        version: '1.0.0',
        parts: ['client'],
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

describe('feature switches (#233)', () => {
  const saved = {
    features: {
      'orders.move': { allowed: false, defaultOn: true },
      'orders.clearAll': { allowed: true, defaultOn: false },
    },
  };

  it('can be read by every logged-in user, and nothing is decided at first', async () => {
    const { call } = await start();

    expect((await call('GET', '_features')).status).toBe(401);
    expect(await call('GET', '_features', 'waiter')).toEqual({
      status: 200,
      body: { features: {} },
    });
    expect((await call('GET', '_features', 'admin')).status).toBe(200);
  });

  it('can only be changed by admins, who save them as they are', async () => {
    const { call } = await start();

    expect((await call('PUT', '_features', 'waiter', saved)).status).toBe(403);
    expect((await call('PUT', '_features', undefined, saved)).status).toBe(401);
    expect(await call('PUT', '_features', 'admin', saved)).toEqual({ status: 200, body: saved });
    expect((await call('GET', '_features', 'waiter')).body).toEqual(saved);
  });

  it('refuse what is not a decision for each feature', async () => {
    const { call, storage } = await start();

    for (const body of [
      {},
      { features: [] },
      { features: { 'orders.move': { allowed: 'no', defaultOn: true } } },
      { features: { 'orders.move': { allowed: true } } },
      { features: { 'orders.move': { allowed: true, defaultOn: true, other: 1 } } },
      { features: { nodot: { allowed: true, defaultOn: true } } },
      { features: { 'Bad Id.x': { allowed: true, defaultOn: true } } },
    ])
      expect((await call('PUT', '_features', 'admin', body)).body.error?.code).toBe(
        'settings.invalid',
      );
    expect(await storage.collection('settings_values').list({})).toEqual([]);
  });

  it('keep the decisions about features that no module registers now', async () => {
    const { call } = await start();
    await call('PUT', '_features', 'admin', saved);

    const more = {
      features: { ...saved.features, 'gone.thing': { allowed: false, defaultOn: false } },
    };

    expect((await call('PUT', '_features', 'admin', more)).body).toEqual(more);
  });

  it('are asked through features@1: allowed unless an admin switched them off', async () => {
    const { call, features } = await start();
    expect(await features().allowed('orders.move')).toBe(true);
    await expect(features().require('orders.move')).resolves.toBeUndefined();

    await call('PUT', '_features', 'admin', saved);

    expect(await features().allowed('orders.move')).toBe(false);
    expect(await features().allowed('orders.clearAll')).toBe(true);
    expect(await features().allowed('nobody.knows')).toBe(true);
    await expect(features().require('orders.move')).rejects.toMatchObject({
      status: 403,
      code: 'features.off',
      details: { feature: 'orders.move' },
    });
  });

  it('are announced to everybody when an admin changes them', async () => {
    const { call, published } = await start();

    await call('PUT', '_features', 'admin', saved);

    expect(published).toEqual([{ topic: 'features.changed', options: undefined }]);
  });

  it('do not clash with the settings of a module', async () => {
    const { call } = await start();

    expect((await call('GET', '_features', 'admin')).body.error?.code).toBeUndefined();
    expect((await call('GET', 'output', 'admin')).body.moduleId).toBe('output');
  });
});

describe('public settings (#245)', () => {
  it('gives everybody the settings of the modules that mark them public, and no others', async () => {
    const { call } = await start();
    await call('PUT', 'theme', 'admin', { values: { defaultMode: 'dark' } });
    await call('PUT', 'output', 'admin', { values: { host: 'secret.local' } });

    const answer = await call('GET', '_public');

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ modules: { theme: { defaultMode: 'dark' } } });
  });

  it('refuses a value the schema does not know', async () => {
    const { call } = await start();

    expect((await call('PUT', 'theme', 'admin', { values: { defaultMode: 'pink' } })).status).toBe(
      400,
    );
  });
});

describe('setting back to the default (DELETE)', () => {
  it('removes what an admin saved and answers with the config block again', async () => {
    const { call, published } = await start();
    await call('PUT', 'output', 'admin', { values: { host: 'x' } });
    published.length = 0;

    const reset = await call('DELETE', 'output', 'admin');

    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({
      moduleId: 'output',
      values: { host: 'printer.local', port: 9100 },
      source: 'config',
    });
    expect((await call('GET', 'output', 'admin')).body.source).toBe('config');
    expect(published).toEqual([{ topic: 'settings.changed', options: undefined }]);
  });

  it('is for admins, and only for modules with settings', async () => {
    const { call } = await start();

    expect((await call('DELETE', 'output', 'waiter')).status).toBe(403);
    expect((await call('DELETE', 'tables', 'admin')).status).toBe(404);
  });

  it('forgets the decisions about features', async () => {
    const { call, published } = await start();
    await call('PUT', '_features', 'admin', {
      features: { 'demo.move': { allowed: false, defaultOn: true } },
    });
    published.length = 0;

    expect((await call('DELETE', '_features', 'waiter')).status).toBe(403);
    const reset = await call('DELETE', '_features', 'admin');

    expect(reset.body).toEqual({ features: {} });
    expect((await call('GET', '_features', 'waiter')).body).toEqual({ features: {} });
    expect(published).toEqual([{ topic: 'features.changed', options: undefined }]);
  });
});
