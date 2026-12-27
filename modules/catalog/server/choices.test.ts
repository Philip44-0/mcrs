import type { Orderable } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startCatalog, stopAll } from './testing';

afterEach(stopAll);

/** Food > Mains > Schnitzel (with two choices), Soup. */
async function menu() {
  const app = await startCatalog();
  const food = await app.admin.category('Food');
  const mains = await app.admin.category('Mains', food.id);
  const schnitzel = await app.admin.item(mains.id, 'Schnitzel', 900);
  const soup = await app.admin.item(mains.id, 'Soup', 400);
  const choice = async (name: string, priceCents: number, parentId = schnitzel.id) => {
    const answer = await app.call('POST', '/items', 'admin', { parentId, name, priceCents });
    if (answer.status !== 201) throw new Error(JSON.stringify(answer.body));
    return answer.body.item as { id: string };
  };
  const chips = await choice('Schnitzel with chips', 1200);
  const salad = await choice('Schnitzel with salad', 1100);
  const orderables = async () =>
    (await app.call('GET', `/categories/${mains.id}/orderables`, 'waiter')).body
      .orderables as Orderable[];
  return { ...app, food, mains, schnitzel, soup, chips, salad, choice, orderables };
}

describe('item choices (#180)', () => {
  it('are items under an item, in its sub-category, with their own name and price', async () => {
    const { call, mains, schnitzel, chips } = await menu();

    const items = (await call('GET', `/categories/${mains.id}/items`, 'admin')).body.items;

    expect(items.find((item: { id: string }) => item.id === chips.id)).toMatchObject({
      parentId: schnitzel.id,
      categoryId: mains.id,
      name: 'Schnitzel with chips',
      priceCents: 1200,
      sortOrder: 0,
    });
    expect(items.find((item: { id: string }) => item.id === schnitzel.id).parentId).toBeUndefined();
  });

  it('cannot have choices of their own, nor hang under nothing, nor move away alone', async () => {
    const { call, mains, food, chips } = await menu();
    const under = (parentId: string) =>
      call('POST', '/items', 'admin', { parentId, name: 'X', priceCents: 1 });

    expect((await under(chips.id)).body.error.code).toBe('catalog.tooDeep');
    expect((await under('nope')).body.error.code).toBe('catalog.itemNotFound');
    const desserts = (
      await call('POST', '/categories', 'admin', { name: 'Desserts', parentId: food.id })
    ).body.category;
    const moved = await call('PATCH', `/items/${chips.id}`, 'admin', { categoryId: desserts.id });
    expect(moved.status).toBe(400);
    expect(mains.id).not.toBe(desserts.id);
  });

  it('are handed to waiters below their item, not next to it', async () => {
    const { orderables, schnitzel, chips, salad } = await menu();

    const list = await orderables();

    expect(list.map((item) => item.name)).toEqual(['Schnitzel', 'Soup']);
    expect(list[0]!.available).toBe(true);
    expect(list[0]!.choices).toMatchObject([
      { id: chips.id, parentId: schnitzel.id, name: 'Schnitzel with chips', priceCents: 1200 },
      { id: salad.id, parentId: schnitzel.id, name: 'Schnitzel with salad', priceCents: 1100 },
    ]);
    expect(list[1]!.choices).toBeUndefined();
  });

  it('go through the list filters one by one, with their parentId', async () => {
    const { orderables, hooks, schnitzel, salad } = await menu();
    hooks
      .scoped('other')
      .filter('catalog.items.list', (items) =>
        items.map((item) =>
          item.parentId === schnitzel.id && item.id === salad.id
            ? { ...item, available: false, unavailableReason: 'sold-out' }
            : item,
        ),
      );

    const [first] = await orderables();

    expect(first!.choices!.map((choice) => choice.available)).toEqual([true, false]);
  });

  it('make their item something to choose from: only they can be ordered', async () => {
    const { provider, schnitzel, chips } = await menu();

    expect(await provider().getOrderable(schnitzel.id)).toMatchObject({
      available: false,
      unavailableReason: 'has-choices',
    });
    expect(await provider().getOrderable(chips.id)).toMatchObject({
      available: true,
      parentId: schnitzel.id,
      path: ['Food', 'Mains'],
    });
  });

  it('are switched off with their item', async () => {
    const { call, provider, orderables, schnitzel, chips } = await menu();
    await call('PATCH', `/items/${schnitzel.id}`, 'admin', { active: false });

    expect((await provider().getOrderable(chips.id))!.available).toBe(false);
    const [first] = await orderables();
    expect(first!.available).toBe(false);
    expect(first!.choices!.every((choice) => !choice.available)).toBe(true);
  });

  it('leave a plain item again when the last one is removed', async () => {
    const { call, provider, orderables, schnitzel, chips, salad } = await menu();
    await call('DELETE', `/items/${chips.id}`, 'admin');
    await call('DELETE', `/items/${salad.id}`, 'admin');

    expect((await provider().getOrderable(schnitzel.id))!.available).toBe(true);
    expect((await orderables())[0]!.choices).toBeUndefined();
  });

  it('are removed and moved together with their item', async () => {
    const { call, provider, food, schnitzel, chips, salad } = await menu();
    const other = (
      await call('POST', '/categories', 'admin', { name: 'Specials', parentId: food.id })
    ).body.category;

    await call('PATCH', `/items/${schnitzel.id}`, 'admin', { categoryId: other.id });
    expect((await provider().getOrderable(chips.id))!.path).toEqual(['Food', 'Specials']);

    await call('DELETE', `/items/${schnitzel.id}`, 'admin');
    expect(await provider().getOrderable(chips.id)).toBeNull();
    expect(await provider().getOrderable(salad.id)).toBeNull();
  });

  it('keep their own order under their item', async () => {
    const { call, mains, schnitzel, soup, chips, salad, orderables } = await menu();

    const choices = await call('POST', '/reorder', 'admin', {
      parentId: schnitzel.id,
      orderedIds: [salad.id, chips.id],
    });
    const items = await call('POST', '/reorder', 'admin', {
      parentId: mains.id,
      orderedIds: [soup.id, schnitzel.id],
    });

    expect(choices.status).toBeLessThan(300);
    expect(items.status).toBeLessThan(300);
    const list = await orderables();
    expect(list.map((item) => item.name)).toEqual(['Soup', 'Schnitzel']);
    expect(list[1]!.choices!.map((choice) => choice.id)).toEqual([salad.id, chips.id]);
  });

  it('do not count as items of a category', async () => {
    const { call, food } = await menu();

    const contents = await call('GET', `/categories/${food.id}/contents`, 'admin');

    expect(contents.body).toEqual({ subCategories: 1, items: 2 });
  });
});

describe('the switch catalog.choices (#242)', () => {
  it('refuses a new choice when off, and changes nothing; items and old choices stay', async () => {
    const app = await startCatalog(createMemoryStorage(), ['catalog.choices']);
    const food = await app.admin.category('Food');
    const mains = await app.admin.category('Mains', food.id);
    const schnitzel = await app.admin.item(mains.id, 'Schnitzel', 900);

    const refused = await app.call('POST', '/items', 'admin', {
      parentId: schnitzel.id,
      name: 'Schnitzel with chips',
      priceCents: 1200,
    });

    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('features.off');
    const items = (await app.call('GET', `/categories/${mains.id}/items`, 'admin')).body.items;
    expect(items.map((item: { name: string }) => item.name)).toEqual(['Schnitzel']);
  });
});
