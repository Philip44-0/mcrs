import {
  Reject,
  createId,
  type BillMoved,
  type Orderable,
  type PaidBill,
  type TableInfo,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { BILLS, LINES, type BillRecord, type LineRecord } from './index';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table = (id: string, label: string, active = true): TableInfo => ({
  id,
  label,
  active,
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
  const app = await startOrders(
    [table('t1', 'B1'), table('t2', 'B2'), table('t3', 'B3', false)],
    createMemoryStorage(),
    [item('cola', 'Cola', 350), item('beer', 'Beer', 400)],
  );
  const moved: BillMoved[] = [];
  const paid: PaidBill[] = [];
  app.events.on('orders.bill.moved', (bill) => void moved.push(bill as BillMoved));
  app.events.on('orders.bill.paid', (bill) => void paid.push(bill as PaidBill));
  const send = async (tableId: string, lines: Array<{ itemId: string; qty: number }>) =>
    (await app.call('POST', `/bills/${tableId}/orders`, 'waiter', { id: createId(), lines })).body
      .order as { id: string; billId: string };
  const move = (billId: string, tableId: unknown, as = 'waiter') =>
    app.call('POST', `/bills/${billId}/move`, as, { tableId });
  const billOf = async (tableId: string) =>
    (await app.call('GET', `/bills/${tableId}`, 'waiter')).body.bill as {
      id: string;
      lines: Array<{ id: string; name: string; qty: number }>;
    } | null;
  return { ...app, moved, paid, send, move, billOf };
}

describe('POST /api/orders/bills/:billId/move to a free table (#227)', () => {
  it('moves the open bill with its lines, so the old table is free', async () => {
    const { send, move, billOf, call, events, moved } = await start();
    const { billId } = await send('t1', [{ itemId: 'cola', qty: 2 }]);
    const before = (await billOf('t1'))!;

    const answer = await move(billId, 't2');
    await events.idle();

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({
      bill: { id: billId, tableId: 't2' },
      joined: false,
      rest: null,
    });
    expect(await billOf('t1')).toBeNull();
    expect(await billOf('t2')).toEqual(before); // same bill id, same line ids
    expect(moved).toEqual([
      {
        billId,
        intoBillId: null,
        fromTable: { id: 't1', label: 'B1' },
        toTable: { id: 't2', label: 'B2' },
        orderIds: [expect.any(String)],
      },
    ]);
    const tables = (await call('GET', '/tables', 'waiter')).body.tables;
    expect(tables.map((t: { id: string; openBillId: string | null }) => t.openBillId)).toEqual([
      null,
      billId,
    ]);
  });

  it('lets the next order of the old table open a bill of its own', async () => {
    const { send, move, billOf } = await start();
    const { billId } = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    await move(billId, 't2');

    const next = await send('t1', [{ itemId: 'beer', qty: 1 }]);

    expect(next.billId).not.toBe(billId);
    expect((await billOf('t1'))!.lines.map((l) => l.name)).toEqual(['Beer']);
    expect((await billOf('t2'))!.lines.map((l) => l.name)).toEqual(['Cola']);
  });
});

describe('POST /api/orders/bills/:billId/move onto a table with an open bill (#227)', () => {
  async function two() {
    const app = await start();
    const a = await app.send('t1', [{ itemId: 'cola', qty: 2 }]);
    const b = await app.send('t2', [{ itemId: 'beer', qty: 1 }]);
    return { ...app, a, b };
  }

  it('joins the lines into that bill, after its own, and keeps their ids', async () => {
    const { a, b, move, billOf, events, moved } = await two();
    const colaId = (await billOf('t1'))!.lines[0]!.id;

    const answer = await move(a.billId, 't2');
    await events.idle();

    expect(answer.body).toEqual({
      bill: { id: b.billId, tableId: 't2' },
      joined: true,
      rest: null,
    });
    expect(await billOf('t1')).toBeNull();
    const joined = (await billOf('t2'))!;
    expect(joined.id).toBe(b.billId);
    expect(joined.lines.map((l) => [l.name, l.qty])).toEqual([
      ['Beer', 1],
      ['Cola', 2],
    ]);
    expect(joined.lines[1]!.id).toBe(colaId);
    expect(moved[0]).toMatchObject({ billId: a.billId, intoBillId: b.billId });
  });

  it('closes the old bill as merged, which counts for nobody', async () => {
    const { a, b, move, storage, call, pay, paid, events } = await two().then((app) => ({
      ...app,
      pay: (id: string) => app.call('POST', `/bills/${id}/pay`, 'waiter', {}),
    }));
    await move(a.billId, 't2');

    const old = await storage.collection<BillRecord>(BILLS.name).get(a.billId);
    expect(old).toMatchObject({ status: 'merged', mergedInto: b.billId });
    expect((await call('GET', '/noted', 'admin')).body.bills).toEqual([]);
    // Paying the joined bill is one payment of everything.
    expect((await pay(b.billId)).body.bill).toMatchObject({ totalCents: 1100 });
    await events.idle();
    expect(paid).toHaveLength(1);
    // The merged bill cannot be paid or moved again.
    expect((await pay(a.billId)).body.error.code).toBe('orders.billPaid');
  });

  it('points the orders of the old bill to the joined one', async () => {
    const { a, b, move, send, storage } = await two();
    await move(a.billId, 't2');

    const next = await send('t2', [{ itemId: 'cola', qty: 1 }]);

    expect(next.billId).toBe(b.billId);
    const lines = await storage
      .collection<LineRecord>(LINES.name)
      .list({ where: { billId: b.billId }, orderBy: [['position', 'asc']] });
    expect(lines.map((l) => l.position)).toEqual([0, 1, 2]);
    expect(lines.every((l) => l.billId === b.billId)).toBe(true);
  });
});

describe('refusals and guards of moving a bill (#227)', () => {
  it('refuses what does not fit, and changes nothing', async () => {
    const { send, move, billOf, pay } = await start().then((app) => ({
      ...app,
      pay: (id: string) => app.call('POST', `/bills/${id}/pay`, 'waiter', {}),
    }));
    const { billId } = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    const paidBill = await send('t2', [{ itemId: 'beer', qty: 1 }]);
    await pay(paidBill.billId);

    expect((await move('nothing', 't2')).body.error.code).toBe('orders.billNotFound');
    expect((await move(paidBill.billId, 't1')).body.error.code).toBe('orders.billPaid');
    expect((await move(billId, 't1')).body.error.code).toBe('orders.sameTable');
    expect((await move(billId, 'nope')).body.error.code).toBe('orders.tableNotFound');
    expect((await move(billId, 't3')).body.error.code).toBe('orders.tableUnavailable');
    for (const tableId of [undefined, null, '', 7])
      expect((await move(billId, tableId)).body.error.code).toBe('orders.invalidMove');
    expect((await billOf('t1'))!.id).toBe(billId);
  });

  it('is for waiters and admins only', async () => {
    const { send, move } = await start();
    const { billId } = await send('t1', [{ itemId: 'cola', qty: 1 }]);

    expect((await move(billId, 't2', 'display')).status).toBe(403);
    expect((await move(billId, 't2', 'admin')).status).toBe(200);
  });

  it('asks the guards orders.bill.moving first, and a refusal changes nothing', async () => {
    const { send, move, hooks, billOf, events, moved } = await start();
    const a = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    const b = await send('t2', [{ itemId: 'beer', qty: 1 }]);
    let seen: unknown;
    hooks.scoped('other').guard('orders.bill.moving', async (payload) => {
      seen = payload;
      throw new Reject('other.notYet');
    });

    const answer = await move(a.billId, 't2');
    await events.idle();

    expect(answer.status).toBe(409);
    expect(answer.body.error.code).toBe('other.notYet');
    expect(seen).toEqual({
      billId: a.billId,
      fromTableId: 't1',
      toTableId: 't2',
      intoBillId: b.billId,
      lineIds: null,
    });
    expect(moved).toEqual([]);
    expect((await billOf('t1'))!.id).toBe(a.billId);
    expect((await billOf('t2'))!.lines).toHaveLength(1);
  });
});

describe('moving only some items of a bill (#232)', () => {
  /** B1 with 3 Cola in one order and 1 Beer in a second one. */
  async function party() {
    const app = await start();
    const first = await app.send('t1', [{ itemId: 'cola', qty: 3 }]);
    const second = await app.send('t1', [{ itemId: 'beer', qty: 1 }]);
    const lines = (await app.billOf('t1'))!.lines;
    const cola = lines.find((l) => l.name === 'Cola')!;
    const beer = lines.find((l) => l.name === 'Beer')!;
    const part = (tableId: string, parts: Array<{ lineId: string; qty: number }>, as = 'waiter') =>
      app.call('POST', `/bills/${first.billId}/move`, as, { tableId, lines: parts });
    return { ...app, first, second, cola, beer, part, billId: first.billId };
  }

  it('takes some pieces to a free table as a new open bill, and the rest stays open', async () => {
    const { part, cola, beer, billOf, billId, events, moved } = await party();

    const answer = await part('t2', [
      { lineId: cola.id, qty: 1 },
      { lineId: beer.id, qty: 1 },
    ]);
    await events.idle();

    expect(answer.status).toBe(200);
    expect(answer.body.joined).toBe(false);
    expect(answer.body.rest).toEqual({ id: billId });
    const there = (await billOf('t2'))!;
    expect(answer.body.bill).toEqual({ id: there.id, tableId: 't2' });
    expect(there.id).not.toBe(billId);
    expect(there.lines.map((l) => [l.name, l.qty])).toEqual([
      ['Cola', 1],
      ['Beer', 1],
    ]);
    expect(there.lines.find((l) => l.name === 'Beer')!.id).toBe(beer.id); // whole line: same id
    expect(there.lines.find((l) => l.name === 'Cola')!.id).not.toBe(cola.id); // split: a new line
    const here = (await billOf('t1'))!;
    expect(here.id).toBe(billId);
    expect(here.lines.map((l) => [l.id, l.name, l.qty])).toEqual([[cola.id, 'Cola', 2]]);
    expect(moved[0]).toMatchObject({ billId, intoBillId: there.id });
    expect(moved[0]!.lines!.map((l) => [l.name, l.qty])).toEqual([
      ['Cola', 1],
      ['Beer', 1],
    ]);
  });

  it('adds the pieces to the open bill of the target table, after its own lines', async () => {
    const { part, cola, send, billOf } = await party();
    const other = await send('t2', [{ itemId: 'beer', qty: 2 }]);

    const answer = await part('t2', [{ lineId: cola.id, qty: 2 }]);

    expect(answer.body).toMatchObject({ bill: { id: other.billId }, joined: true });
    expect((await billOf('t2'))!.lines.map((l) => [l.name, l.qty])).toEqual([
      ['Beer', 2],
      ['Cola', 2],
    ]);
    expect((await billOf('t1'))!.lines.map((l) => [l.name, l.qty])).toEqual([
      ['Cola', 1],
      ['Beer', 1],
    ]);
  });

  it('is the whole move when every piece is chosen', async () => {
    const { part, cola, beer, billOf, billId } = await party();

    const answer = await part('t2', [
      { lineId: cola.id, qty: 3 },
      { lineId: beer.id, qty: 1 },
    ]);

    expect(answer.body).toEqual({ bill: { id: billId, tableId: 't2' }, joined: false, rest: null });
    expect(await billOf('t1')).toBeNull();
  });

  it('tells the kitchen only about orders that moved completely', async () => {
    const { part, cola, beer, events, moved, first, second } = await party();

    await part('t2', [
      { lineId: cola.id, qty: 1 }, // the first order keeps 2 Cola
      { lineId: beer.id, qty: 1 }, // the second order has nothing left on B1
    ]);
    await events.idle();

    expect(moved[0]!.orderIds).toEqual([second.id]);
    expect(moved[0]!.orderIds).not.toContain(first.id);
  });

  it('refuses what does not fit, and changes nothing', async () => {
    const { part, cola, send, billOf, billId } = await party();
    const foreign = (await send('t2', [{ itemId: 'beer', qty: 1 }]).then(() => billOf('t2')))!
      .lines[0]!;

    expect((await part('t2', [{ lineId: cola.id, qty: 4 }])).body.error.code).toBe(
      'orders.partTooMany',
    );
    expect((await part('t2', [{ lineId: foreign.id, qty: 1 }])).body.error.code).toBe(
      'orders.lineNotFound',
    );
    for (const lines of [[], [{ lineId: cola.id, qty: 0 }], [{ lineId: 7, qty: 1 }]])
      expect((await part('t2', lines as never)).body.error.code).toBe('orders.invalidParts');
    expect((await part('t1', [{ lineId: cola.id, qty: 1 }])).body.error.code).toBe(
      'orders.sameTable',
    );
    expect((await billOf('t1'))!.lines.find((l) => l.id === cola.id)!.qty).toBe(3);
    expect((await billOf('t1'))!.id).toBe(billId);
  });

  it('asks the guards with the lines that move, and a refusal changes nothing', async () => {
    const { part, cola, hooks, billOf, billId } = await party();
    let seen: unknown;
    hooks.scoped('other').guard('orders.bill.moving', async (payload) => {
      seen = payload;
      throw new Reject('other.notYet');
    });

    const answer = await part('t2', [{ lineId: cola.id, qty: 1 }]);

    expect(answer.body.error.code).toBe('other.notYet');
    expect(seen).toEqual({
      billId,
      fromTableId: 't1',
      toTableId: 't2',
      intoBillId: null,
      lineIds: [cola.id],
    });
    expect(await billOf('t2')).toBeNull();
    expect((await billOf('t1'))!.lines.find((l) => l.id === cola.id)!.qty).toBe(3);
  });

  it('can be paid separately afterwards, each bill with its own pieces', async () => {
    const { part, cola, billOf, call, billId, paid, events } = await party();
    await part('t2', [{ lineId: cola.id, qty: 1 }]);
    const there = (await billOf('t2'))!;

    await call('POST', `/bills/${there.id}/pay`, 'waiter', {});
    await call('POST', `/bills/${billId}/pay`, 'waiter', {});
    await events.idle();

    expect(paid.map((bill) => bill.totalCents).sort()).toEqual([350, 1100].sort());
  });
});
