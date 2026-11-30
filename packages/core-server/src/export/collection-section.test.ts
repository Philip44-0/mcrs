import { describe, expect, it } from 'vitest';
import { type BaseRecord, type CollectionDef } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { collectionSection } from './collection-section';

const THINGS: CollectionDef = {
  name: 'demo_things',
  schemaVersion: 1,
  fields: { name: 'string', price: 'number' },
  unique: [['name']],
};

interface Thing extends BaseRecord {
  name: string;
  price: number | null;
}

async function setup() {
  const storage = createMemoryStorage();
  await storage.defineCollection(THINGS);
  await storage.migrate();
  const things = storage.collection<Thing>(THINGS.name);
  const section = collectionSection('demo', storage, [THINGS]);
  const run = (data: unknown, mode: 'replace' | 'merge') =>
    storage.transaction((tx) => section.importData(data, mode, tx));
  const names = async () => (await things.list()).map((thing) => `${thing.id}:${thing.name}`);
  return { storage, things, section, run, names };
}

describe('the export section of a collection module', () => {
  it('exports the active records with their id and fields, not the storage fields', async () => {
    const { things, section } = await setup();
    await things.insert({ id: 'a', name: 'Beer', price: 3.5 });
    await things.insert({ id: 'b', name: 'Gone', price: 1 });
    await things.remove('b');

    expect(await section.exportData()).toEqual({
      demo_things: [{ id: 'a', name: 'Beer', price: 3.5 }],
    });
  });

  it('replaces everything, removed records too', async () => {
    const { things, run, names, storage } = await setup();
    await things.insert({ id: 'a', name: 'Beer', price: 3.5 });
    await things.insert({ id: 'b', name: 'Wine', price: 4 });
    await things.remove('b');

    await run({ demo_things: [{ id: 'c', name: 'Wine', price: 5 }] }, 'replace');

    expect(await names()).toEqual(['c:Wine']);
    expect(await storage.collection(THINGS.name).get('b', { includeDeleted: true })).toBeNull();
  });

  it('merges: inserts new ids, overwrites known ones and brings removed ones back', async () => {
    const { things, run, names } = await setup();
    await things.insert({ id: 'a', name: 'Beer', price: 3.5 });
    await things.insert({ id: 'b', name: 'Wine', price: 4 });
    await things.remove('b');

    await run(
      {
        demo_things: [
          { id: 'a', name: 'Lager', price: 3.8 },
          { id: 'b', name: 'Wine', price: 4.5 },
          { id: 'c', name: 'Water', price: 2 },
        ],
      },
      'merge',
    );

    expect(await names()).toEqual(['a:Lager', 'b:Wine', 'c:Water']);
    expect((await things.get('b'))!.price).toBe(4.5);
  });

  it('round-trips: what was exported imports into an empty installation', async () => {
    const source = await setup();
    await source.things.insert({ id: 'a', name: 'Beer', price: 3.5 });
    await source.things.insert({ id: 'b', name: 'Soup', price: null });
    const data = await source.section.exportData();

    const target = await setup();
    await target.run(data, 'replace');

    expect(await target.section.exportData()).toEqual(data);
  });

  it('undoes the whole import when a record does not fit', async () => {
    const { things, run, names } = await setup();
    await things.insert({ id: 'a', name: 'Beer', price: 3.5 });

    await expect(
      run(
        {
          demo_things: [
            { id: 'x', name: 'Wine', price: 1 },
            { id: 'y', name: 'Wine', price: 2 },
          ],
        },
        'replace',
      ),
    ).rejects.toThrow();

    expect(await names()).toEqual(['a:Beer']);
  });

  it('refuses data that is not its own', async () => {
    const { run } = await setup();

    await expect(run([], 'merge')).rejects.toMatchObject({ code: 'import.invalidData' });
    await expect(run({ other_things: [] }, 'merge')).rejects.toMatchObject({
      code: 'import.invalidData',
    });
    await expect(run({ demo_things: [{ name: 'No id' }] }, 'merge')).rejects.toMatchObject({
      code: 'import.invalidData',
    });
  });

  it('is marked sensitive only when the module says so', () => {
    const storage = createMemoryStorage();
    expect(collectionSection('demo', storage, [THINGS]).sensitive).toBe(false);
    expect(collectionSection('demo', storage, [THINGS], { sensitive: true }).sensitive).toBe(true);
  });

  it('migrates older data only when the module says how', async () => {
    const storage = createMemoryStorage();
    const plain = collectionSection('demo', storage, [THINGS]);
    expect(plain.migrate({ a: 1 }, 1)).toEqual({ a: 1 });
    expect(() => plain.migrate({}, 2)).toThrow(/schema 2/);

    const newer = collectionSection('demo', storage, [THINGS], {
      schema: 2,
      migrate: (data, from) => ({ from, data }),
    });
    expect(newer.migrate('old', 1)).toEqual({ from: 1, data: 'old' });
    expect(() => newer.migrate('future', 3)).toThrow(/schema 3/);
  });
});
