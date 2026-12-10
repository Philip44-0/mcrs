import type { StorageProvider } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startCatalog, stopAll } from './testing';

afterEach(stopAll);

/** Drinks > Soft drinks > Cola (3.50), Water (2.00); Food > Mains. */
async function menu() {
  const app = await startCatalog();
  const drinks = await app.admin.category('Drinks');
  const food = await app.admin.category('Food');
  const soft = await app.admin.category('Soft drinks', drinks.id);
  const mains = await app.admin.category('Mains', food.id);
  const cola = await app.admin.item(soft.id, 'Cola', 350);
  const water = await app.admin.item(soft.id, 'Water', 200);
  return { ...app, drinks, food, soft, mains, cola, water };
}

/** A memory storage that counts the categories read one by one (`get`). */
function countingCategoryReads() {
  const reads = { count: 0 };
  const memory = createMemoryStorage();
  const storage = new Proxy(memory, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== 'collection') return typeof value === 'function' ? value.bind(target) : value;
      return (name: string) => {
        const collection = target.collection(name);
        if (name !== 'catalog_categories') return collection;
        return new Proxy(collection, {
          get(inner, method) {
            const found = Reflect.get(inner, method);
            if (typeof found !== 'function') return found;
            return (...args: unknown[]) => {
              if (method === 'get') reads.count++;
              return found.apply(inner, args);
            };
          },
        });
      };
    },
  }) as StorageProvider;
  return { storage, reads };
}

