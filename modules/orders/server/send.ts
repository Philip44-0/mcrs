import type { EventOutbox, ModuleHooks } from '@mcrs/core-server';
import {
  ApiError,
  RECORD_ID,
  StorageError,
  type BillLine,
  type CatalogProvider,
  type SendOrderLine,
  type SentOrder,
  type StorageProvider,
  type TablesProvider,
  type Tx,
} from '@mcrs/shared';
import type { BillRecord, LineRecord, OrderRecord } from './index';

export const MAX_LINES = 200;
export const MAX_QTY = 999;
export const MAX_NOTE = 200;

const invalid = (message: string, details?: unknown) =>
  new ApiError(400, 'orders.invalidOrder', message, details);

/** The body of `POST /bills/:tableId/orders`, checked: `{ id, lines: [{ itemId, qty, note? }] }`. */
export function parseOrder(body: unknown): { id: string; lines: SendOrderLine[] } {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw invalid('The body has to be a JSON object.');
  const { id, lines } = body as { id?: unknown; lines?: unknown };
  // The rule of the storage for chosen ids (1 to 64 letters, digits, "-" and "_"): an id it would
  // refuse is a bad request, not a failure of the server.
  if (typeof id !== 'string' || !RECORD_ID.test(id))
    throw invalid('"id" has to be the order id chosen by the client (a UUID).');
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_LINES)
    throw invalid(`"lines" has to list 1 to ${MAX_LINES} lines.`);
  const parsed = lines.map((line: unknown, index): SendOrderLine => {
    const { itemId, qty, note } = (line ?? {}) as {
      itemId?: unknown;
      qty?: unknown;
      note?: unknown;
    };
    if (typeof itemId !== 'string' || itemId === '')
      throw invalid(`Line ${index + 1} has no "itemId".`, { index });
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > MAX_QTY)
      throw invalid(`Line ${index + 1}: "qty" has to be a whole number from 1 to ${MAX_QTY}.`, {
        index,
      });
    if (note !== undefined && note !== null && typeof note !== 'string')
      throw invalid(`Line ${index + 1}: "note" has to be text.`, { index });
    const text = typeof note === 'string' ? [...note.trim()].slice(0, MAX_NOTE).join('') : '';
    return text === '' ? { itemId, qty } : { itemId, qty, note: text };
  });
  return { id, lines: parsed };
}

interface Deps {
  storage: StorageProvider;
  tables: TablesProvider;
  catalog: CatalogProvider;
  hooks: ModuleHooks;
  outbox: () => EventOutbox;
}

/** The stored order with this id, as it was sent, or null. */
async function storedOrder(
  storage: StorageProvider,
  orderId: string,
  tx?: Tx,
): Promise<SentOrder | null> {
  const order = await storage.collection<OrderRecord>('orders_orders').get(orderId, { tx });
  if (order === null) return null;
  const bill = await storage.collection<BillRecord>('orders_bills').get(order.billId, { tx });
  const lines = await storage
    .collection<LineRecord>('orders_lines')
    .list({ where: { orderId }, orderBy: [['position', 'asc']] }, { tx });
  return {
    id: order.id,
    billId: order.billId,
    tableId: bill?.tableId ?? '',
    lines: lines.map((line) => ({
      id: line.id,
      orderId: line.orderId,
      itemId: line.itemId,
      name: line.name,
      priceCents: line.priceCents,
      qty: line.qty,
      note: line.note ?? null,
    })),
  };
}

/** Whether a repeated request asks for exactly the stored order: same table, same lines in order. */
function sameOrder(stored: SentOrder, tableId: string, lines: SendOrderLine[]): boolean {
  return (
    stored.tableId === tableId &&
    stored.lines.length === lines.length &&
    stored.lines.every(
      (line, index) =>
        line.itemId === lines[index]!.itemId &&
        line.qty === lines[index]!.qty &&
        (line.note ?? null) === (lines[index]!.note ?? null),
    )
  );
}

/** The answer to an order id that exists already (spec 13.3, step 5). */
function repeated(stored: SentOrder, tableId: string, lines: SendOrderLine[]): SendResult {
  if (sameOrder(stored, tableId, lines)) return { order: stored, repeated: true };
  throw new ApiError(
    409,
    'orders.orderConflict',
    'An order with this id was sent before with other content.',
    { orderId: stored.id },
  );
}

