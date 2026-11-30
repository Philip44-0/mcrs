import { afterEach, describe, expect, it } from 'vitest';
import { collectionSection } from '@mcrs/core-server';
import {
  ApiError,
  checksumOf,
  type BaseRecord,
  type CollectionDef,
  type ImportReport,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { PendingImports } from './import';
import { installed, startImportExport, stopAll } from './testing';

afterEach(stopAll);

const ITEMS: CollectionDef = {
  name: 'catalog_items',
  schemaVersion: 1,
  fields: { name: 'string' },
};
const PEOPLE: CollectionDef = { name: 'auth_people', schemaVersion: 1, fields: { name: 'string' } };
interface Named extends BaseRecord {
  name: string;
}

/** An installation with catalog (items) and auth (people, sensitive), both exportable. */
async function setup(options: { config?: Record<string, unknown> } = {}) {
  const storage = createMemoryStorage();
  await storage.defineCollection(ITEMS);
  await storage.defineCollection(PEOPLE);
  await storage.migrate();
  let reloaded = 0;
  let checks = 0;
  let refuse = false;
  const sections = [
    collectionSection('auth', storage, [PEOPLE], {
      sensitive: true,
      checkImport: async () => {
        checks++;
        if (refuse) throw new ApiError(409, 'auth.lastAdmin', 'no admin left');
      },
    }),
    collectionSection('catalog', storage, [ITEMS], { afterImport: async () => void reloaded++ }),
  ];
  const modules = [
    installed('auth', { exportable: true }),
    installed('catalog', { exportable: true }),
    installed('import-export'),
  ];
  const server = await startImportExport({ modules, sections, storage, config: options.config });
  const items = storage.collection<Named>(ITEMS.name);
  const people = storage.collection<Named>(PEOPLE.name);
  const names = async () => ({
    items: (await items.list()).map((record) => record.name),
    people: (await people.list()).map((record) => record.name),
  });
  const exported = async () =>
    JSON.stringify((await server.call('GET', '/export?sensitive=true', 'admin')).body);
  return {
    ...server,
    items,
    people,
    names,
    exported,
    reloaded: () => reloaded,
    checks: () => checks,
    refuseImport: () => void (refuse = true),
  };
}

const section = (data: unknown, extra: Record<string, unknown> = {}) => ({
  version: '1.0.0',
  schema: 1,
  checksum: checksumOf(data),
  data,
  ...extra,
});

const fileWith = (modules: Record<string, unknown>): string =>
  JSON.stringify({
    format: 'mcrs-export',
    version: 1,
    created: '2026-11-30T12:00:00.000Z',
    fingerprint: 'abcdefabcdef',
    modules,
  });

describe('the dry run', () => {
  it('reports every section and changes nothing', async () => {
    const { call, items, names } = await setup();
    await items.insert({ id: 'i1', name: 'Beer' });

    const answer = await call(
      'POST',
      '/dry-run',
      'admin',
      fileWith({
        catalog: section({ catalog_items: [{ id: 'i9', name: 'Wine' }] }),
        reports: section({}),
      }),
    );

    expect(answer.status).toBe(200);
    const report = answer.body as ImportReport;
    expect(report).toMatchObject({
      created: '2026-11-30T12:00:00.000Z',
      fingerprint: 'abcdefabcdef',
      sameInstallation: false,
      importable: true,
    });
    expect(report.token).toMatch(/^[0-9a-f-]{36}$/);
    expect(report.sections).toEqual([
      {
        moduleId: 'catalog',
        status: 'compatible',
        sensitive: false,
        fileVersion: '1.0.0',
        fileSchema: 1,
        installedVersion: '1.2.0',
        installedSchema: 1,
      },
      {
        moduleId: 'reports',
        status: 'notInstalled',
        sensitive: false,
        fileVersion: '1.0.0',
        fileSchema: 1,
      },
      {
        moduleId: 'auth',
        status: 'missingInFile',
        sensitive: true,
        installedVersion: '1.2.0',
        installedSchema: 1,
      },
    ]);
    expect(await names()).toEqual({ items: ['Beer'], people: [] });
  });

  it('finds damaged sections and schemas it cannot read, and then refuses the import', async () => {
    const { call, names } = await setup();
    const data = { catalog_items: [{ id: 'i9', name: 'Wine' }] };

    const report = (
      await call(
        'POST',
        '/dry-run',
        'admin',
        fileWith({
          catalog: section(data, { checksum: checksumOf({ other: 1 }) }),
          auth: section({}, { schema: 2 }),
        }),
      )
    ).body as ImportReport;

    expect(report.sections.map((entry) => [entry.moduleId, entry.status])).toEqual([
      ['catalog', 'checksumFailed'],
      ['auth', 'incompatible'],
    ]);
    expect(report.importable).toBe(false);
    const answer = await call('POST', '/import', 'admin', {
      token: report.token,
      mode: 'merge',
      includeSensitive: true,
      password: 'secret',
    });
    expect(answer.status).toBe(409);
    expect(answer.body.error.code).toBe('import.notImportable');
    expect(await names()).toEqual({ items: [], people: [] });
  });

  it('says when a section needs a migration, and when a migration is impossible', async () => {
    const storage = createMemoryStorage();
    await storage.defineCollection(ITEMS);
    await storage.migrate();
    const migrating = collectionSection('catalog', storage, [ITEMS], {
      schema: 2,
      migrate: (data) => data,
    });
    const { call } = await startImportExport({
      modules: [installed('catalog', { exportable: true, schemaVersion: 2 })],
      sections: [migrating],
      storage,
    });
    const old = await call('POST', '/dry-run', 'admin', fileWith({ catalog: section({}) }));
    expect(old.body.sections[0].status).toBe('needsMigration');

    const plain = await startImportExport({
      modules: [installed('catalog', { exportable: true, schemaVersion: 2 })],
      sections: [collectionSection('catalog', storage, [ITEMS], { schema: 2 })],
      storage,
    });
    const answer = await plain.call(
      'POST',
      '/dry-run',
      'admin',
      fileWith({ catalog: section({}) }),
    );
    expect(answer.body.sections[0].status).toBe('incompatible');
  });

  it('refuses what is not an export file', async () => {
    const { call } = await setup();

    for (const body of [
      'not json',
      '{"format":"other"}',
      fileWith({ catalog: { version: '1' } }),
    ]) {
      const answer = await call('POST', '/dry-run', 'admin', body);
      expect(answer.status).toBe(400);
      expect(answer.body.error.code).toBe('import.invalidFile');
    }
    const newer = JSON.stringify({ format: 'mcrs-export', version: 2, modules: {} });
    expect((await call('POST', '/dry-run', 'admin', newer)).status).toBe(400);
  });

  it('takes files larger than the usual request limit, up to maxFileMb', async () => {
    const { call } = await setup({ config: { maxFileMb: 1 } });
    const many = Array.from({ length: 4000 }, (_, i) => ({
      id: `i${i}`,
      name: `Item number ${i}`,
    }));
    const big = fileWith({ catalog: section({ catalog_items: many }) });
    expect(big.length).toBeGreaterThan(100 * 1024);

    expect((await call('POST', '/dry-run', 'admin', big)).status).toBe(200);
    const huge = fileWith({ catalog: section({ pad: 'x'.repeat(1024 * 1024) }) });
    const answer = await call('POST', '/dry-run', 'admin', huge);
    expect(answer.status).toBe(413);
    expect(answer.body.error.code).toBe('import.tooLarge');
  });

  it('is for admins only', async () => {
    const { call } = await setup();
    expect((await call('POST', '/dry-run', undefined, fileWith({}))).status).toBe(401);
    expect((await call('POST', '/dry-run', 'waiter', fileWith({}))).status).toBe(403);
    expect((await call('POST', '/import', 'waiter', {})).status).toBe(403);
  });
});

describe('the import', () => {
  async function dryRun(call: Awaited<ReturnType<typeof setup>>['call'], file: string) {
    return ((await call('POST', '/dry-run', 'admin', file)).body as ImportReport).token;
  }

  it('replaces the data with the file in one go, then reloads every screen', async () => {
    const { call, items, people, names, exported, published, reloaded } = await setup();
    await items.insert({ id: 'i1', name: 'Beer' });
    await people.insert({ id: 'p1', name: 'Anna' });
    const file = await exported();
    await items.insert({ id: 'i2', name: 'Added later' });
    await items.update('i1', { name: 'Renamed later' });

    const answer = await call('POST', '/import', 'admin', {
      token: await dryRun(call, file),
      mode: 'replace',
      password: 'secret',
    });

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ imported: ['catalog'] });
    expect(await names()).toEqual({ items: ['Beer'], people: ['Anna'] });
    expect(reloaded()).toBe(1);
    expect(published).toEqual(['live.reset']);
  });

  it('merges: keeps what the file does not have', async () => {
    const { call, items, names } = await setup();
    await items.insert({ id: 'i1', name: 'Beer' });

    await call('POST', '/import', 'admin', {
      token: await dryRun(
        call,
        fileWith({ catalog: section({ catalog_items: [{ id: 'i9', name: 'Wine' }] }) }),
      ),
      mode: 'merge',
      password: 'secret',
    });

    expect((await names()).items).toEqual(['Beer', 'Wine']);
  });

  it('imports users only when asked for', async () => {
    const { call, names } = await setup();
    const file = fileWith({ auth: section({ auth_people: [{ id: 'p9', name: 'Carla' }] }) });

    const without = await call('POST', '/import', 'admin', {
      token: await dryRun(call, file),
      mode: 'merge',
      password: 'secret',
    });
    expect(without.body).toEqual({ imported: [] });
    expect((await names()).people).toEqual([]);

    const withUsers = await call('POST', '/import', 'admin', {
      token: await dryRun(call, file),
      mode: 'merge',
      includeSensitive: true,
      password: 'secret',
    });
    expect(withUsers.body).toEqual({ imported: ['auth'] });
    expect((await names()).people).toEqual(['Carla']);
  });

  it('undoes everything when a check fails', async () => {
    const { call, items, names, refuseImport, checks } = await setup();
    await items.insert({ id: 'i1', name: 'Beer' });
    refuseImport();

    const answer = await call('POST', '/import', 'admin', {
      token: await dryRun(
        call,
        fileWith({
          catalog: section({ catalog_items: [{ id: 'i9', name: 'Wine' }] }),
          auth: section({ auth_people: [] }),
        }),
      ),
      mode: 'replace',
      includeSensitive: true,
      password: 'secret',
    });

    expect(answer.status).toBe(409);
    expect(answer.body.error.code).toBe('auth.lastAdmin');
    expect(checks()).toBe(1);
    expect(await names()).toEqual({ items: ['Beer'], people: [] });
  });

  it('asks for the password again, and the dry run can only be used once', async () => {
    const { call, names } = await setup();
    const token = await dryRun(
      call,
      fileWith({ catalog: section({ catalog_items: [{ id: 'i9', name: 'Wine' }] }) }),
    );

    for (const password of [undefined, 'wrong']) {
      const answer = await call('POST', '/import', 'admin', { token, mode: 'merge', password });
      expect(answer.status).toBe(403);
      expect(answer.body.error.code).toBe('import.passwordRequired');
    }
    expect((await names()).items).toEqual([]);

    const request = { token, mode: 'merge', password: 'secret' };
    expect((await call('POST', '/import', 'admin', request)).status).toBe(200);
    const again = await call('POST', '/import', 'admin', request);
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('import.expired');
  });

  it('needs a token and a mode', async () => {
    const { call } = await setup();
    const answer = await call('POST', '/import', 'admin', { token: 'x', mode: 'all' });
    expect(answer.status).toBe(400);
  });
});

describe('waiting dry runs', () => {
  const plan = { report: {} as never, ready: [] };

  it('keep one per admin and expire', () => {
    let now = 0;
    const pending = new PendingImports(1000, () => now);
    const first = pending.add('a', plan);
    const second = pending.add('a', plan);
    expect(() => pending.take(first, 'a')).toThrow(/no longer available/);
    expect(() => pending.take(second, 'b')).toThrow(/no longer available/);

    const third = pending.add('a', plan);
    now = 1000;
    expect(() => pending.take(third, 'a')).toThrow(/no longer available/);
  });
});
