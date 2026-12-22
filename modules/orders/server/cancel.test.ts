import {
  Reject,
  createId,
  type OrderCancelled,
  type OrdersProvider,
  type Orderable,
  type TableInfo,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LINES, type LineRecord } from './index';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table = (id: string, label: string): TableInfo => ({
  id,
  label,
  active: true,
  sortOrder: 0,
  rev: 1,
});
const item = (id: string, name: string, priceCents: number): Orderable => ({
  id,
  name,
  priceCents,
  available: true,
  path: ['Drinks', 'Soft'],
});

async function start() {
  const app = await startOrders([table('t1', 'B1'), table('t2', 'B2')], createMemoryStorage(), [
    item('cola', 'Cola', 350),
    item('beer', 'Beer', 400),
  ]);
  const send = async (tableId: string, lines: Array<{ itemId: string; qty: number }>) =>
    (await app.call('POST', `/bills/${tableId}/orders`, 'waiter', { id: createId(), lines })).body
      .order as { billId: string; lines: Array<{ id: string }> };
  const bill = async (tableId: string) =>
    (await app.call('GET', `/bills/${tableId}`, 'waiter')).body.bill as {
      id: string;
      lines: Array<{ id: string; name: string; qty: number }>;
    } | null;
  const announced: OrderCancelled[] = [];
  app.events.on(
    'orders.order.cancelled',
    (payload) => void announced.push(payload as OrderCancelled),
  );
  const orders = app.provided.get('orders@1') as OrdersProvider;
  return { ...app, send, bill, orders, announced };
}

const request = (lineIds: string[], qty: number, reason = 'wrong item') => ({
  lineIds,
  qty,
  reason,
  userId: '2',
});

describe('orders@1 cancelLines with sentAfter (#241)', () => {
  afterEach(() => vi.useRealTimers());
  const at = (time: string) => vi.setSystemTime(new Date(`2026-12-01T${time}:00.000Z`));

  async function twoOrders() {
    vi.useFakeTimers({ toFake: ['Date'] });
    const app = await start();
    at('12:00');
    const old = await app.send('t1', [{ itemId: 'cola', qty: 2 }]);
    at('12:30');
    const fresh = await app.send('t1', [{ itemId: 'cola', qty: 1 }]);
    return { ...app, ids: [old.lines[0]!.id, fresh.lines[0]!.id] };
  }
  const sentAfter = '2026-12-01T12:20:00.000Z';

  it('takes pieces of orders sent since then', async () => {
    const { ids, orders, bill } = await twoOrders();

    await orders.cancelLines({ ...request(ids, 1), sentAfter });

    expect((await bill('t1'))!.lines.map((l) => [l.id, l.qty])).toEqual([[ids[0], 2]]);
  });

  it('refuses more pieces than were sent since then, and changes nothing', async () => {
    const { ids, orders, bill, announced } = await twoOrders();

    await expect(orders.cancelLines({ ...request(ids, 2), sentAfter })).rejects.toMatchObject({
      code: 'orders.cancelTooLate',
    });

    expect((await bill('t1'))!.lines).toHaveLength(2);
    expect(announced).toEqual([]);
  });

  it('keeps the age of a line that moved to another table', async () => {
    const { ids, orders, call, bill } = await twoOrders();
    const billId = (await bill('t1'))!.id;
    at('12:40');
    const moved = await call('POST', `/bills/${billId}/move`, 'waiter', {
      tableId: 't2',
      lines: [{ lineId: ids[0], qty: 1 }],
    });
    expect(moved.status).toBe(200);
    const lineId = (await bill('t2'))!.lines[0]!.id;

    await expect(orders.cancelLines({ ...request([lineId], 1), sentAfter })).rejects.toMatchObject({
      code: 'orders.cancelTooLate',
    });
  });
});

