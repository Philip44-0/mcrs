import { createId, type OrdersProvider, type Orderable, type TableInfo } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import { BILLS, type BillRecord } from './index';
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
  const tables = [table('t1', 'B1'), table('t2', 'B2')];
  const app = await startOrders(tables, createMemoryStorage(), [
    item('cola', 'Cola', 350),
    item('beer', 'Beer', 400),
  ]);
  const send = async (tableId: string, lines: Array<{ itemId: string; qty: number }>, as: string) =>
    (await app.call('POST', `/bills/${tableId}/orders`, as, { id: createId(), lines })).body
      .order as { billId: string };
  const pay = (billId: string) => app.call('POST', `/bills/${billId}/pay`, 'waiter', {});
  const provider = app.provided.get('orders@1') as OrdersProvider;
  return { ...app, tables, send, pay, provider };
}

const hour = 3_600_000;
const around = () => ({
  from: new Date(Date.now() - hour).toISOString(),
  to: new Date(Date.now() + hour).toISOString(),
});

describe('orders@1 listPaidBills', () => {
  it('lists the paid bills of a time range with their lines, who sent them and the table', async () => {
    const { send, pay, provider } = await start();
    const first = await send('t1', [{ itemId: 'cola', qty: 2 }], 'waiter');
    await send('t1', [{ itemId: 'beer', qty: 1 }], 'admin');
    await pay(first.billId);
    await send('t2', [{ itemId: 'cola', qty: 1 }], 'waiter'); // still open: not listed

    const bills = await provider.listPaidBills(around());

    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({
      id: first.billId,
      tableId: 't1',
      tableLabel: 'B1',
      totalCents: 1100,
      paidBy: '2',
    });
    expect(bills[0]!.lines.map((l) => [l.name, l.qty, l.priceCents, l.sentBy])).toEqual([
      ['Cola', 2, 350, '2'],
      ['Beer', 1, 400, '1'],
    ]);
    expect(Date.parse(bills[0]!.lines[0]!.sentAt)).not.toBeNaN();
  });

  it('keeps to the range (from inclusive, to exclusive), oldest first', async () => {
    const { send, pay, provider, storage } = await start();
    const a = await send('t1', [{ itemId: 'cola', qty: 1 }], 'waiter');
    await pay(a.billId);
    const b = await send('t2', [{ itemId: 'beer', qty: 1 }], 'waiter');
    await pay(b.billId);
    const bills = storage.collection<BillRecord>(BILLS.name);
    await bills.update(a.billId, { paidAt: '2026-11-30T10:00:00.000Z' });
    await bills.update(b.billId, { paidAt: '2026-11-29T22:00:00.000Z' });

    const ids = async (from: string, to: string) =>
      (await provider.listPaidBills({ from, to })).map((bill) => bill.id);

    expect(await ids('2026-11-29T00:00:00.000Z', '2026-12-01T00:00:00.000Z')).toEqual([
      b.billId,
      a.billId,
    ]);
    expect(await ids('2026-11-30T10:00:00.000Z', '2026-11-30T11:00:00.000Z')).toEqual([a.billId]);
    expect(await ids('2026-11-30T09:00:00.000Z', '2026-11-30T10:00:00.000Z')).toEqual([]);
  });

  it('has no label for a table that is gone', async () => {
    const { send, pay, provider, tables } = await start();
    const a = await send('t2', [{ itemId: 'cola', qty: 1 }], 'waiter');
    await pay(a.billId);
    tables.splice(1, 1);

    expect((await provider.listPaidBills(around()))[0]!.tableLabel).toBeNull();
  });
});
