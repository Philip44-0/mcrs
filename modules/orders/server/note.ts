import {
  ApiError,
  MAX_NOTE_NAME,
  type NotedBill,
  type NotedBillSummary,
  type PayPart,
  type StorageProvider,
  type TablesProvider,
} from '@mcrs/shared';
import type { BillRecord, LineRecord } from './index';
import { tableLabels } from './paid-bills';
import { closeBill, type Deps } from './pay';

/** The body of noting a bill: `{ name }`, 1 to 100 characters of who will pay. */
export function parseName(body: unknown): string {
  const name = (body as { name?: unknown } | null | undefined)?.name;
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '' || trimmed.length > MAX_NOTE_NAME)
    throw new ApiError(
      400,
      'orders.invalidNote',
      `"name" has to say who will pay, in at most ${MAX_NOTE_NAME} characters.`,
    );
  return trimmed;
}

/**
 * Notes a bill (spec 13.3, step 7): it is closed like a paid one, but under the name of who will
 * pay. It counts as revenue only once an admin marks it paid. With `parts` only those pieces are
 * noted, as a bill of its own, and the rest stays open (see `closeBill`).
 */
export function noteBill(
  deps: Deps,
  billId: string,
  notedBy: string,
  name: string,
  parts?: PayPart[],
): Promise<NotedBill> {
  return closeBill(
    deps,
    billId,
    ({ at, ...bill }, outbox) => {
      const result: NotedBill = { ...bill, name, notedAt: at, notedBy };
      outbox.emit('orders.bill.noted', result);
      return { patch: { status: 'noted', notedAt: at, notedBy, noteName: name }, result };
    },
    parts,
  );
}

/** The noted bills that are not paid yet, oldest first; with `range`, those noted inside it. */
export async function listNoted(
  storage: StorageProvider,
  tables: TablesProvider,
  range?: { from: number; to: number },
): Promise<NotedBillSummary[]> {
  const bills = (
    await storage
      .collection<BillRecord>('orders_bills')
      .list({ where: { status: 'noted' }, orderBy: [['notedAt', 'asc']] })
  ).filter((bill) => {
    if (range === undefined) return true;
    const at = Date.parse(bill.notedAt ?? '');
    return at >= range.from && at < range.to;
  });
  const labels = await tableLabels(tables, bills);
  const lines = storage.collection<LineRecord>('orders_lines');
  return Promise.all(
    bills.map(async (bill) => ({
      id: bill.id,
      tableId: bill.tableId,
      tableLabel: labels.get(bill.tableId) ?? null,
      name: bill.noteName ?? '',
      totalCents: (await lines.list({ where: { billId: bill.id } })).reduce(
        (sum, line) => sum + line.qty * line.priceCents,
        0,
      ),
      notedAt: bill.notedAt ?? '',
    })),
  );
}

/**
 * Marks a noted bill paid: from now on it is revenue (of the day it was paid). Nothing is announced,
 * so no second receipt is printed.
 */
export async function settleBill(
  storage: StorageProvider,
  billId: string,
  paidBy: string,
): Promise<{ id: string; totalCents: number; paidAt: string }> {
  return storage.transaction(async (tx) => {
    const bills = storage.collection<BillRecord>('orders_bills');
    const bill = await bills.get(billId, { tx });
    if (bill === null)
      throw new ApiError(404, 'orders.billNotFound', 'There is no such bill.', { billId });
    if (bill.status !== 'noted')
      throw new ApiError(409, 'orders.notNoted', 'This bill is not waiting to be paid.', {
        billId,
      });
    const lines = await storage
      .collection<LineRecord>('orders_lines')
      .list({ where: { billId } }, { tx });
    const totalCents = lines.reduce((sum, line) => sum + line.qty * line.priceCents, 0);
    const paidAt = new Date().toISOString();
    await bills.update(billId, { status: 'paid', paidAt, paidBy }, { tx, ifRev: bill.rev });
    return { id: billId, totalCents, paidAt };
  });
}
