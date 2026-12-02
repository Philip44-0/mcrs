import {
  createId,
  isReject,
  type Orderable,
  type TableInfo,
  type TillClosingCheck,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const period = { from: null, to: '2026-12-02T12:00:00.000Z' };

const table = (id: string, label: string): TableInfo => ({
  id,
  label,
  active: true,
  sortOrder: 0,
  rev: 1,
});
const cola: Orderable = {
  id: 'cola',
  name: 'Cola',
  priceCents: 350,
  available: true,
  path: ['Drinks'],
};

async function start() {
  const storage = createMemoryStorage();
  const app = await startOrders([table('t1', 'B1'), table('t2', 'B2')], storage, [cola]);
  const send = async (tableId: string) =>
    (
      await app.call('POST', `/bills/${tableId}/orders`, 'waiter', {
        id: createId(),
        lines: [{ itemId: 'cola', qty: 1 }],
      })
    ).body.order as { billId: string };
  /** Runs the guard as the till module would, inside a transaction. */
  const closing = async (force: boolean) => {
    const check: TillClosingCheck = { force, period, openBills: { count: 0 }, figures: {} };
    try {
      await storage.transaction((tx) =>
        app.hooks.scoped('till').runGuards('till.closing', check, tx),
      );
      return { check, refused: null };
    } catch (error) {
      if (!isReject(error)) throw error;
      return { check, refused: { code: error.code, details: error.details } };
    }
  };
  return { ...app, send, closing };
}

describe('closing the till (guard till.closing)', () => {
  it('lets the till close when no bill is open', async () => {
    const { closing } = await start();
    expect(await closing(false)).toEqual({
      check: { force: false, period, openBills: { count: 0 }, figures: {} },
      refused: null,
    });
  });

  it('refuses while bills are open and names their tables, in the order of the tables', async () => {
    const { send, call, closing } = await start();
    await send('t2');
    const { billId } = await send('t1');
    await send('t1');

    expect((await closing(false)).refused).toEqual({
      code: 'orders.openBills',
      details: { count: 2, tables: ['B1', 'B2'] },
    });

    await call('POST', `/bills/${billId}/pay`, 'waiter', {});
    expect((await closing(false)).refused).toEqual({
      code: 'orders.openBills',
      details: { count: 1, tables: ['B2'] },
    });
  });

  it('reads the tables inside the transaction of the closing (a real storage waits otherwise)', async () => {
    const { send, closing, seen } = await start();
    await send('t1');
    const before = seen.getTableInTransaction;
    await closing(false);
    expect(seen.listTables).toBe(0);
    expect(seen.getTableInTransaction - before).toBe(1);
  });

  it('lets a forced closing pass and counts the bills that stay open', async () => {
    const { send, closing } = await start();
    await send('t1');
    await send('t2');
    expect(await closing(true)).toEqual({
      check: { force: true, period, openBills: { count: 2 }, figures: {} },
      refused: null,
    });
  });
});
