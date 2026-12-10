import type { Orderable } from '@mcrs/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { startCatalog, stopAll } from './testing';

afterEach(stopAll);

/** Food > Mains. Prices are optional (#219): empty is no price, 0 is free. */
async function menu() {
  const app = await startCatalog();
  const food = await app.admin.category('Food');
  const mains = await app.admin.category('Mains', food.id);
  const create = async (body: Record<string, unknown>) =>
    app.call('POST', '/items', 'admin', { categoryId: mains.id, ...body });
  const made = async (body: Record<string, unknown>) => {
    const answer = await create(body);
    if (answer.status !== 201) throw new Error(JSON.stringify(answer.body));
    return answer.body.item as { id: string; priceCents: number | null };
  };
  const orderables = async () =>
    (await app.call('GET', `/categories/${mains.id}/orderables`, 'waiter')).body
      .orderables as Orderable[];
  return { ...app, mains, create, made, orderables };
}

describe('items without a price (#219)', () => {
  it('can be created and saved without a price, and the price can be cleared again', async () => {
    const { create, call, made } = await menu();

    const none = await create({ name: 'Schnitzel' });
    const nullPrice = await create({ name: 'Soup', priceCents: null });
    const free = await made({ name: 'Water', priceCents: 0 });

    expect(none.status).toBe(201);
    expect(none.body.item.priceCents).toBeNull();
    expect(nullPrice.body.item.priceCents).toBeNull();
    expect(free.priceCents).toBe(0); // free is not the same as no price
    const cleared = await call('PATCH', `/items/${free.id}`, 'admin', { priceCents: null });
    expect(cleared.body.item.priceCents).toBeNull();
    const set = await call('PATCH', `/items/${free.id}`, 'admin', { priceCents: 250 });
    expect(set.body.item.priceCents).toBe(250);
  });

  it('still refuse prices that are not whole non-negative cents', async () => {
    const { create } = await menu();

    for (const priceCents of [-1, 1.5, '9', 10_000_001])
      expect((await create({ name: 'X', priceCents })).body.error.code).toBe(
        'catalog.invalidPrice',
      );
  });

  it('are hidden from waiters, and the provider says that they cannot be ordered', async () => {
    const { made, orderables, provider } = await menu();
    const nothing = await made({ name: 'Soup' });
    await made({ name: 'Water', priceCents: 0 });

    expect((await orderables()).map((item) => item.name)).toEqual(['Water']);
    expect(await provider().getOrderable(nothing.id)).toMatchObject({
      available: false,
      unavailableReason: 'no-price',
    });
  });
});

describe('choices that use the price of their item (#219)', () => {
  async function schnitzel() {
    const app = await menu();
    const item = await app.made({ name: 'Schnitzel', priceCents: 900 });
    const choice = (body: Record<string, unknown>) => app.made({ parentId: item.id, ...body });
    return { ...app, item, choice };
  }

  it('use their own price when it is a number, the price of the item when it is empty', async () => {
    const { choice, orderables, item } = await schnitzel();
    const plain = await choice({ name: 'Schnitzel with salad' });
    await choice({ name: 'Schnitzel with chips', priceCents: 1200 });
    await choice({ name: 'Schnitzel, free', priceCents: 0 });

    const [entry] = await orderables();
    expect(entry!.choices!.map((c) => [c.name, c.priceCents])).toEqual([
      ['Schnitzel with salad', 900],
      ['Schnitzel with chips', 1200],
      ['Schnitzel, free', 0],
    ]);
    // The API keeps what was saved: no price stays empty.
    expect(plain.priceCents).toBeNull();
    expect(item.priceCents).toBe(900);
  });

  it('follow when the price of the item changes', async () => {
    const { choice, orderables, call, item, provider } = await schnitzel();
    const salad = await choice({ name: 'Schnitzel with salad' });
    await choice({ name: 'Schnitzel with chips', priceCents: 1200 });

    await call('PATCH', `/items/${item.id}`, 'admin', { priceCents: 1000 });

    const [entry] = await orderables();
    expect(entry!.choices!.map((c) => c.priceCents)).toEqual([1000, 1200]);
    expect((await provider().getOrderable(salad.id))!.priceCents).toBe(1000);
  });

  it('cannot be ordered, and are hidden, when neither they nor their item have a price', async () => {
    const { choice, orderables, call, item, provider } = await schnitzel();
    const salad = await choice({ name: 'Schnitzel with salad' });
    await choice({ name: 'Schnitzel with chips', priceCents: 1200 });

    await call('PATCH', `/items/${item.id}`, 'admin', { priceCents: null }); // allowed

    const [entry] = await orderables();
    expect(entry!.choices!.map((c) => c.name)).toEqual(['Schnitzel with chips']);
    expect(await provider().getOrderable(salad.id)).toMatchObject({
      available: false,
      unavailableReason: 'no-price',
    });
  });

  it('hide the item too when none of its choices can be ordered', async () => {
    const { choice, orderables, call, item } = await schnitzel();
    await choice({ name: 'Schnitzel with salad' });
    await call('PATCH', `/items/${item.id}`, 'admin', { priceCents: null });

    expect(await orderables()).toEqual([]);
  });

  it('need no price on the item, when every choice has its own', async () => {
    const { made, orderables } = await menu();
    const item = await made({ name: 'Pizza' });
    await made({ parentId: item.id, name: 'Margherita', priceCents: 800 });

    const [entry] = await orderables();

    expect(entry!.name).toBe('Pizza');
    expect(entry!.choices!.map((c) => c.priceCents)).toEqual([800]);
  });
});
