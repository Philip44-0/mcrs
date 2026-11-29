import { afterEach, describe, expect, it } from 'vitest';
import { startTables, stopAll } from './testing';

afterEach(stopAll);

describe('tables', () => {
  it('have a free-form label, active and sortOrder, and are listed in their order', async () => {
    const { call, table } = await startTables();
    const b1 = await table('B1');
    await table('B2');
    await table('7');

    const list = await call('GET', '', 'waiter');

    expect(list.status).toBe(200);
    expect(list.body.tables.map((t: { label: string }) => t.label)).toEqual(['B1', 'B2', '7']);
    expect(list.body.tables[0]).toEqual({
      id: b1.id,
      label: 'B1',
      active: true,
      sortOrder: 0,
      rev: 1,
    });
    expect((await call('GET', `/${b1.id}`, 'waiter')).body.table.label).toBe('B1');
  });

  it('keep labels unique among the tables that are not deleted, in any case', async () => {
    const { call, table } = await startTables();
    const b1 = await table('B1');

    const taken = await call('POST', '', 'admin', { label: ' b1 ' });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe('tables.labelTaken');
    const b2 = await table('B2');
    expect((await call('PATCH', `/${b2.id}`, 'admin', { label: 'B1' })).status).toBe(409);

    // A deleted table frees its label.
    expect((await call('DELETE', `/${b1.id}`, 'admin')).status).toBe(204);
    expect((await call('POST', '', 'admin', { label: 'B1' })).status).toBe(201);
  });

  it('check the label', async () => {
    const { call } = await startTables();

    for (const label of ['', '   ', 'x'.repeat(21), 7, null])
      expect((await call('POST', '', 'admin', { label })).body.error.code).toBe(
        'tables.invalidLabel',
      );
  });

  it('can be renamed, switched off and deleted (softly)', async () => {
    const { call, table, storage } = await startTables();
    const t = await table('B1');

    const changed = await call('PATCH', `/${t.id}`, 'admin', {
      label: 'Bar 1',
      active: false,
    });
    expect(changed.body.table).toMatchObject({ label: 'Bar 1', active: false, rev: 2 });

    expect((await call('DELETE', `/${t.id}`, 'admin')).status).toBe(204);
    expect((await call('GET', `/${t.id}`, 'admin')).status).toBe(404);
    const kept = await storage.collection('tables_tables').get(t.id, { includeDeleted: true });
    expect(kept?.deletedAt).not.toBeNull();
  });

  it('report a change made meanwhile', async () => {
    const { call, table } = await startTables();
    const t = await table('B1');
    await call('PATCH', `/${t.id}`, 'admin', { label: 'B2', ifRev: 1 });

    const late = await call('PATCH', `/${t.id}`, 'admin', { label: 'B3', ifRev: 1 });

    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('tables.conflict');
  });

  it('can be put in order', async () => {
    const { call, table } = await startTables();
    const [a, b, c] = [await table('A'), await table('B'), await table('C')];

    expect(
      (await call('POST', '/reorder', 'admin', { orderedIds: [c.id, a.id, b.id] })).status,
    ).toBe(204);
    expect(
      (await call('GET', '', 'waiter')).body.tables.map((t: { label: string }) => t.label),
    ).toEqual(['C', 'A', 'B']);
    expect((await call('POST', '/reorder', 'admin', { orderedIds: [a.id] })).body.error.code).toBe(
      'tables.invalidOrder',
    );
  });

  it('let logged-in users read and only admins write', async () => {
    const { call, table } = await startTables();
    const t = await table('B1');

    for (const [method, path, body] of [
      ['POST', '', { label: 'X' }],
      ['PATCH', `/${t.id}`, { label: 'X' }],
      ['DELETE', `/${t.id}`, undefined],
      ['POST', '/reorder', { orderedIds: [t.id] }],
    ] as const) {
      expect((await call(method, path, undefined, body)).status).toBe(401);
      expect((await call(method, path, 'waiter', body)).status).toBe(403);
    }
    expect((await call('GET', '')).status).toBe(401);
  });
});

describe('the tables@1 contract', () => {
  it('lists the tables for the waiter, switched-off ones marked', async () => {
    const { provider, table, call } = await startTables();
    const b1 = await table('B1');
    const b2 = await table('B2');
    await call('PATCH', `/${b2.id}`, 'admin', { active: false });

    expect((await provider().listTables()).map((t) => [t.label, t.active])).toEqual([
      ['B1', true],
      ['B2', false],
    ]);
    expect(await provider().getTable(b1.id)).toMatchObject({ label: 'B1', active: true });
    expect(await provider().getTable('nope')).toBeNull();
  });

  it('tells others when a table changes', async () => {
    const { events, table, call } = await startTables();
    const seen: string[] = [];
    events
      .scoped('live')
      .on('tables.table.changed', (p) => void seen.push((p as { tableId: string }).tableId));

    const t = await table('B1');
    await call('PATCH', `/${t.id}`, 'admin', { label: 'B9' });
    await call('DELETE', `/${t.id}`, 'admin');
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(seen).toEqual([t.id, t.id, t.id]);
  });
});

describe('a stable order', () => {
  it('falls back to the creation time when two tables have the same sortOrder', async () => {
    const { call, table, storage, provider } = await startTables();
    const a = await table('A');
    const b = await table('B');
    await storage.collection('tables_tables').update(b.id, { sortOrder: 0 });

    // Creation time first, then the id (both may be created in the same millisecond).
    const expected = (await storage.collection('tables_tables').list({}))
      .toSorted((x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id))
      .map((record) => record.id);
    expect(new Set(expected)).toEqual(new Set([a.id, b.id]));
    const answer = await call('GET', '', 'waiter');
    expect(answer.body.tables.map((t: { id: string }) => t.id)).toEqual(expected);
    expect((await provider().listTables()).map((t) => t.id)).toEqual(expected);
  });
});

describe('live updates', () => {
  it('push tables.changed for every change, including a new order', async () => {
    const { call, table, published } = await startTables();
    const a = await table('A');
    const b = await table('B');
    await call('PATCH', `/${a.id}`, 'admin', { active: false });
    await call('POST', '/reorder', 'admin', { orderedIds: [b.id, a.id] });

    expect(published.map((p) => p.topic)).toEqual([
      'tables.changed',
      'tables.changed',
      'tables.changed',
      'tables.changed',
    ]);
    expect(published.map((p) => p.payload)).toEqual([
      { tableId: a.id },
      { tableId: b.id },
      { tableId: a.id },
      { tableId: null },
    ]);
  });
});
