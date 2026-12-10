import {
  Reject,
  createId,
  type NotedBill,
  type Orderable,
  type OrdersProvider,
  type TableInfo,
} from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { startOrders, stopAll } from './testing';

afterEach(stopAll);

const table: TableInfo = { id: 't1', label: 'B1', active: true, sortOrder: 0, rev: 1 };
const cola: Orderable = {
  id: 'cola',
  name: 'Cola',
  priceCents: 350,
  available: true,
  path: ['Drinks', 'Soft'],
};
const everything = { from: '2000-01-01T00:00:00.000Z', to: '2100-01-01T00:00:00.000Z' };

async function start() {
  const app = await startOrders([table], createMemoryStorage(), [cola]);
  const noted: NotedBill[] = [];
  const paid: unknown[] = [];
  app.events.on('orders.bill.noted', (bill) => void noted.push(bill as NotedBill));
  app.events.on('orders.bill.paid', (bill) => void paid.push(bill));
  const send = async () =>
    (
      await app.call('POST', '/bills/t1/orders', 'waiter', {
        id: createId(),
        lines: [{ itemId: 'cola', qty: 2 }],
      })
    ).body.order.billId as string;
  const note = (billId: string, name: unknown) =>
    app.call('POST', `/bills/${billId}/note`, 'waiter', { name });
  const settle = (billId: string, as = 'admin') =>
    app.call('POST', `/noted/${billId}/settle`, as, {});
  const orders = app.provided.get('orders@1') as OrdersProvider;
  return { ...app, orders, noted, paid, send, note, settle };
}

describe('noting a bill (#179)', () => {
  it('closes it under the name without paying: the table is free, nothing is revenue', async () => {
    const { send, note, call, events, noted, paid, orders } = await start();
    const billId = await send();

    const answer = await note(billId, '  Fire brigade  ');

    expect(answer.status).toBe(200);
    expect(answer.body.bill).toMatchObject({
      id: billId,
      tableId: 't1',
      name: 'Fire brigade',
      totalCents: 700,
      notedBy: '2',
    });
    expect(answer.body.bill.lines).toHaveLength(1);
    expect((await call('GET', '/bills/t1', 'waiter')).body.bill).toBeNull();
    expect((await call('GET', '/tables', 'waiter')).body.tables[0].openBillId).toBeNull();
    await events.idle();
    expect(noted).toEqual([answer.body.bill]);
    expect(paid).toEqual([]);
    expect(await orders.listPaidBills(everything)).toEqual([]);
    expect(await orders.listNotedBills(everything)).toEqual([
      {
        id: billId,
        tableId: 't1',
        tableLabel: 'B1',
        name: 'Fire brigade',
        totalCents: 700,
        notedAt: answer.body.bill.notedAt,
      },
    ]);
  });

  it('needs a name of 1 to 100 characters, and an open bill', async () => {
    const { send, note, call } = await start();
    const billId = await send();
    for (const name of ['', '   ', 'x'.repeat(101), 7, undefined]) {
      const refused = await note(billId, name);
      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe('orders.invalidNote');
    }
    expect((await note('nothing', 'Anna')).body.error.code).toBe('orders.billNotFound');
    await note(billId, 'Anna');
    expect((await note(billId, 'Anna')).body.error.code).toBe('orders.billPaid');
    const pay = await call('POST', `/bills/${billId}/pay`, 'waiter', {});
    expect(pay.body.error.code).toBe('orders.billPaid');
  });

  it('is refused by the guards of paying', async () => {
    const { send, note, hooks, call } = await start();
    const billId = await send();
    hooks.scoped('other').guard('orders.bill.paying', () => {
      throw new Reject('other.notYet');
    });
    expect((await note(billId, 'Anna')).body.error.code).toBe('other.notYet');
    expect((await call('GET', '/bills/t1', 'waiter')).body.bill).not.toBeNull();
  });

  it('is listed for admins, who mark it paid: revenue from then on, under the name', async () => {
    const { send, note, settle, call, orders, events, paid } = await start();
    const billId = await send();
    await note(billId, 'Fire brigade');

    expect((await call('GET', '/noted', 'waiter')).status).toBe(403);
    expect((await settle(billId, 'waiter')).status).toBe(403);
    expect((await call('GET', '/noted', 'admin')).body.bills).toMatchObject([
      { id: billId, name: 'Fire brigade', tableLabel: 'B1', totalCents: 700 },
    ]);

    const answer = await settle(billId);

    expect(answer.status).toBe(200);
    expect(answer.body.bill).toMatchObject({ id: billId, totalCents: 700 });
    expect((await call('GET', '/noted', 'admin')).body.bills).toEqual([]);
    expect(await orders.listNotedBills(everything)).toEqual([]);
    expect(await orders.listPaidBills(everything)).toMatchObject([
      { id: billId, payer: 'Fire brigade', totalCents: 700 },
    ]);
    await events.idle();
    expect(paid).toEqual([]); // no second receipt
    expect((await settle(billId)).body.error.code).toBe('orders.notNoted');
    expect((await settle('nothing')).body.error.code).toBe('orders.billNotFound');
  });
});