export interface SendResult {
  order: SentOrder;
  /** True when the order had been stored already (a repeated request): nothing new happened. */
  repeated: boolean;
}

/**
 * Sends an order (spec 13.3, steps 4 and 5), all in one transaction. An order id that exists already
 * is answered with the stored order when the content is the same (a retry after a lost answer:
 * no guards, no event, nothing stored twice) and with 409 `orders.orderConflict` otherwise.
 * Otherwise the table has to be active and every item orderable; the bill is opened if the table
 * has none; the guards `orders.order.sending` run (stock reserves quantities); order and lines are
 * stored with a snapshot of name and price. Only after the commit is `orders.order.sent` announced.
 * A rejecting guard rolls everything back.
 */
export async function sendOrder(
  deps: Deps,
  tableId: string,
  order: { id: string; lines: SendOrderLine[] },
  sentBy: string,
): Promise<SendResult> {
  const { storage, tables, catalog, hooks } = deps;
  const outbox = deps.outbox();
  try {
    const sent = await storage.transaction(async (tx): Promise<SendResult> => {
      const before = await storedOrder(storage, order.id, tx);
      if (before !== null) return repeated(before, tableId, order.lines);

      const table = await tables.getTable(tableId, tx);
      if (table === null)
        throw new ApiError(404, 'orders.tableNotFound', 'There is no such table.', { tableId });
      if (!table.active)
        throw new ApiError(409, 'orders.tableInactive', 'This table is switched off.', {
          tableId,
        });

      const snapshots = [];
      for (const line of order.lines) {
        const item = await catalog.getOrderable(line.itemId, tx);
        if (item === null || !item.available)
          throw new ApiError(409, 'orders.itemUnavailable', 'An item cannot be ordered now.', {
            itemId: line.itemId,
            reason: item === null ? 'unknown' : (item.unavailableReason ?? 'inactive'),
          });
        snapshots.push({ ...line, name: item.name, priceCents: item.priceCents });
      }

      await hooks.runGuards(
        'orders.order.sending',
        { orderId: order.id, tableId, lines: order.lines },
        tx,
      );

      const bills = storage.collection<BillRecord>('orders_bills');
      const lines = storage.collection<LineRecord>('orders_lines');
      const [open] = await bills.list({ where: { tableId, status: 'open' } }, { tx });
      const bill = open ?? (await bills.insert({ tableId, status: 'open' }, { tx }));
      await storage
        .collection<OrderRecord>('orders_orders')
        .insert({ id: order.id, billId: bill.id, sentBy }, { tx });
      // The next places of the bill: after its last line, also one that a cancellation removed, so
      // no place is given twice (counting the active lines would). Reads one line, not the bill.
      const [last] = await lines.list(
        {
          where: { billId: bill.id },
          orderBy: [['position', 'desc']],
          limit: 1,
          includeDeleted: true,
        },
        { tx },
      );
      const next = last === undefined ? 0 : last.position + 1;
      const stored: BillLine[] = [];
      for (const [index, line] of snapshots.entries()) {
        const record = await lines.insert(
          {
            orderId: order.id,
            billId: bill.id,
            itemId: line.itemId,
            name: line.name,
            priceCents: line.priceCents,
            qty: line.qty,
            note: line.note ?? null,
            position: next + index,
          },
          { tx },
        );
        stored.push({
          id: record.id,
          orderId: order.id,
          itemId: record.itemId,
          name: record.name,
          priceCents: record.priceCents,
          qty: record.qty,
          note: record.note ?? null,
        });
      }
      const result: SentOrder = { id: order.id, billId: bill.id, tableId, lines: stored };
      outbox.emit('orders.order.sent', result);
      return { order: result, repeated: false };
    });
    outbox.flush();
    return sent;
  } catch (error) {
    outbox.discard();
    // The same id arrived twice at the same moment: the other request stored it first.
    if (error instanceof StorageError && error.code === 'duplicate-id') {
      const stored = await storedOrder(storage, order.id);
      if (stored !== null) return repeated(stored, tableId, order.lines);
    }
    throw error;
  }
}
