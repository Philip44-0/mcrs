import type { EventOutbox, ModuleHooks } from '@mcrs/core-server';
import { ApiError, type PaidBill, type StorageProvider } from '@mcrs/shared';
import { lineView, type BillRecord, type LineRecord } from './index';

interface Deps {
  storage: StorageProvider;
  hooks: ModuleHooks;
  outbox: () => EventOutbox;
}

/**
 * Pays a bill (spec 13.3, step 6), in one transaction: the bill has to exist and be open; the guards
 * `orders.bill.paying` run; the bill is marked paid with the time and the user. Only after the commit
 * is `orders.bill.paid` announced. A paid bill is read-only: the next order of the table opens a new
 * bill, because sending only ever looks for an open one.
 */
export async function payBill(deps: Deps, billId: string, paidBy: string): Promise<PaidBill> {
  const { storage, hooks } = deps;
  const outbox = deps.outbox();
  try {
    const paid = await storage.transaction(async (tx) => {
      const bills = storage.collection<BillRecord>('orders_bills');
      const bill = await bills.get(billId, { tx });
      if (bill === null)
        throw new ApiError(404, 'orders.billNotFound', 'There is no such bill.', { billId });
      if (bill.status !== 'open')
        throw new ApiError(409, 'orders.billPaid', 'This bill was paid already.', { billId });
      const lines = await storage
        .collection<LineRecord>('orders_lines')
        .list({ where: { billId }, orderBy: [['position', 'asc']] }, { tx });
      const totalCents = lines.reduce((sum, line) => sum + line.qty * line.priceCents, 0);

      await hooks.runGuards(
        'orders.bill.paying',
        { billId, tableId: bill.tableId, totalCents },
        tx,
      );

      const paidAt = new Date().toISOString();
      await bills.update(billId, { status: 'paid', paidAt, paidBy }, { tx, ifRev: bill.rev });
      const result: PaidBill = {
        id: billId,
        tableId: bill.tableId,
        totalCents,
        paidAt,
        paidBy,
        lines: lines.map(lineView),
      };
      outbox.emit('orders.bill.paid', result);
      return result;
    });
    outbox.flush();
    return paid;
  } catch (error) {
    outbox.discard();
    throw error;
  }
}