describe('noting a part of a bill (#212)', () => {
  async function threeColas() {
    const app = await start();
    const billId = (
      await app.call('POST', '/bills/t1/orders', 'waiter', {
        id: createId(),
        lines: [{ itemId: 'cola', qty: 3 }],
      })
    ).body.order.billId as string;
    const lineId = (await app.call('GET', '/bills/t1', 'waiter')).body.bill.lines[0].id as string;
    const open = async () =>
      (await app.call('GET', '/bills/t1', 'waiter')).body.bill as {
        id: string;
        lines: Array<{ qty: number }>;
      } | null;
    const noteParts = (name: string, qty: number) =>
      app.call('POST', `/bills/${billId}/note`, 'waiter', { name, lines: [{ lineId, qty }] });
    const payParts = (qty: number) =>
      app.call('POST', `/bills/${billId}/pay`, 'waiter', { lines: [{ lineId, qty }] });
    return { ...app, billId, lineId, open, noteParts, payParts };
  }

  it('notes some pieces under a name as a bill of its own and keeps the rest open', async () => {
    const { noteParts, open, billId, events, noted, call } = await threeColas();

    const answer = await noteParts('Fire brigade', 1);
    await events.idle();

    expect(answer.status).toBe(200);
    expect(answer.body.bill).toMatchObject({
      name: 'Fire brigade',
      totalCents: 350,
      tableId: 't1',
    });
    expect(answer.body.bill.id).not.toBe(billId);
    expect(noted.map((bill) => bill.totalCents)).toEqual([350]);
    expect((await open())!.lines).toMatchObject([{ qty: 2 }]);
    expect((await call('GET', '/noted', 'admin')).body.bills).toMatchObject([
      { id: answer.body.bill.id, name: 'Fire brigade', totalCents: 350 },
    ]);
  });

  it('lets any mix of groups note and pay, in any order, until the rest closes the bill', async () => {
    const { noteParts, payParts, open, note, billId, events, noted, paid, call } =
      await threeColas();

    await noteParts('Group A', 1); // noted first
    await payParts(1); // then one pays
    expect((await open())!.lines).toMatchObject([{ qty: 1 }]);
    const last = await note(billId, 'Group C'); // the rest is noted as a whole
    await events.idle();

    expect(last.body.bill).toMatchObject({ id: billId, name: 'Group C', totalCents: 350 });
    expect(noted.map((bill) => bill.name)).toEqual(['Group A', 'Group C']);
    expect(paid).toHaveLength(1);
    expect(await open()).toBeNull();
    expect(
      (await call('GET', '/noted', 'admin')).body.bills.map((bill: { name: string }) => bill.name),
    ).toEqual(['Group A', 'Group C']);
  });

  it('can note two groups in a row', async () => {
    const { noteParts, open } = await threeColas();

    await noteParts('Group A', 1);
    await noteParts('Group B', 1);

    expect((await open())!.lines).toMatchObject([{ qty: 1 }]);
  });

  it('refuses parts that do not fit and still needs a name', async () => {
    const { noteParts, lineId, call, billId, open } = await threeColas();

    expect((await noteParts('Group A', 4)).body.error.code).toBe('orders.partTooMany');
    expect((await noteParts('Group A', 0)).body.error.code).toBe('orders.invalidParts');
    const noName = await call('POST', `/bills/${billId}/note`, 'waiter', {
      lines: [{ lineId, qty: 1 }],
    });
    expect(noName.body.error.code).toBe('orders.invalidNote');
    expect((await open())!.lines).toMatchObject([{ qty: 3 }]);
  });

  it('runs the guards with the total of the part', async () => {
    const { noteParts, hooks, billId, open } = await threeColas();
    let seen: unknown;
    hooks.scoped('other').guard('orders.bill.paying', async (payload) => {
      seen = payload;
      throw new Reject('other.notYet');
    });

    const answer = await noteParts('Group A', 2);

    expect(answer.body.error.code).toBe('other.notYet');
    expect(seen).toEqual({ billId, tableId: 't1', totalCents: 700 });
    expect((await open())!.lines).toMatchObject([{ qty: 3 }]);
  });
});
