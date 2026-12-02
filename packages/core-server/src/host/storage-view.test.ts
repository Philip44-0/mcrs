import { describe, expect, it } from 'vitest';
import {
  StorageError,
  type BaseRecord,
  type CollectionDef,
  type StorageProvider,
  type Tx,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { storageViewFor } from './storage-view';

interface Level extends BaseRecord {
  qty: number | null;
}
interface Bill extends BaseRecord {
  total: number | null;
}

const levels: CollectionDef = { name: 'stock_levels', schemaVersion: 1, fields: { qty: 'number' } };
const bills: CollectionDef = {
  name: 'orders_bills',
  schemaVersion: 1,
  fields: { total: 'number' },
};

/** What a refused name throws: StorageError('invalid-collection'), naming module and collection. */
function refusal(run: () => unknown): StorageError {
  try {
    run();
  } catch (error) {
    if (error instanceof StorageError) return error;
    throw error;
  }
  throw new Error('nothing was thrown');
}

describe("a module's view of storage@1 (spec 7.1)", () => {
  it('defines and uses the collections of its own module', async () => {
    const storage = createMemoryStorage();
    const stock = storageViewFor('stock', storage);

    await stock.defineCollection(levels);
    await storage.migrate();
    const record = await stock.collection<Level>('stock_levels').insert({ id: 'cola', qty: 5 });

    expect(await storage.collection('stock_levels').get('cola')).toEqual(record);
  });

  it("refuses to define or use another module's collections", async () => {
    const storage = createMemoryStorage();
    await storage.defineCollection(bills);
    await storage.migrate();
    const stock = storageViewFor('stock', storage);

    await expect(stock.defineCollection(bills)).rejects.toMatchObject({
      code: 'invalid-collection',
      message: expect.stringContaining('module "stock" may only define and use its own'),
    });
    const error = refusal(() => stock.collection('orders_bills'));
    expect(error.code).toBe('invalid-collection');
    expect(error.message).toContain('"orders_bills"');
    expect(error.details).toEqual({ collection: 'orders_bills', module: 'stock' });
  });

  it('refuses names that only look alike, and names without an owner', () => {
    const view = storageViewFor('stock', createMemoryStorage());

    for (const name of ['stock-x_levels', 'stocks_levels', 'levels', 'Stock_levels', '_levels'])
      expect(refusal(() => view.collection(name)).code).toBe('invalid-collection');
    expect(refusal(() => view.collection(undefined as unknown as string)).code).toBe(
      'invalid-collection',
    );
  });

  it('leaves a definition without a name to the storage, which refuses it', async () => {
    const view = storageViewFor('stock', createMemoryStorage());

    await expect(
      view.defineCollection({ schemaVersion: 1, fields: {} } as unknown as CollectionDef),
    ).rejects.toMatchObject({
      code: 'invalid-collection',
      message: expect.stringContaining('"name"'),
    });
  });

  it("shares the provider's transactions: one module's transaction carries another module's work", async () => {
    const storage = createMemoryStorage();
    const stock = storageViewFor('stock', storage);
    const orders = storageViewFor('orders', storage);
    await stock.defineCollection(levels);
    await orders.defineCollection(bills);
    await storage.migrate();

    await expect(
      orders.transaction(async (tx) => {
        await orders.collection<Bill>('orders_bills').insert({ id: 'b1', total: 350 }, { tx });
        await stock.collection<Level>('stock_levels').insert({ id: 'cola', qty: 1 }, { tx });
        throw new Error('undo both');
      }),
    ).rejects.toThrow('undo both');
    expect(await storage.collection('orders_bills').list()).toEqual([]);
    expect(await storage.collection('stock_levels').list()).toEqual([]);
  });

  it("passes everything else on to the provider, on the provider (migrate, a storage's own members)", async () => {
    class Store {
      readonly kind = 'test';
      migrated = 0;
      async migrate() {
        this.migrated++;
      }
      size() {
        return this.kind.length;
      }
    }
    const store = new Store();
    const view = storageViewFor('stock', store as unknown as StorageProvider) as unknown as Store;

    await view.migrate();
    expect(store.migrated).toBe(1);
    expect(view.size()).toBe(4);
    expect(view.kind).toBe('test');
    expect(view.size).toBe(view.size); // the same function every time
  });

  it('works for a provider that is a frozen object', async () => {
    const memory = createMemoryStorage();
    const provider: StorageProvider = {
      defineCollection: (definition) => memory.defineCollection(definition),
      migrate: () => memory.migrate(),
      collection: <R extends BaseRecord>(name: string) => memory.collection<R>(name),
      transaction: <R>(work: (tx: Tx) => Promise<R>) => memory.transaction(work),
    };
    const view = storageViewFor('stock', Object.freeze(provider));

    await view.defineCollection(levels);
    await view.migrate();
    expect(await view.collection<Level>('stock_levels').list()).toEqual([]);
    expect(() => view.collection('orders_bills')).toThrow('may only define and use its own');
    expect(Object.keys(view).sort()).toEqual([
      'collection',
      'defineCollection',
      'migrate',
      'transaction',
    ]);
  });

  it('gives a storage that is not an object as it is', () => {
    expect(storageViewFor('stock', 'impl')).toBe('impl');
    expect(storageViewFor('stock', null)).toBeNull();
  });
});