describe('orders@1 cancelLines', () => {
  it('takes pieces off the newest line first, removes a line at 0, and announces it', async () => {
    const { send, bill, orders, announced } = await start();
    const first = await send('t1', [{ itemId: 'cola', qty: 2 }]);
    const second = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    const colaIds = [first.lines[0]!.id, second.lines[0]!.id];

    const cancelled = await orders.cancelLines(request(colaIds, 2, '  spilled  '));

    expect(cancelled).toMatchObject({ billId: first.billId, tableId: 't1', reason: 'spilled' });
    expect(cancelled.lines.map((l) => [l.lineId, l.qty, l.left])).toEqual([
      [second.lines[0]!.id, 1, 0],
      [first.lines[0]!.id, 1, 1],
    ]);
    expect((await bill('t1'))!.lines.map((l) => [l.id, l.qty])).toEqual([[first.lines[0]!.id, 1]]);
    expect(announced).toEqual([cancelled]);
  });

  it('places lines sent after a cancellation after all earlier ones, removed ones included', async () => {
    const { send, bill, orders, storage } = await start();
    const a = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    const b = await send('t1', [{ itemId: 'beer', qty: 1 }]);
    const c = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    await orders.cancelLines(request([a.lines[0]!.id], 1));
    await orders.cancelLines(request([b.lines[0]!.id], 1));

    const d = await send('t1', [
      { itemId: 'beer', qty: 1 },
      { itemId: 'cola', qty: 1 },
    ]);

    expect((await bill('t1'))!.lines.map((l) => l.id)).toEqual([
      c.lines[0]!.id,
      d.lines[0]!.id,
      d.lines[1]!.id,
    ]);
    const stored = await storage.collection<LineRecord>(LINES.name).list({ includeDeleted: true });
    expect(stored.map((l) => l.position).sort()).toEqual([0, 1, 2, 3, 4]);
    // The newest line is the one sent last, so a cancellation takes from it first.
    const cancelled = await orders.cancelLines(request([c.lines[0]!.id, d.lines[1]!.id], 1));
    expect(cancelled.lines.map((l) => l.lineId)).toEqual([d.lines[1]!.id]);
  });

  it('writes the audit record in the same transaction and undoes everything if it fails', async () => {
    const { send, bill, orders, announced } = await start();
    const order = await send('t1', [{ itemId: 'beer', qty: 3 }]);
    const lineId = order.lines[0]!.id;
    const seen: OrderCancelled[] = [];

    await orders.cancelLines(request([lineId], 1), async (cancelled, tx) => {
      expect(tx).toBeDefined();
      seen.push(cancelled);
    });
    expect(seen).toHaveLength(1);

    await expect(
      orders.cancelLines(request([lineId], 1), async () => {
        throw new Error('log is full');
      }),
    ).rejects.toThrow('log is full');
    expect((await bill('t1'))!.lines[0]!.qty).toBe(2);
    expect(announced).toHaveLength(1);
  });

  it('lets guards refuse, for example an approval rule', async () => {
    const { send, bill, orders, hooks } = await start();
    const order = await send('t1', [{ itemId: 'beer', qty: 1 }]);
    const payloads: unknown[] = [];
    hooks.scoped('rules').guard('orders.order.cancelling', async (payload) => {
      payloads.push(payload);
      throw new Reject('rules.needsManager');
    });

    await expect(orders.cancelLines(request([order.lines[0]!.id], 1))).rejects.toMatchObject({
      code: 'rules.needsManager',
    });
    expect(payloads).toEqual([
      {
        billId: order.billId,
        tableId: 't1',
        lineIds: [order.lines[0]!.id],
        qty: 1,
        reason: 'wrong item',
        userId: '2',
      },
    ]);
    expect((await bill('t1'))!.lines).toHaveLength(1);
  });

  it('refuses what cannot be cancelled', async () => {
    const { send, orders, call } = await start();
    const a = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    const b = await send('t2', [{ itemId: 'cola', qty: 1 }]);
    const id = a.lines[0]!.id;
    const fails = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error: { status?: number; code?: string }) => `${error.status} ${error.code}`,
      );

    expect(await fails(orders.cancelLines(request([], 1)))).toBe('400 orders.cancelInvalid');
    expect(await fails(orders.cancelLines(request([id], 0)))).toBe('400 orders.cancelInvalid');
    expect(await fails(orders.cancelLines(request([id], 1, '  ')))).toBe(
      '400 orders.cancelInvalid',
    );
    expect(await fails(orders.cancelLines(request([id], 1, 'x'.repeat(201))))).toBe(
      '400 orders.cancelInvalid',
    );
    expect(await fails(orders.cancelLines(request([id, b.lines[0]!.id], 1)))).toBe(
      '400 orders.cancelInvalid',
    );
    expect(await fails(orders.cancelLines(request(['nope'], 1)))).toBe('404 orders.lineNotFound');
    expect(await fails(orders.cancelLines(request([id], 2)))).toBe('409 orders.cancelTooMany');

    await call('POST', `/bills/${a.billId}/pay`, 'waiter', {});
    expect(await fails(orders.cancelLines(request([id], 1)))).toBe('409 orders.billPaid');
  });
});
