import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase } from '@mcrs/module-storage-sqlite/server/open-database';
import { createSqliteStorage } from '@mcrs/module-storage-sqlite/server/sqlite-storage';
import {
  Reject,
  createId,
  type BaseRecord,
  type Orderable,
  type SentOrder,
  type StorageProvider,
  type TableInfo,
  type Tx,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { BILLS, LINES, ORDERS, type BillRecord, type LineRecord } from './index';
import { startOrders, stopAll } from './testing';

/**
 * Orders under load (spec 13.3, 17): many requests at the same moment, over HTTP, against the
 * in-memory reference storage and against SQLite on a real file.
 */

const closers: Array<() => void> = [];
afterEach(async () => {
  await stopAll();
  for (const close of closers.splice(0)) close();
});

const storages: Array<[string, () => StorageProvider]> = [
  ['memory', () => createMemoryStorage()],
  [
    'sqlite',
    () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'mcrs-hammer-'));
      const storage = createSqliteStorage(openDatabase(path.join(dir, 'mcrs.db')));
      closers.push(() => {
        storage.close();
        rmSync(dir, { recursive: true, force: true });
      });
      return storage;
    },
  ],
];

const table = (id: string): TableInfo => ({ id, label: id, active: true, sortOrder: 0, rev: 1 });
const items: Orderable[] = [
  { id: 'cola', name: 'Cola', priceCents: 350, available: true, path: [] },
  { id: 'beer', name: 'Beer', priceCents: 400, available: true, path: [] },
];

/** A stock of the "stock" module, as M07 will keep it: one record per item. */
interface Level extends BaseRecord {
  qty: number;
}
const LEVELS = {
  name: 'stock_levels',
  schemaVersion: 1,
  fields: { qty: 'number' },
} as const;

async function start(makeStorage: () => StorageProvider) {
  const storage = makeStorage();
  await storage.defineCollection({ ...LEVELS, fields: { ...LEVELS.fields } });
  const app = await startOrders([table('t1'), table('t2')], storage, items);
  const sent: SentOrder[] = [];
  app.events.on('orders.order.sent', (order) => void sent.push(order as SentOrder));
  const send = (tableId: string, body: unknown, as = 'waiter') =>
    app.call('POST', `/bills/${tableId}/orders`, as, body);
  const all = async <T extends BaseRecord>(name: string) =>
    storage.collection<T>(name).list({ orderBy: [['createdAt', 'asc']] });
  return { ...app, sent, send, all };
}

/** The lines of every bill have the places 0, 1, 2, … without gaps or doubles. */
async function expectPositionsInOrder(lines: LineRecord[]): Promise<void> {
  const byBill = new Map<string, number[]>();
  for (const line of lines)
    byBill.set(line.billId, [...(byBill.get(line.billId) ?? []), line.position]);
  for (const positions of byBill.values())
    expect(positions.toSorted((a, b) => a - b)).toEqual(positions.map((_, index) => index));
}

