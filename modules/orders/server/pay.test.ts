import { Reject, createId, type Orderable, type PaidBill, type TableInfo } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { BILLS, LINES, type BillRecord, type LineRecord } from './index';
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
  const paid: PaidBill[] = [];
  app.events.on('orders.bill.paid', (bill) => void paid.push(bill as PaidBill));
  const send = async (tableId: string, lines: Array<{ itemId: string; qty: number }>) =>
    (await app.call('POST', `/bills/${tableId}/orders`, 'waiter', { id: createId(), lines })).body
      .order as { billId: string };
  const pay = (billId: string, as = 'waiter') => app.call('POST', `/bills/${billId}/pay`, as, {});
  return { ...app, paid, send, pay };
}

describe('POST /api/orders/bills/:billId/pay', () => {
  it('stores a tip beside the total, never in it (#188)', async () => {
    const { send, call, storage, events, paid } = await start();
    const { billId } = await send('t1', [{ itemId: 'cola', qty: 2 }]);

    const answer = await call('POST', `/bills/${billId}/pay`, 'waiter', { tipCents: 300 });
    await events.idle();

    expect(answer.body.bill).toMatchObject({ totalCents: 700, tipCents: 300 });
    expect(paid[0]).toMatchObject({ totalCents: 700, tipCents: 300 });
    const stored = await storage.collection<BillRecord>(BILLS.name).get(billId);
    expect(stored!.tipCents).toBe(300);
  });

  it('refuses a tip that is no amount, and leaves the bill open (#188)', async () => {
    const { send, call, storage } = await start();
    const { billId } = await send('t1', [{ itemId: 'cola', qty: 1 }]);

    for (const tipCents of [-1, 1.5, '3', 100_000_000]) {
      const answer = await call('POST', `/bills/${billId}/pay`, 'waiter', { tipCents });
      expect(answer.status).toBe(400);
      expect(answer.body.error.code).toBe('orders.invalidTip');
    }
    const stored = await storage.collection<BillRecord>(BILLS.name).get(billId);
    expect(stored!.status).toBe('open');
  });

  it('closes the bill with its total, time and user, and announces it after the commit', async () => {
    const { send, pay, storage, events, paid } = await start();
    const { billId } = await send('t1', [
      { itemId: 'cola', qty: 2 },
      { itemId: 'beer', qty: 1 },
    ]);
    await send('t1', [{ itemId: 'cola', qty: 1 }]);

    const answer = await pay(billId);

    expect(answer.status).toBe(200);
    expect(answer.body.bill).toMatchObject({
      id: billId,
      tableId: 't1',
      totalCents: 1450,
      paidBy: '2',
    });
    expect(answer.body.bill.paidAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    // The lines go along, in the order they were sent (for receipts).
    expect(
      answer.body.bill.lines.map((line: { itemId: string; qty: number }) => [
        line.itemId,
        line.qty,
      ]),
    ).toEqual([
      ['cola', 2],
      ['beer', 1],
      ['cola', 1],
    ]);
    const record = await storage.collection<BillRecord>(BILLS.name).get(billId);
    expect(record).toMatchObject({ status: 'paid', paidBy: '2', paidAt: answer.body.bill.paidAt });
    await events.idle();
    expect(paid).toEqual([answer.body.bill]);
  });

  it('frees the table: the bill view shows none, and a new order opens a fresh bill', async () => {
    const { send, pay, call } = await start();
    const first = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    await pay(first.billId);

    expect((await call('GET', '/bills/t1', 'waiter')).body.bill).toBeNull();
    expect((await call('GET', '/tables', 'waiter')).body.tables[0].openBillId).toBeNull();

    const second = await send('t1', [{ itemId: 'beer', qty: 1 }]);
    expect(second.billId).not.toBe(first.billId);
    const bill = (await call('GET', '/bills/t1', 'waiter')).body.bill;
    expect(bill.lines.map((l: { name: string }) => l.name)).toEqual(['Beer']);
  });

  it('cannot pay a bill twice or a bill that does not exist', async () => {
    const { send, pay } = await start();
    const { billId } = await send('t1', [{ itemId: 'cola', qty: 1 }]);
    await pay(billId);

    const again = await pay(billId);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('orders.billPaid');
    expect((await pay('nope')).status).toBe(404);
  });

  it('runs the guards orders.bill.paying; a rejection keeps the bill open', async () => {
    const { send, pay, hooks, storage, events, paid } = await start();
    const { billId } = await send('t2', [{ itemId: 'beer', qty: 2 }]);
    let seen: unknown;
    hooks.scoped('cancellations').guard('orders.bill.paying', async (payload) => {
      seen = payload;
      throw new Reject('cancellations.pending');
    });

    const answer = await pay(billId);

    expect(answer.status).toBe(409);
    expect(answer.body.error.code).toBe('cancellations.pending');
    expect(seen).toEqual({ billId, tableId: 't2', totalCents: 800 });
    expect((await storage.collection<BillRecord>(BILLS.name).get(billId))?.status).toBe('open');
    await events.idle();
    expect(paid).toEqual([]);
  });

  it('lets waiters and admins pay, nobody else', async () => {
    const { send, pay, call } = await start();
    const { billId } = await send('t1', [{ itemId: 'cola', qty: 1 }]);

    expect((await pay(billId, 'display')).status).toBe(403);
    expect((await call('POST', `/bills/${billId}/pay`, undefined, {})).status).toBe(401);
    expect((await pay(billId, 'admin')).status).toBe(200);
  });
});

describe('POST /api/orders/bills/:billId/pay with lines: a part of the bill (#210)', () => {
  async function threeColas() {
    const app = await start();
    const { billId } = await app.send('t1', [{ itemId: 'cola', qty: 3 }]);
    const open = async () =>
      (await app.call('GET', '/bills/t1', 'waiter')).body.bill as {
        id: string;
        lines: Array<{ id: string; qty: number }>;
      } | null;
    const lineId = (await open())!.lines[0]!.id;
    const payPart = (lines: Array<{ lineId: string; qty: number }>, extra: object = {}) =>
      app.call('POST', `/bills/${billId}/pay`, 'waiter', { lines, ...extra });
    return { ...app, billId, lineId, open, payPart };
  }

  it('pays one of three pieces as a paid bill of its own, and keeps the rest open', async () => {
    const { payPart, lineId, billId, open, events, paid } = await threeColas();

    const answer = await payPart([{ lineId, qty: 1 }]);
    await events.idle();

    expect(answer.status).toBe(200);
    expect(answer.body.bill).toMatchObject({ tableId: 't1', totalCents: 350, paidBy: '2' });
    expect(answer.body.bill.id).not.toBe(billId);
    expect(answer.body.bill.lines).toMatchObject([{ itemId: 'cola', qty: 1, priceCents: 350 }]);
    expect(paid.map((bill) => bill.totalCents)).toEqual([350]);
    const rest = await open();
    expect(rest!.id).toBe(billId);
    expect(rest!.lines).toMatchObject([{ id: lineId, qty: 2 }]);
  });

  it('can be repeated for a third group, and the last payment closes the bill', async () => {
    const { payPart, lineId, billId, open, pay, events, paid } = await threeColas();

    await payPart([{ lineId, qty: 1 }]);
    await payPart([{ lineId, qty: 1 }]);
    expect((await open())!.lines).toMatchObject([{ qty: 1 }]);
    const last = await pay(billId);
    await events.idle();

    expect(last.body.bill).toMatchObject({ id: billId, totalCents: 350 });
    expect(paid.map((bill) => bill.totalCents)).toEqual([350, 350, 350]);
    expect(new Set(paid.map((bill) => bill.id)).size).toBe(3);
    expect(await open()).toBeNull();
  });

  it('moves a whole line, keeping its id, and takes pieces from several lines', async () => {
    const { send, call, payPart, billId, open, storage } = await threeColas();
    await send('t1', [{ itemId: 'beer', qty: 1 }]);
    const lines = (await open())!.lines;
    const [cola, beer] = lines as [{ id: string; qty: number }, { id: string; qty: number }];

    const answer = await payPart([
      { lineId: beer.id, qty: 1 },
      { lineId: cola.id, qty: 2 },
    ]);

    expect(answer.body.bill.totalCents).toBe(1100);
    const rest = await call('GET', '/bills/t1', 'waiter');
    expect(rest.body.bill.lines).toMatchObject([{ id: cola.id, qty: 1 }]);
    const moved = await storage.collection<LineRecord>(LINES.name).get(beer.id);
    expect(moved!.billId).toBe(answer.body.bill.id); // the whole line moved
    expect(moved!.billId).not.toBe(billId);
  });

  it('stores the tip on the part, not on the rest', async () => {
    const { payPart, lineId, storage, billId } = await threeColas();

    const answer = await payPart([{ lineId, qty: 1 }], { tipCents: 150 });

    expect(answer.body.bill.tipCents).toBe(150);
    expect(
      (await storage.collection<BillRecord>(BILLS.name).get(answer.body.bill.id))!.tipCents,
    ).toBe(150);
    expect((await storage.collection<BillRecord>(BILLS.name).get(billId))!.tipCents ?? 0).toBe(0);
  });

  it('pays the whole bill when the parts cover everything', async () => {
    const { payPart, lineId, billId, open } = await threeColas();

    const answer = await payPart([{ lineId, qty: 3 }]);

    expect(answer.body.bill).toMatchObject({ id: billId, totalCents: 1050 });
    expect(await open()).toBeNull();
  });

  it('refuses parts that do not fit, and changes nothing', async () => {
    const { payPart, lineId, open, storage } = await threeColas();
    const bad: Array<[Array<{ lineId: string; qty: number }>, number, string]> = [
      [[], 400, 'orders.invalidParts'],
      [[{ lineId, qty: 0 }], 400, 'orders.invalidParts'],
      [[{ lineId, qty: 1.5 }], 400, 'orders.invalidParts'],
      [
        [
          { lineId, qty: 1 },
          { lineId, qty: 1 },
        ],
        400,
        'orders.invalidParts',
      ],
      [[{ lineId, qty: 4 }], 409, 'orders.partTooMany'],
      [[{ lineId: 'nope', qty: 1 }], 404, 'orders.lineNotFound'],
    ];

    for (const [lines, status, code] of bad) {
      const answer = await payPart(lines);
      expect([answer.status, answer.body.error.code]).toEqual([status, code]);
    }
    expect((await open())!.lines).toMatchObject([{ id: lineId, qty: 3 }]);
    expect(
      await storage.collection<BillRecord>(BILLS.name).list({ where: { status: 'paid' } }),
    ).toEqual([]);
  });

  it("refuses a line of another table's bill", async () => {
    const { payPart, send, call } = await threeColas();
    await send('t2', [{ itemId: 'beer', qty: 1 }]);
    const other = (await call('GET', '/bills/t2', 'waiter')).body.bill.lines[0].id as string;

    const answer = await payPart([{ lineId: other, qty: 1 }]);

    expect([answer.status, answer.body.error.code]).toEqual([404, 'orders.lineNotFound']);
  });

  it('runs the guards with the total of the part; a rejection changes nothing', async () => {
    const { payPart, lineId, hooks, open, billId, events, paid } = await threeColas();
    let seen: unknown;
    hooks.scoped('cancellations').guard('orders.bill.paying', async (payload) => {
      seen = payload;
      throw new Reject('cancellations.pending');
    });

    const answer = await payPart([{ lineId, qty: 1 }]);

    expect(answer.status).toBe(409);
    expect(seen).toEqual({ billId, tableId: 't1', totalCents: 350 });
    expect((await open())!.lines).toMatchObject([{ qty: 3 }]);
    await events.idle();
    expect(paid).toEqual([]);
  });

  it('cannot take a part of a bill that was paid', async () => {
    const { payPart, pay, billId, lineId } = await threeColas();
    await pay(billId);

    const answer = await payPart([{ lineId, qty: 1 }]);

    expect([answer.status, answer.body.error.code]).toEqual([409, 'orders.billPaid']);
  });
});
