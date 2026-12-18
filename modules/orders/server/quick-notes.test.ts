import { readFileSync } from 'node:fs';
import { checkModuleValues } from '@mcrs/core-server';
import { Reject, type SettingsProvider, type TableInfo } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table: TableInfo = { id: 't1', label: 'B1', active: true, sortOrder: 0, rev: 1 };
const manifest = JSON.parse(readFileSync(new URL('../module.json', import.meta.url), 'utf8'));

const note = (id: string, text: string, categories: string[] = []) => ({ id, text, categories });

/** `settings@1` as the settings module gives it, with these values saved for `orders`. */
const settingsWith = (values: Record<string, unknown> | null): SettingsProvider => ({
  get: async (moduleId) => (moduleId === 'orders' ? values : null),
});

async function start(values: Record<string, unknown> | null = {}, withSettings = true) {
  return startOrders(
    [table],
    createMemoryStorage(),
    [],
    withSettings ? { 'settings@1': settingsWith(values) } : {},
  );
}

/** What the settings module does before it saves: it asks the guard (the transaction is not needed). */
const saving = (app: Awaited<ReturnType<typeof start>>, moduleId: string, values: unknown) =>
  app.hooks.runGuards('settings.values.saving', { moduleId, values });

describe('GET /api/orders/quick-notes (#229)', () => {
  it('gives the notes in their order, to waiters and admins', async () => {
    const notes = [note('a', 'no onions', ['c1']), note('b', 'well done'), note('c', 'no ice')];
    const app = await start({ quickNotes: notes });

    for (const as of ['waiter', 'admin']) {
      const answer = await app.call('GET', '/quick-notes', as);
      expect(answer.status).toBe(200);
      expect(answer.body).toEqual({ notes });
    }
  });

  it('is for staff only', async () => {
    const app = await start({ quickNotes: [note('a', 'no onions')] });

    expect((await app.call('GET', '/quick-notes')).status).toBe(401);
    expect((await app.call('GET', '/quick-notes', 'display')).status).toBe(403);
  });

  it('gives an empty list while nothing is saved, or without a settings module', async () => {
    for (const app of [await start(null), await start({}), await start({}, false)])
      expect((await app.call('GET', '/quick-notes', 'waiter')).body).toEqual({ notes: [] });
  });

  it('skips what is not a note, instead of failing', async () => {
    const app = await start({
      quickNotes: [note('a', 'no onions'), { id: 'b' }, 'x', null, note('c', '   ')],
    });

    expect((await app.call('GET', '/quick-notes', 'waiter')).body).toEqual({
      notes: [note('a', 'no onions')],
    });
  });
});

describe('the quickNotes setting (#229)', () => {
  const check = (quickNotes: unknown) => checkModuleValues(manifest, { quickNotes });

  it('takes notes with an id, a text and categories', () => {
    expect(check([note('a', 'no onions', ['c1']), note('b', 'x'.repeat(200))]).problems).toEqual(
      [],
    );
    expect(check([]).problems).toEqual([]);
  });

  it('refuses a text of 0 or more than 200 characters, and more than 50 notes', () => {
    expect(check([note('a', '')]).problems).not.toEqual([]);
    expect(check([note('a', 'x'.repeat(201))]).problems).not.toEqual([]);
    const fifty = Array.from({ length: 50 }, (_, i) => note(`n${i}`, `note ${i}`));
    expect(check(fifty).problems).toEqual([]);
    expect(check([...fifty, note('n50', 'one more')]).problems).not.toEqual([]);
  });

  it('refuses a note with unknown fields or without an id', () => {
    expect(check([{ id: 'a', text: 'x', categories: [], extra: 1 }]).problems).not.toEqual([]);
    expect(check([{ text: 'x', categories: [] }]).problems).not.toEqual([]);
  });
});

describe('the guard settings.values.saving (#229)', () => {
  const refused = async (app: Awaited<ReturnType<typeof start>>, quickNotes: unknown) => {
    try {
      await saving(app, 'orders', { quickNotes });
    } catch (error) {
      expect(error).toBeInstanceOf(Reject);
      return (error as Reject).code;
    }
    return null;
  };

  it('lets distinct notes through', async () => {
    const app = await start();

    expect(await refused(app, [note('a', 'no onions'), note('b', 'well done')])).toBeNull();
    expect(await refused(app, [])).toBeNull();
  });

  it('refuses the same text twice, whatever the case and the spaces around it', async () => {
    const app = await start();

    expect(await refused(app, [note('a', 'No onions'), note('b', ' no onions ')])).toBe(
      'orders.quickNotes.invalid',
    );
  });

  it('refuses a text that is empty once trimmed, and the same id twice', async () => {
    const app = await start();

    expect(await refused(app, [note('a', '   ')])).toBe('orders.quickNotes.invalid');
    expect(await refused(app, [note('a', 'x'), note('a', 'y')])).toBe('orders.quickNotes.invalid');
  });

  it('does not look at the settings of other modules, or at an orders save without notes', async () => {
    const app = await start();

    await expect(
      saving(app, 'output', { quickNotes: [note('a', 'x'), note('b', 'X')] }),
    ).resolves.toBeUndefined();
    await expect(saving(app, 'orders', {})).resolves.toBeUndefined();
  });
});