describe('categories', () => {
  it('form a tree of two levels through parentId, in the order they were added', async () => {
    const { call, drinks, food, soft } = await menu();

    const top = await call('GET', '/categories', 'waiter');
    expect(top.status).toBe(200);
    expect(top.body.categories.map((c: { name: string }) => c.name)).toEqual(['Drinks', 'Food']);
    expect(top.body.categories[0]).toEqual({
      id: drinks.id,
      name: 'Drinks',
      parentId: null,
      active: true,
      sortOrder: 0,
      rev: 1,
    });
    expect(top.body.categories[1].sortOrder).toBe(1);

    const children = await call('GET', `/categories?parentId=${drinks.id}`, 'waiter');
    expect(children.body.categories).toEqual([
      { id: soft.id, name: 'Soft drinks', parentId: drinks.id, active: true, sortOrder: 0, rev: 1 },
    ]);
    expect((await call('GET', `/categories/${food.id}`, 'waiter')).body.category.name).toBe('Food');
  });

  it('refuse a third level and unknown parents', async () => {
    const { call, soft } = await menu();

    const third = await call('POST', '/categories', 'admin', {
      name: 'Too deep',
      parentId: soft.id,
    });
    expect(third.status).toBe(400);
    expect(third.body.error.code).toBe('catalog.tooDeep');
    const unknown = await call('POST', '/categories', 'admin', { name: 'X', parentId: 'nope' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('catalog.categoryNotFound');
  });

  it('can be renamed and deactivated', async () => {
    const { call, food } = await menu();

    const changed = await call('PATCH', `/categories/${food.id}`, 'admin', {
      name: 'Meals',
      active: false,
    });

    expect(changed.status).toBe(200);
    expect(changed.body.category).toMatchObject({ name: 'Meals', active: false });
  });

  it('check names', async () => {
    const { call, food } = await menu();

    for (const name of ['', '   ', 'x'.repeat(101), 42])
      expect((await call('POST', '/categories', 'admin', { name })).body.error.code).toBe(
        'catalog.invalidName',
      );
    expect(
      (await call('PATCH', `/categories/${food.id}`, 'admin', { parentId: null })).status,
    ).toBe(400);
  });
});

describe('items', () => {
  it('have a name, a price in cents, active and sortOrder', async () => {
    const { call, soft, cola, water } = await menu();

    const items = await call('GET', `/categories/${soft.id}/items`, 'waiter');

    expect(items.status).toBe(200);
    expect(items.body.items).toEqual([
      {
        id: cola.id,
        categoryId: soft.id,
        name: 'Cola',
        priceCents: 350,
        active: true,
        sortOrder: 0,
        rev: 1,
      },
      {
        id: water.id,
        categoryId: soft.id,
        name: 'Water',
        priceCents: 200,
        active: true,
        sortOrder: 1,
        rev: 1,
      },
    ]);
    expect((await call('GET', `/items/${cola.id}`, 'waiter')).body.item.name).toBe('Cola');
  });

  it('belong to a sub-category, not to a top-level category', async () => {
    const { call, drinks } = await menu();

    const answer = await call('POST', '/items', 'admin', {
      categoryId: drinks.id,
      name: 'Beer',
      priceCents: 400,
    });

    expect(answer.status).toBe(400);
    expect(answer.body.error.code).toBe('catalog.notASubCategory');
  });

  it('need a price of whole cents, from 0 to 100000.00, or none (#219)', async () => {
    const { call, soft } = await menu();

    for (const priceCents of [-1, 1.5, '350', 10_000_001])
      expect(
        (await call('POST', '/items', 'admin', { categoryId: soft.id, name: 'X', priceCents })).body
          .error.code,
      ).toBe('catalog.invalidPrice');
    expect(
      (await call('POST', '/items', 'admin', { categoryId: soft.id, name: 'Free', priceCents: 0 }))
        .status,
    ).toBe(201);
  });

  it('can be changed, moved to another sub-category, and deactivated', async () => {
    const { call, cola, mains } = await menu();

    const changed = await call('PATCH', `/items/${cola.id}`, 'admin', {
      name: 'Cola zero',
      priceCents: 380,
      categoryId: mains.id,
      active: false,
    });

    expect(changed.body.item).toMatchObject({
      name: 'Cola zero',
      priceCents: 380,
      categoryId: mains.id,
      active: false,
      sortOrder: 0, // at the end of its new sub-category
    });
  });
});

describe('deleting', () => {
  it('removes items, and categories only when they are empty', async () => {
    const { call, soft, cola, water, drinks } = await menu();

    const notEmpty = await call('DELETE', `/categories/${soft.id}`, 'admin');
    expect(notEmpty.status).toBe(409);
    expect(notEmpty.body.error.code).toBe('catalog.notEmpty');

    expect((await call('DELETE', `/items/${cola.id}`, 'admin')).status).toBe(204);
    expect((await call('DELETE', `/items/${water.id}`, 'admin')).status).toBe(204);
    expect((await call('GET', `/categories/${soft.id}/items`, 'waiter')).body.items).toEqual([]);
    expect((await call('GET', `/items/${cola.id}`, 'waiter')).status).toBe(404);
    expect((await call('DELETE', `/categories/${soft.id}`, 'admin')).status).toBe(204);
    expect((await call('DELETE', `/categories/${drinks.id}`, 'admin')).status).toBe(204);
    expect((await call('GET', '/categories', 'waiter')).body.categories).toHaveLength(1);
  });
});

describe('access', () => {
  it('lets logged-in users read and only admins write', async () => {
    const { call, soft, cola } = await menu();
    const writes: Array<[string, string, unknown]> = [
      ['POST', '/categories', { name: 'X' }],
      ['PATCH', `/categories/${soft.id}`, { name: 'X' }],
      ['DELETE', `/categories/${soft.id}`, undefined],
      ['POST', '/items', { categoryId: soft.id, name: 'X', priceCents: 1 }],
      ['PATCH', `/items/${cola.id}`, { name: 'X' }],
      ['DELETE', `/items/${cola.id}`, undefined],
      ['POST', '/reorder', { parentId: null, orderedIds: [] }],
    ];

    for (const [method, path, body] of writes) {
      expect((await call(method, path, undefined, body)).status).toBe(401);
      expect((await call(method, path, 'waiter', body)).status).toBe(403);
    }
    expect((await call('GET', '/categories')).status).toBe(401);
    expect((await call('GET', '/categories', 'waiter')).status).toBe(200);
  });
});

describe('reordering', () => {
  it('puts categories, sub-categories and items in the given order', async () => {
    const { call, drinks, food, soft, cola, water } = await menu();

    expect(
      (
        await call('POST', '/reorder', 'admin', {
          parentId: null,
          orderedIds: [food.id, drinks.id],
        })
      ).status,
    ).toBe(204);
    await call('POST', '/reorder', 'admin', { parentId: soft.id, orderedIds: [water.id, cola.id] });

    expect(
      (await call('GET', '/categories', 'waiter')).body.categories.map(
        (c: { name: string }) => c.name,
      ),
    ).toEqual(['Food', 'Drinks']);
    expect(
      (await call('GET', `/categories/${soft.id}/items`, 'waiter')).body.items.map(
        (i: { name: string }) => i.name,
      ),
    ).toEqual(['Water', 'Cola']);
  });

  it('needs exactly the children of the parent', async () => {
    const { call, drinks, food, cola } = await menu();

    for (const orderedIds of [[drinks.id], [drinks.id, food.id, cola.id], [drinks.id, drinks.id]]) {
      const answer = await call('POST', '/reorder', 'admin', { parentId: null, orderedIds });
      expect(answer.status).toBe(400);
      expect(answer.body.error.code).toBe('catalog.invalidOrder');
    }
  });
});

describe('the catalog@1 contract', () => {
  it('gives an orderable item with its path', async () => {
    const { provider, cola } = await menu();

    expect(await provider().getOrderable(cola.id)).toEqual({
      id: cola.id,
      name: 'Cola',
      priceCents: 350,
      available: true,
      path: ['Drinks', 'Soft drinks'],
    });
    expect(await provider().getOrderable('nope')).toBeNull();
  });

  it('marks items unavailable when they or a category above them are deactivated', async () => {
    const { provider, call, cola, water, drinks } = await menu();

    await call('PATCH', `/items/${cola.id}`, 'admin', { active: false });
    expect(await provider().getOrderable(cola.id)).toMatchObject({
      available: false,
      unavailableReason: 'inactive',
    });
    expect((await provider().getOrderable(water.id))?.available).toBe(true);

    await call('PATCH', `/categories/${drinks.id}`, 'admin', { active: false });
    expect((await provider().getOrderable(water.id))?.unavailableReason).toBe('inactive');
  });

  it('lists the orderables of a sub-category through the filter catalog.items.list', async () => {
    const { provider, hooks, soft, cola } = await menu();
    hooks
      .scoped('stock')
      .filter('catalog.items.list', (items) =>
        items.map((item) =>
          item.id === cola.id ? { ...item, available: false, unavailableReason: 'sold-out' } : item,
        ),
      );

    const items = await provider().listOrderables(soft.id);

    expect(items.map((item) => [item.name, item.available, item.unavailableReason])).toEqual([
      ['Cola', false, 'sold-out'],
      ['Water', true, undefined],
    ]);
  });

  it('lists switched-off items as unavailable, also through a switched-off category', async () => {
    const { provider, call, soft, cola, drinks } = await menu();

    await call('PATCH', `/items/${cola.id}`, 'admin', { active: false });
    expect(
      (await provider().listOrderables(soft.id)).map((i) => [
        i.name,
        i.available,
        i.unavailableReason,
      ]),
    ).toEqual([
      ['Cola', false, 'inactive'],
      ['Water', true, undefined],
    ]);

    await call('PATCH', `/categories/${drinks.id}`, 'admin', { active: false });
    expect((await provider().listOrderables(soft.id)).every((i) => !i.available)).toBe(true);
  });

  it('reads the categories of a list once, not once per item', async () => {
    const { storage, reads } = countingCategoryReads();
    const { admin, provider } = await startCatalog(storage);
    const drinks = await admin.category('Drinks');
    const soft = await admin.category('Soft drinks', drinks.id);
    for (let index = 0; index < 20; index++) await admin.item(soft.id, `Item ${index}`, 100);

    reads.count = 0;
    const items = await provider().listOrderables(soft.id);

    expect(items).toHaveLength(20);
    expect(
      items.every((item) => item.available && item.path.join(' > ') === 'Drinks > Soft drinks'),
    ).toBe(true);
    expect(reads.count).toBe(2); // the sub-category and its parent
  });

  it('reorders through the contract too', async () => {
    const { provider, call, soft, cola, water } = await menu();

    await provider().reorder(soft.id, [water.id, cola.id]);

    expect((await call('GET', `/categories/${soft.id}/items`, 'waiter')).body.items[0].name).toBe(
      'Water',
    );
    await expect(provider().reorder(soft.id, [water.id])).rejects.toMatchObject({
      code: 'catalog.invalidOrder',
    });
  });

  it('tells others when an item is created, changed or removed', async () => {
    const { events, admin, call, soft } = await menu();
    const seen: string[] = [];
    for (const name of ['catalog.item.created', 'catalog.item.updated', 'catalog.item.removed'])
      events
        .scoped('live')
        .on(name, (payload) => void seen.push(`${name} ${(payload as { itemId: string }).itemId}`));

    const beer = await admin.item(soft.id, 'Beer', 400);
    await call('PATCH', `/items/${beer.id}`, 'admin', { priceCents: 420 });
    await call('DELETE', `/items/${beer.id}`, 'admin');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(seen).toEqual([
      `catalog.item.created ${beer.id}`,
      `catalog.item.updated ${beer.id}`,
      `catalog.item.removed ${beer.id}`,
    ]);
  });
});

describe('editing at the same time', () => {
  it('reports a change that happened meanwhile, when ifRev is given', async () => {
    const { call, cola, soft } = await menu();
    const seen = (await call('GET', `/items/${cola.id}`, 'admin')).body.item;
    expect(seen.rev).toBe(1);

    await call('PATCH', `/items/${cola.id}`, 'admin', { priceCents: 380, ifRev: 1 });
    const late = await call('PATCH', `/items/${cola.id}`, 'admin', { name: 'Coke', ifRev: 1 });

    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('catalog.conflict');
    expect(late.body.error.details).toMatchObject({ expected: 1, actual: 2 });
    expect((await call('GET', `/items/${cola.id}`, 'admin')).body.item).toMatchObject({
      name: 'Cola',
      priceCents: 380,
      rev: 2,
    });

    const category = await call('PATCH', `/categories/${soft.id}`, 'admin', {
      name: 'X',
      ifRev: 7,
    });
    expect(category.body.error.code).toBe('catalog.conflict');
    expect((await call('PATCH', `/categories/${soft.id}`, 'admin', { ifRev: 'one' })).status).toBe(
      400,
    );
  });
});

describe('deleting with contents', () => {
  it('tells what a category contains', async () => {
    const { call, drinks, soft, admin } = await menu();
    await admin.category('Beer', drinks.id);

    expect((await call('GET', `/categories/${drinks.id}/contents`, 'admin')).body).toEqual({
      subCategories: 2,
      items: 2,
    });
    expect((await call('GET', `/categories/${soft.id}/contents`, 'admin')).body).toEqual({
      subCategories: 0,
      items: 2,
    });
    expect((await call('GET', `/categories/${soft.id}/contents`, 'waiter')).status).toBe(403);
  });

  it('refuses a non-empty category without withContents, and says what is inside', async () => {
    const { call, drinks } = await menu();

    const refused = await call('DELETE', `/categories/${drinks.id}`, 'admin');

    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatchObject({
      code: 'catalog.notEmpty',
      details: { subCategories: 1, items: 2 },
    });
  });

  it('deletes a category with everything in it, softly, and tells about every item', async () => {
    const { call, drinks, food, soft, cola, water, storage, events } = await menu();
    const removed: string[] = [];
    events
      .scoped('live')
      .on(
        'catalog.item.removed',
        (payload) => void removed.push((payload as { itemId: string }).itemId),
      );

    const answer = await call('DELETE', `/categories/${drinks.id}?withContents=true`, 'admin');

    expect(answer.status).toBe(204);
    expect(
      (await call('GET', '/categories', 'admin')).body.categories.map((c: { id: string }) => c.id),
    ).toEqual([food.id]);
    expect((await call('GET', `/items/${cola.id}`, 'admin')).status).toBe(404);
    // Soft: still in storage, only marked as removed.
    const kept = await storage.collection('catalog_items').get(water.id, { includeDeleted: true });
    expect(kept?.deletedAt).not.toBeNull();
    expect(
      await storage.collection('catalog_categories').get(soft.id, { includeDeleted: true }),
    ).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(removed.sort()).toEqual([cola.id, water.id].sort());
  });
});

describe('a stable order', () => {
  it('falls back to the creation time when two entries have the same sortOrder', async () => {
    const { call, storage, soft, cola, water } = await menu();
    // Both at the same place (as after an import or a crash between two updates).
    await storage.collection('catalog_items').update(water.id, { sortOrder: 0 });

    const first = await call('GET', `/categories/${soft.id}/items`, 'waiter');
    const again = await call('GET', `/categories/${soft.id}/items`, 'waiter');

    // Creation time first, then the id (both may be created in the same millisecond).
    const records = await storage
      .collection('catalog_items')
      .list({ where: { categoryId: soft.id } });
    const expected = records
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((record) => record.id);
    const names = (answer: typeof first) => answer.body.items.map((i: { id: string }) => i.id);
    expect(new Set(expected)).toEqual(new Set([cola.id, water.id]));
    expect(names(first)).toEqual(expected);
    expect(names(again)).toEqual(expected);
  });

  it('is the same order for admins and for waiters (listOrderables)', async () => {
    const { call, provider, soft, cola, water } = await menu();
    await call('POST', '/reorder', 'admin', { parentId: soft.id, orderedIds: [water.id, cola.id] });

    const admin = (await call('GET', `/categories/${soft.id}/items`, 'admin')).body.items;
    const waiter = await provider().listOrderables(soft.id);

    expect(admin.map((i: { id: string }) => i.id)).toEqual([water.id, cola.id]);
    expect(waiter.map((i) => i.id)).toEqual([water.id, cola.id]);
  });
});

describe('GET /categories/:id/orderables (waiter screens)', () => {
  it('lists the items of a sub-category with their availability, in the admin order', async () => {
    const { call, soft, cola, water } = await menu();
    await call('POST', '/reorder', 'admin', { parentId: soft.id, orderedIds: [water.id, cola.id] });
    await call('PATCH', `/items/${cola.id}`, 'admin', { active: false });

    const answer = await call('GET', `/categories/${soft.id}/orderables`, 'waiter');

    expect(answer.status).toBe(200);
    expect(answer.body.orderables).toEqual([
      {
        id: water.id,
        name: 'Water',
        priceCents: 200,
        available: true,
        path: ['Drinks', 'Soft drinks'],
      },
      {
        id: cola.id,
        name: 'Cola',
        priceCents: 350,
        available: false,
        unavailableReason: 'inactive',
        path: ['Drinks', 'Soft drinks'],
      },
    ]);
  });

  it('goes through the filter catalog.items.list and gets the request', async () => {
    const { call, hooks, soft, cola } = await menu();
    let gotRequest = false;
    hooks.scoped('stock').filter('catalog.items.list', (items, request) => {
      gotRequest = request !== undefined;
      return items.map((item) =>
        item.id === cola.id ? { ...item, available: false, unavailableReason: 'sold-out' } : item,
      );
    });

    const answer = await call('GET', `/categories/${soft.id}/orderables`, 'waiter');

    expect(answer.body.orderables[0]).toMatchObject({
      name: 'Cola',
      unavailableReason: 'sold-out',
    });
    expect(gotRequest).toBe(true);
  });

  it('answers 404 for an unknown category and 401 without a login', async () => {
    const { call, soft } = await menu();

    expect((await call('GET', '/categories/nope/orderables', 'waiter')).status).toBe(404);
    expect((await call('GET', `/categories/${soft.id}/orderables`)).status).toBe(401);
  });
});

describe('live updates', () => {
  it('push catalog.changed after every change that succeeded, and not for reads or refusals', async () => {
    const { call, published, drinks, soft, cola } = await menu();
    published.length = 0;

    await call('GET', '/categories', 'waiter');
    await call('PATCH', `/items/${cola.id}`, 'admin', { active: false });
    await call('PATCH', `/categories/${drinks.id}`, 'admin', { name: 'Beverages' });
    await call('POST', '/reorder', 'admin', { parentId: soft.id, orderedIds: ['nope'] }); // 400
    await call('PATCH', `/items/${cola.id}`, 'waiter', { active: true }); // 403

    expect(published).toEqual([
      { topic: 'catalog.changed', payload: null },
      { topic: 'catalog.changed', payload: null },
    ]);
  });
});