describe.each(storages)('orders under load (%s)', (_name, makeStorage) => {
  it('stores one order when the same order id is sent 40 times at once', async () => {
    const { send, all, events, sent } = await start(makeStorage);
    const body = {
      id: createId(),
      lines: [
        { itemId: 'cola', qty: 2 },
        { itemId: 'beer', qty: 1, note: 'no foam' },
      ],
    };

    const answers = await Promise.all(Array.from({ length: 40 }, () => send('t1', body)));

    expect(answers.filter((a) => a.status === 201)).toHaveLength(1);
    expect(answers.filter((a) => a.status === 200)).toHaveLength(39);
    const first = answers.find((a) => a.status === 201)!.body.order;
    for (const answer of answers) expect(answer.body.order).toEqual(first);
    expect(await all(BILLS.name)).toHaveLength(1);
    expect(await all(ORDERS.name)).toHaveLength(1);
    expect(await all(LINES.name)).toHaveLength(2);
    await events.idle();
    expect(sent).toHaveLength(1);
  });

  it('leaves nothing behind when orders are rolled back, among others that succeed', async () => {
    const { send, all, hooks, events, sent } = await start(makeStorage);
    // Every order with an odd quantity is refused inside the transaction, after the checks.
    hooks.scoped('stock').guard('orders.order.sending', async (order) => {
      if (order.lines[0]!.qty % 2 === 1) throw new Reject('stock.soldOut', { itemId: 'cola' });
    });

    const answers = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        send(index % 2 === 0 ? 't1' : 't2', {
          id: createId(),
          lines: [
            { itemId: 'cola', qty: index + 1 },
            { itemId: 'beer', qty: 1 },
          ],
        }),
      ),
    );

    const accepted = answers.filter((a) => a.status === 201);
    expect(accepted).toHaveLength(15);
    expect(answers.filter((a) => a.status === 409)).toHaveLength(15);
    const orders = await all(ORDERS.name);
    const lines = await all<LineRecord>(LINES.name);
    expect(orders.map((o) => o.id).sort()).toEqual(accepted.map((a) => a.body.order.id).sort());
    expect(lines).toHaveLength(30); // two per accepted order, none of the refused ones
    expect(new Set(lines.map((l) => l.orderId))).toEqual(new Set(orders.map((o) => o.id)));
    expect(lines.every((l) => l.qty % 2 === 0 || l.itemId === 'beer')).toBe(true);
    await expectPositionsInOrder(lines);
    await events.idle();
    expect(sent).toHaveLength(15);
  });

  it('keeps every line when many waiters send to the same table at the same moment', async () => {
    const { send, all, call } = await start(makeStorage);
    const waiters = ['waiter', 'admin'];

    const answers = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        send(
          't1',
          {
            id: createId(),
            lines: [{ itemId: index % 3 === 0 ? 'beer' : 'cola', qty: index + 1 }],
          },
          waiters[index % 2],
        ),
      ),
    );

    expect(answers.every((a) => a.status === 201)).toBe(true);
    const bills = await all<BillRecord>(BILLS.name);
    expect(bills).toHaveLength(1); // one open bill, however many sent at once
    const lines = await all<LineRecord>(LINES.name);
    expect(lines).toHaveLength(30);
    expect(lines.reduce((sum, l) => sum + l.qty, 0)).toBe((30 * 31) / 2);
    await expectPositionsInOrder(lines);
    const view = (await call('GET', '/bills/t1', 'waiter')).body.bill;
    expect(view.lines).toHaveLength(30);
  });

  it('sells the last piece of a stock exactly once when everybody wants it', async () => {
    const { send, all, hooks, storage } = await start(makeStorage);
    const levels = storage.collection<Level>(LEVELS.name);
    await levels.insert({ id: 'cola', qty: 1 });
    // What the stock module (M07) will do: reserve inside the sending transaction.
    hooks.scoped('stock').guard('orders.order.sending', async (order, tx) => {
      for (const line of order.lines) {
        const reserved = await levels.adjust(line.itemId, 'qty', -line.qty, {
          min: 0,
          tx: tx as Tx,
        });
        if (!reserved.ok) throw new Reject('stock.soldOut', { itemId: line.itemId });
      }
    });

    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        send(index % 2 === 0 ? 't1' : 't2', {
          id: createId(),
          lines: [{ itemId: 'cola', qty: 1 }],
        }),
      ),
    );

    expect(answers.filter((a) => a.status === 201)).toHaveLength(1);
    expect(answers.filter((a) => a.body.error?.code === 'stock.soldOut')).toHaveLength(19);
    expect((await levels.get('cola'))?.qty).toBe(0);
    expect(await all(LINES.name)).toHaveLength(1);
  });

  it('never loses a line when a table pays while orders arrive', async () => {
    const { send, all, call } = await start(makeStorage);
    const first = await send('t1', { id: createId(), lines: [{ itemId: 'cola', qty: 1 }] });
    const billId = first.body.order.billId as string;

    const [paid, ...sends] = await Promise.all([
      call('POST', `/bills/${billId}/pay`, 'waiter', {}),
      ...Array.from({ length: 10 }, () =>
        send('t1', { id: createId(), lines: [{ itemId: 'beer', qty: 1 }] }),
      ),
    ]);

    expect(paid.status).toBe(200);
    expect(sends.every((a) => a.status === 201)).toBe(true);
    const bills = await all<BillRecord>(BILLS.name);
    expect(bills.filter((b) => b.status === 'open').length).toBeLessThanOrEqual(1);
    const lines = await all<LineRecord>(LINES.name);
    expect(lines).toHaveLength(11);
    // Every order's lines are in the bill it was answered with, before or after paying.
    for (const answer of sends)
      expect(lines.find((l) => l.orderId === answer.body.order.id)?.billId).toBe(
        answer.body.order.billId,
      );
    // What the paid bill's total said is what it holds.
    const paidLines = lines.filter((l) => l.billId === billId);
    expect(paidLines.reduce((sum, l) => sum + l.qty * l.priceCents, 0)).toBe(
      paid.body.bill.totalCents,
    );
    await expectPositionsInOrder(lines);
  });
});
