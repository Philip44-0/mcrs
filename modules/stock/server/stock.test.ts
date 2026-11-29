import { MAX_STOCK, type Orderable } from '@mcrs/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { LEVELS, type LevelRecord } from './index';
import { startStock, stopAll } from './testing';
import { createMemoryStorage } from '@mcrs/shared/conformance';

afterEach(stopAll);

const item = (id: string, name: string): Orderable => ({
  id,
  name,
  priceCents: 350,
  available: true,
  path: [],
});

async function start() {
  const app = await startStock([item('cola', 'Cola'), item('beer', 'Beer')]);
  const changes: unknown[] = [];
  app.events.on('stock.changed', (change) => void changes.push(change));
  const set = (itemId: string, quantity: unknown, as = 'admin') =>
    app.call('PUT', `/levels/${itemId}`, as, { quantity });
  return { ...app, changes, set };
}

describe('stock levels', () => {
  it('are unlimited by default', async () => {
    const { call, provider } = await start();

    expect((await call('GET', '/levels/cola', 'waiter')).body).toEqual({
      level: { itemId: 'cola', quantity: null },
    });
    expect((await call('GET', '/levels', 'waiter')).body).toEqual({ levels: [] });
    expect(await provider().getLevel('cola')).toEqual({ itemId: 'cola', quantity: null });
  });

  it('can be set by admins, stored with the item id as record id, and announced', async () => {
    const { set, call, storage, events, changes, provider } = await start();

    const answer = await set('cola', 12);

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({ level: { itemId: 'cola', quantity: 12 } });
    const record = await storage.collection<LevelRecord>(LEVELS.name).get('cola');
    expect(record).toMatchObject({ id: 'cola', itemId: 'cola', quantity: 12 });
    expect((await call('GET', '/levels', 'waiter')).body.levels).toEqual([
      { itemId: 'cola', quantity: 12 },
    ]);
    expect(await provider().listLevels()).toEqual([{ itemId: 'cola', quantity: 12 }]);
    await events.idle();
    expect(changes).toEqual([{ itemId: 'cola', quantity: 12 }]);
  });

  it('can be changed again, and set back to unlimited with null or a blank value', async () => {
    const { set, call, events, changes } = await start();
    await set('cola', 5);
    await set('cola', 0);
    expect((await call('GET', '/levels/cola', 'waiter')).body.level.quantity).toBe(0);

    expect((await set('cola', '')).body.level.quantity).toBeNull();
    await set('beer', 3);
    await set('beer', null);

    expect((await call('GET', '/levels', 'waiter')).body.levels).toEqual([]);
    await events.idle();
    expect(changes.map((c) => (c as { quantity: unknown }).quantity)).toEqual([
      5,
      0,
      null,
      3,
      null,
    ]);
  });

  it('can be counted down with adjust on the item id, never below 0', async () => {
    const { set, storage } = await start();
    await set('cola', 2);
    const levels = storage.collection<LevelRecord>(LEVELS.name);

    expect((await levels.adjust('cola', 'quantity', -2, { min: 0 })).ok).toBe(true);
    expect((await levels.adjust('cola', 'quantity', -1, { min: 0 })).ok).toBe(false);
  });

  it('refuses bad quantities and unknown items', async () => {
    const { set } = await start();
    for (const bad of [-1, 1.5, MAX_STOCK + 1, '7', true, undefined]) {
      const answer = await set('cola', bad);
      expect(answer.status).toBe(400);
      expect(answer.body.error.code).toBe('stock.invalidQuantity');
    }
    const unknown = await set('nope', 1);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('stock.itemNotFound');
  });

  it('lets only admins set levels; logged-in users read them', async () => {
    const { set, call } = await start();

    expect((await set('cola', 1, 'waiter')).status).toBe(403);
    expect((await call('GET', '/levels'))?.status).toBe(401);
    expect((await call('GET', '/levels', 'waiter')).status).toBe(200);
  });
});

describe('the sold-out filter on catalog.items.list', () => {
  const list = (hooks: Awaited<ReturnType<typeof start>>['hooks'], ids: string[]) =>
    hooks.scoped('catalog').applyFilters(
      'catalog.items.list',
      ids.map((id) => item(id, id)),
    ) as Orderable[];

  it('marks items with nothing left as sold out, and only those', async () => {
    const { set, hooks } = await start();
    await set('cola', 0);
    await set('beer', 4);

    expect(
      list(hooks, ['cola', 'beer', 'wine']).map((i) => [i.id, i.available, i.unavailableReason]),
    ).toEqual([
      ['cola', false, 'sold-out'],
      ['beer', true, undefined],
      ['wine', true, undefined],
    ]);

    await set('cola', 2);
    expect(list(hooks, ['cola'])[0]!.available).toBe(true);
    await set('cola', 0);
    await set('cola', null);
    expect(list(hooks, ['cola'])[0]!.available).toBe(true);
  });

  it('keeps another reason when an item is unavailable anyway', async () => {
    const { set, hooks } = await start();
    await set('cola', 0);

    const [cola] = hooks
      .scoped('catalog')
      .applyFilters('catalog.items.list', [
        { ...item('cola', 'Cola'), available: false, unavailableReason: 'inactive' },
      ]) as Orderable[];

    expect(cola!.unavailableReason).toBe('inactive');
  });

  it('knows the levels again after a restart', async () => {
    const storage = createMemoryStorage();
    const first = await startStock([item('cola', 'Cola')], storage);
    await first.call('PUT', '/levels/cola', 'admin', { quantity: 0 });

    const second = await startStock([item('cola', 'Cola')], storage);

    const [cola] = second.hooks
      .scoped('catalog')
      .applyFilters('catalog.items.list', [item('cola', 'Cola')]) as Orderable[];
    expect(cola!.unavailableReason).toBe('sold-out');
    // The admin side keeps the real number.
    expect((await second.call('GET', '/levels/cola', 'admin')).body.level.quantity).toBe(0);
  });
});

describe('live updates', () => {
  it('push stock.changed with the new level', async () => {
    const { set, published } = await start();
    await set('cola', 4);
    await set('cola', null);

    expect(published).toEqual([
      { topic: 'stock.changed', payload: { itemId: 'cola', quantity: 4 } },
      { topic: 'stock.changed', payload: { itemId: 'cola', quantity: null } },
    ]);
  });
});
