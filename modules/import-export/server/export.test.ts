import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectionSection,
  createHttpApp,
  createLogger,
  type InstalledModule,
  type ModuleContext,
} from '@mcrs/core-server';
import {
  checksumOf,
  fingerprintOf,
  shortFingerprint,
  type AuthProvider,
  type AuthUser,
  type CollectionDef,
  type ExportContainer,
  type ExportSection,
  type ModuleManifest,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import importExport, { exportSections } from './index';

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

const installed = (id: string, extra: Partial<ModuleManifest> = {}): InstalledModule => ({
  id,
  config: {},
  manifest: { id, name: id, version: '1.2.0', mcrs: '^1.0.0', parts: ['server'], ...extra },
});

const users: Record<string, AuthUser> = {
  admin: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
};
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};

async function start(modules: InstalledModule[], sections: ExportSection[]) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  const context = {
    id: 'import-export',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('import-export'),
    modules,
    capabilities: { getAll: () => sections },
  } as unknown as ModuleContext;
  await importExport.register(context);
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return (as?: string, query = '') =>
    fetch(`http://127.0.0.1:${port}/api/import-export/export${query}`, {
      headers: as === undefined ? {} : { 'x-test-user': as },
    });
}

async function catalogSection() {
  const storage = createMemoryStorage();
  const items: CollectionDef = {
    name: 'catalog_items',
    schemaVersion: 1,
    fields: { name: 'string' },
  };
  await storage.defineCollection(items);
  await storage.migrate();
  await storage.collection('catalog_items').insert({ id: 'i1', name: 'Käsespätzle' } as never);
  return collectionSection('catalog', storage, [items]);
}

describe('the export file', () => {
  it('has a section per exportable module with version, schema and a checksum of its data', async () => {
    const modules = [
      installed('auth'),
      installed('catalog', { exportable: true, schemaVersion: 2 }),
      installed('import-export'),
    ];
    const download = await start(modules, [await catalogSection()]);

    const response = await download('admin');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="?mcrs-export-\d{4}-\d{2}-\d{2}\.json"?$/,
    );
    const file = (await response.json()) as ExportContainer;
    expect(file).toMatchObject({ format: 'mcrs-export', version: 1 });
    expect(new Date(file.created).toISOString()).toBe(file.created);
    expect(file.fingerprint).toBe(
      shortFingerprint(fingerprintOf(modules.map((m) => ({ id: m.id, version: '1.2.0' })))),
    );
    expect(Object.keys(file.modules)).toEqual(['catalog']);
    const section = file.modules['catalog']!;
    expect(section).toMatchObject({ version: '1.2.0', schema: 2 });
    expect(section.data).toEqual({ catalog_items: [{ id: 'i1', name: 'Käsespätzle' }] });
    // The checksum still fits after the trip through the file.
    expect(section.checksum).toBe(checksumOf(section.data));
    expect(section.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('leaves out sensitive sections unless the admin asks for them', async () => {
    const modules = [
      installed('auth', { exportable: true }),
      installed('catalog', { exportable: true }),
    ];
    const users = { moduleId: 'auth', sensitive: true, exportData: async () => ({ u: 1 }) };
    const items = { moduleId: 'catalog', exportData: async () => ({ i: 1 }) };
    const download = await start(modules, [users, items] as unknown as ExportSection[]);
    const sectionsOf = async (query?: string) =>
      Object.keys(((await (await download('admin', query)).json()) as ExportContainer).modules);

    expect(await sectionsOf()).toEqual(['catalog']);
    expect(await sectionsOf('?sensitive=false')).toEqual(['catalog']);
    expect(await sectionsOf('?sensitive=true')).toEqual(['auth', 'catalog']);
  });

  it('is for admins only', async () => {
    const download = await start([installed('catalog', { exportable: true })], []);

    expect((await download()).status).toBe(401);
    expect((await download('waiter')).status).toBe(403);
  });
});

describe('choosing the sections', () => {
  it('leaves out sections of modules that are not exportable or not installed, and says so', () => {
    const warnings: string[] = [];
    const section = (moduleId: string) => ({ moduleId }) as ExportSection;

    const chosen = exportSections(
      [installed('a', { exportable: true }), installed('b'), installed('c', { exportable: true })],
      [section('a'), section('b'), section('ghost')],
      { warn: (message) => void warnings.push(message) },
    );

    expect(chosen.map(([module]) => module.id)).toEqual(['a']);
    expect(warnings).toEqual([
      '"b" provides an export section but is not "exportable"; left out',
      '"c" is "exportable" but provides no export.section@1; left out',
      'an export section names "ghost", which is not installed; left out',
    ]);
  });
});
