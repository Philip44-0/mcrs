import type { EventOutbox, ModuleHooks } from '@mcrs/core-server';
import {
  ApiError,
  MAX_CANCEL_REASON,
  type CancelRequest,
  type CancelledLine,
  type DiscountAdjusted,
  type OrderCancelled,
  type StorageProvider,
  type Tx,
} from '@mcrs/shared';
import { shrinkDiscounts } from './discount';
import type { BillRecord, LineRecord, OrderRecord } from './index';

interface Deps {
  storage: StorageProvider;
  hooks: ModuleHooks;
  outbox: () => EventOutbox;
}

/** At most this many lines in one cancellation (a merged row has one line per order). */
const MAX_LINES = 100;

function invalid(message: string): ApiError {
  return new ApiError(400, 'orders.cancelInvalid', message);
}

/** Checks a cancel request and gives it back cleaned up (unique ids, trimmed reason). */
export function parseCancel(request: CancelRequest): CancelRequest {
  const ids = Array.isArray(request.lineIds) ? request.lineIds : [];
  if (ids.length === 0 || ids.length > MAX_LINES || !ids.every((id) => typeof id === 'string'))
    throw invalid(`Name 1 to ${MAX_LINES} lines.`);
  if (!Number.isInteger(request.qty) || request.qty < 1)
    throw invalid('The quantity has to be a whole number from 1.');
  const reason = typeof request.reason === 'string' ? request.reason.trim() : '';
  if (reason === '' || reason.length > MAX_CANCEL_REASON)
    throw invalid(`The reason needs 1 to ${MAX_CANCEL_REASON} characters.`);
  return {
    lineIds: [...new Set(ids)],
    qty: request.qty,
    reason,
    userId: request.userId,
    ...(request.sentAfter === undefined ? {} : { sentAfter: request.sentAfter }),
  };
}

/**
 * Cancels pieces of sent lines (spec 13.7), in one transaction: all lines exist and belong to one open
 * bill, they have enough pieces, the guards `orders.order.cancelling` agree; then the pieces are taken
 * from the newest line first (a line at 0 is removed) and `record` writes its audit log in the same
 * transaction. Only after the commit is `orders.order.cancelled` announced.
 */
export async function cancelLines(
  deps: Deps,
  input: CancelRequest,
  record?: (cancelled: OrderCancelled, tx: Tx) => Promise<void>,
): Promise<OrderCancelled> {
  const request = parseCancel(input);
  const { storage, hooks } = deps;
  const outbox = deps.outbox();
  const adjusted: DiscountAdjusted[] = [];
  try {
    const result = await storage.transaction(async (tx) => {
      const linesOf = storage.collection<LineRecord>('orders_lines');
      const found = await linesOf.list({ where: { id: { in: request.lineIds } } }, { tx });
      if (found.length !== request.lineIds.length)
        throw new ApiError(404, 'orders.lineNotFound', 'A line is not on the bill any more.');
      const billIds = new Set(found.map((line) => line.billId));
      if (billIds.size !== 1) throw invalid('The lines have to be on one bill.');
      const billId = found[0]!.billId;
      const bill = await storage.collection<BillRecord>('orders_bills').get(billId, { tx });
      if (bill === null || bill.status !== 'open')
        throw new ApiError(409, 'orders.billPaid', 'This bill was paid already.', { billId });
      const available = found.reduce((sum, line) => sum + line.qty, 0);
      if (request.qty > available)
        throw new ApiError(409, 'orders.cancelTooMany', 'There are not that many pieces.', {
          available,
        });

      // A line is as old as its order, also after it moved to another bill.
      let eligible = found;
      if (request.sentAfter !== undefined) {
        const since = Date.parse(request.sentAfter);
        const sent = await storage
          .collection<OrderRecord>('orders_orders')
          .list({ where: { id: { in: found.map((line) => line.orderId) } } }, { tx });
        const fresh = new Set(
          sent.filter((order) => Date.parse(order.createdAt) >= since).map((order) => order.id),
        );
        eligible = found.filter((line) => fresh.has(line.orderId));
        if (request.qty > eligible.reduce((sum, line) => sum + line.qty, 0))
          throw new ApiError(409, 'orders.cancelTooLate', 'These were sent too long ago.');
      }

      await hooks.runGuards(
        'orders.order.cancelling',
        {
          billId,
          tableId: bill.tableId,
          lineIds: request.lineIds,
          qty: request.qty,
          reason: request.reason,
          userId: request.userId,
        },
        tx,
      );

      // The newest pieces go first: the last order is the most likely mistake.
      let rest = request.qty;
      const lines: CancelledLine[] = [];
      for (const line of [...eligible].sort((a, b) => b.position - a.position)) {
        if (rest === 0) break;
        const take = Math.min(rest, line.qty);
        rest -= take;
        const left = line.qty - take;
        if (left === 0) await linesOf.remove(line.id, { tx });
        else await linesOf.update(line.id, { qty: left }, { tx, ifRev: line.rev });
        lines.push({
          lineId: line.id,
          orderId: line.orderId,
          itemId: line.itemId,
          ...(line.parentId ? { parentId: line.parentId } : {}),
          name: line.name,
          priceCents: line.priceCents,
          note: line.note ?? null,
          qty: take,
          left,
        });
      }

      // A discount on a row is never more than what is left of it.
      const touched = new Set(lines.map((line) => line.lineId));
      adjusted.push(...(await shrinkDiscounts(storage, tx, billId, bill.tableId, touched)));

      const cancelled: OrderCancelled = {
        billId,
        tableId: bill.tableId,
        reason: request.reason,
        userId: request.userId,
        cancelledAt: new Date().toISOString(),
        lines,
      };
      if (record) await record(cancelled, tx);
      outbox.emit('orders.order.cancelled', cancelled);
      for (const change of adjusted) outbox.emit('orders.discount.adjusted', change);
      return cancelled;
    });
    outbox.flush();
    return result;
  } catch (error) {
    outbox.discard();
    throw error;
  }
}
