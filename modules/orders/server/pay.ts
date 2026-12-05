import type { EventOutbox, ModuleHooks } from '@mcrs/core-server';
import {
  ApiError,
  MAX_TIP_CENTS,
  type BillLine,
  type PaidBill,
  type StorageProvider,
} from '@mcrs/shared';
import { lineView, type BillRecord, type LineRecord } from './index';

export interface Deps {
  storage: StorageProvider;
  hooks: ModuleHooks;
  outbox: () => EventOutbox;
}

/** What closing an open bill knows; `close` says how it is closed. */
export interface ClosedBill {
  id: string;
  tableId: string;
  totalCents: number;
  /** When it was closed (`Date.toISOString()`). */
  at: string;
  lines: BillLine[];
}

/**
 * Closes an open bill, in one transaction: the bill has to exist and be open; the guards
 * `orders.bill.paying` run; `close` gives the fields to store and the result, which it may announce
 * through the outbox. Events go out only after the commit.
 */
export async function closeBill<T>(
  deps: Deps,
  billId: string,
  close: (bill: ClosedBill, outbox: EventOutbox) => { patch: Partial<BillRecord>; result: T },
): Promise<T> {
  const { storage, hooks } = deps;
  const outbox = deps.outbox();
  try {
    const closed = await storage.transaction(async (tx) => {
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

      const { patch, result } = close(
        {
          id: billId,
          tableId: bill.tableId,
          totalCents,
          at: new Date().toISOString(),
          lines: lines.map(lineView),
        },
        outbox,
      );
      await bills.update(billId, patch, { tx, ifRev: bill.rev });
      return result;
    });
    outbox.flush();
    return closed;
  } catch (error) {
    outbox.discard();
    throw error;
  }
}

/** The `tipCents` of the body of paying: absent means none. */
export function parseTip(body: unknown): number {
  const tip = (body as { tipCents?: unknown } | null | undefined)?.tipCents ?? 0;
  if (typeof tip !== 'number' || !Number.isInteger(tip) || tip < 0 || tip > MAX_TIP_CENTS)
    throw new ApiError(400, 'orders.invalidTip', 'The tip has to be an amount in cents.');
  return tip;
}

/**
 * Pays a bill (spec 13.3, step 6): it is marked paid with the time and the user, and after the commit
 * `orders.bill.paid` is announced. A paid bill is read-only: the next order of the table opens a new
 * bill, because sending only ever looks for an open one. A tip is stored beside it, never in the total.
 */
export function payBill(
  deps: Deps,
  billId: string,
  paidBy: string,
  tipCents = 0,
): Promise<PaidBill> {
  return closeBill(deps, billId, ({ at, ...bill }, outbox) => {
    const tip = tipCents > 0 ? { tipCents } : {};
    const result: PaidBill = { ...bill, paidAt: at, paidBy, ...tip };
    outbox.emit('orders.bill.paid', result);
    return { patch: { status: 'paid', paidAt: at, paidBy, ...tip }, result };
  });
}
