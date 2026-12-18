import {
  ApiError,
  DISCOUNT_ITEM_ID,
  MAX_DISCOUNT_REASON,
  isDiscountLine,
  isRowDiscount,
  type DiscountAdded,
  type DiscountAdjusted,
  type DiscountRemoved,
  type DiscountRequest,
  type StorageProvider,
  type Tx,
} from '@mcrs/shared';
import { lineView, type BillRecord, type LineRecord, type OrderRecord } from './index';
import type { Deps } from './pay';

const invalid = (message: string) => new ApiError(400, 'orders.discountInvalid', message);

/** The request cleaned up: ids unique, reason trimmed; or 400. */
function parse(request: DiscountRequest): DiscountRequest {
  const { percent, amountCents, qty } = request;
  const reason = typeof request.reason === 'string' ? request.reason.trim() : '';
  if (reason === '' || [...reason].length > MAX_DISCOUNT_REASON)
    throw invalid(`The reason needs 1 to ${MAX_DISCOUNT_REASON} characters.`);
  if ((percent === undefined) === (amountCents === undefined))
    throw invalid('Give a percent or an amount, not both.');
  if (percent !== undefined && (!Number.isInteger(percent) || percent < 1 || percent > 100))
    throw invalid('A percent is a whole number from 1 to 100.');
  if (amountCents !== undefined && (!Number.isInteger(amountCents) || amountCents < 1))
    throw invalid('An amount is a whole number of cents from 1.');
  const lineIds = request.lineIds;
  if ((lineIds === undefined) !== (qty === undefined))
    throw invalid(
      'A discount on a row needs lines and a number of pieces; one on the bill needs neither.',
    );
  if (lineIds !== undefined) {
    if (!Array.isArray(lineIds) || lineIds.length === 0 || lineIds.length > 100)
      throw invalid('Name 1 to 100 lines.');
    if (!lineIds.every((id) => typeof id === 'string')) throw invalid('Lines are ids.');
    if (!Number.isInteger(qty) || (qty as number) < 1)
      throw invalid('The pieces are a whole number from 1.');
  }
  return { ...request, reason, ...(lineIds ? { lineIds: [...new Set(lineIds)] } : {}) };
}

/** Rounds half up, in whole cents. */
const percentOf = (cents: number, percent: number): number =>
  Math.floor((cents * percent) / 100 + 0.5);

/**
 * Gives a discount (spec 13.11), in one transaction: the bill is open, the pieces exist, the amount is
 * not more than what it discounts (nor, for a waiter, more than `maxPercent`), the guards
 * `orders.bill.discounting` agree; then the discount is stored as a line with a negative price in an
 * order of its own, and `record` writes its audit log in the same transaction. Only after the commit
 * is `orders.bill.discounted` announced.
 */
export async function addDiscount(
  deps: Deps,
  input: DiscountRequest,
  record?: (added: DiscountAdded, tx: Tx) => Promise<void>,
): Promise<DiscountAdded> {
  const request = parse(input);
  const { storage, hooks } = deps;
  const outbox = deps.outbox();
  try {
    const result = await storage.transaction(async (tx) => {
      const bills = storage.collection<BillRecord>('orders_bills');
      const lines = storage.collection<LineRecord>('orders_lines');
      const orders = storage.collection<OrderRecord>('orders_orders');
      const bill = await bills.get(request.billId, { tx });
      if (bill === null)
        throw new ApiError(404, 'orders.billNotFound', 'There is no such bill.', {
          billId: request.billId,
        });
      if (bill.status !== 'open')
        throw new ApiError(409, 'orders.billPaid', 'This bill was paid already.', {
          billId: request.billId,
        });
      const all = await lines.list(
        { where: { billId: bill.id }, orderBy: [['position', 'asc']] },
        { tx },
      );
      const discounts = all.filter((line) => isDiscountLine(lineView(line)));
      const items = all.filter((line) => !isDiscountLine(lineView(line)));
      const value = (line: LineRecord) => line.qty * line.priceCents;

      let baseCents: number;
      let limitCents: number;
      let forLineIds: string[] | null = null;
      let sentBy: string | undefined;
      let qty: number | null = null;
      if (request.lineIds === undefined) {
        // The whole bill: what it comes to now.
        baseCents = all.reduce((sum, line) => sum + value(line), 0);
        limitCents = baseCents;
      } else {
        const found = request.lineIds.map((id) => items.find((line) => line.id === id));
        if (found.some((line) => line === undefined))
          throw new ApiError(404, 'orders.lineNotFound', 'A line is not on the bill any more.');
        const chosen = found as LineRecord[];
        const available = chosen.reduce((sum, line) => sum + line.qty, 0);
        qty = request.qty as number;
        if (qty > available)
          throw new ApiError(409, 'orders.discountTooMany', 'There are not that many pieces.', {
            available,
          });
        // The pieces come from the oldest line first.
        let left = qty;
        baseCents = 0;
        forLineIds = [];
        for (const line of chosen) {
          if (left === 0) break;
          const take = Math.min(left, line.qty);
          baseCents += take * line.priceCents;
          forLineIds.push(line.id);
          left -= take;
        }
        // What the lines come to, less the discounts that are on them already.
        const involved = new Set(forLineIds);
        const valueOfLines = chosen.reduce((sum, line) => sum + value(line), 0);
        const taken = discounts
          .filter(
            (d) =>
              isRowDiscount(lineView(d)) && (d.forLineIds ?? []).some((id) => involved.has(id)),
          )
          .reduce((sum, d) => sum - value(d), 0);
        limitCents = Math.min(baseCents, valueOfLines - taken);
        const first = orders.get(chosen[0]!.orderId, { tx });
        sentBy = (await first)?.sentBy;
      }

      const amountCents =
        request.percent !== undefined
          ? percentOf(baseCents, request.percent)
          : request.amountCents!;
      if (amountCents < 1 || amountCents > limitCents)
        throw new ApiError(409, 'orders.discountTooHigh', 'The discount is more than it can be.', {
          maxCents: Math.max(0, limitCents),
        });
      if (
        request.maxPercent !== undefined &&
        request.maxPercent !== null &&
        amountCents > percentOf(baseCents, request.maxPercent)
      )
        throw new ApiError(409, 'orders.discountTooHigh', 'The discount is more than allowed.', {
          maxPercent: request.maxPercent,
        });

      await hooks.runGuards(
        'orders.bill.discounting',
        {
          billId: bill.id,
          tableId: bill.tableId,
          amountCents,
          reason: request.reason,
          userId: request.userId,
        },
        tx,
      );

      // The discount sits in an order of its own, so that every line has one; for the reports it
      // counts for the waiter of what it discounts.
      if (sentBy === undefined) {
        const [firstOrder] = await orders.list(
          { where: { billId: bill.id }, orderBy: [['createdAt', 'asc']], limit: 1 },
          { tx },
        );
        sentBy = firstOrder?.sentBy ?? request.userId;
      }
      const order = await orders.insert({ billId: bill.id, sentBy }, { tx });
      const last = all.reduce((max, line) => Math.max(max, line.position), -1);
      const [lastEver] = await lines.list(
        {
          where: { billId: bill.id },
          orderBy: [['position', 'desc']],
          limit: 1,
          includeDeleted: true,
        },
        { tx },
      );
      const stored = await lines.insert(
        {
          orderId: order.id,
          billId: bill.id,
          itemId: DISCOUNT_ITEM_ID,
          parentId: null,
          name: request.reason,
          priceCents: -amountCents,
          qty: 1,
          note: null,
          position: Math.max(last, lastEver?.position ?? -1) + 1,
          kind: 'discount',
          reason: request.reason,
          forLineIds,
        },
        { tx },
      );
      const added: DiscountAdded = {
        id: stored.id,
        billId: bill.id,
        tableId: bill.tableId,
        lineIds: forLineIds,
        qty,
        kind: request.percent !== undefined ? 'percent' : 'amount',
        percent: request.percent ?? null,
        amountCents,
        baseCents,
        reason: request.reason,
        userId: request.userId,
        at: new Date().toISOString(),
      };
      if (record) await record(added, tx);
      outbox.emit('orders.bill.discounted', added);
      return added;
    });
    outbox.flush();
    return result;
  } catch (error) {
    outbox.discard();
    throw error;
  }
}

/** Removes a discount from an open bill (spec 13.11), in one transaction; `orders.discount.removed` follows the commit. */
export async function removeDiscount(
  deps: Deps,
  input: { discountId: string; userId: string },
  record?: (removed: DiscountRemoved, tx: Tx) => Promise<void>,
): Promise<DiscountRemoved> {
  const { storage } = deps;
  const outbox = deps.outbox();
  try {
    const result = await storage.transaction(async (tx) => {
      const lines = storage.collection<LineRecord>('orders_lines');
      const line = await lines.get(input.discountId, { tx });
      if (line === null || !isDiscountLine(lineView(line)))
        throw new ApiError(404, 'orders.discountNotFound', 'There is no such discount.', {
          id: input.discountId,
        });
      const bill = await storage.collection<BillRecord>('orders_bills').get(line.billId, { tx });
      if (bill === null || bill.status !== 'open')
        throw new ApiError(409, 'orders.billPaid', 'This bill was paid already.', {
          billId: line.billId,
        });
      await lines.remove(line.id, { tx });
      const removed: DiscountRemoved = {
        id: line.id,
        billId: bill.id,
        tableId: bill.tableId,
        lineIds: line.forLineIds && line.forLineIds.length > 0 ? line.forLineIds : null,
        amountCents: -line.priceCents * line.qty,
        reason: line.reason ?? line.name,
        userId: input.userId,
        at: new Date().toISOString(),
      };
      if (record) await record(removed, tx);
      outbox.emit('orders.discount.removed', removed);
      return removed;
    });
    outbox.flush();
    return result;
  } catch (error) {
    outbox.discard();
    throw error;
  }
}

/**
 * After pieces were cancelled (spec 13.7, 13.11): a discount on a row is never more than what is
 * left of the lines it belongs to. It shrinks to it, and goes away at nothing. Returns what changed,
 * for the event `orders.discount.adjusted`.
 */
export async function shrinkDiscounts(
  storage: StorageProvider,
  tx: Tx,
  billId: string,
  tableId: string,
  touched: ReadonlySet<string>,
): Promise<DiscountAdjusted[]> {
  const lines = storage.collection<LineRecord>('orders_lines');
  const all = await lines.list({ where: { billId } }, { tx });
  const byId = new Map(all.map((line) => [line.id, line]));
  const adjusted: DiscountAdjusted[] = [];
  for (const line of all) {
    const view = lineView(line);
    if (!isRowDiscount(view) || !(line.forLineIds ?? []).some((id) => touched.has(id))) continue;
    const alive = (line.forLineIds ?? []).filter((id) => byId.has(id));
    const left = alive.reduce((sum, id) => sum + byId.get(id)!.qty * byId.get(id)!.priceCents, 0);
    const amount = -line.priceCents * line.qty;
    if (amount <= left && alive.length === (line.forLineIds ?? []).length) continue;
    const to = Math.min(amount, left);
    if (to <= 0) await lines.remove(line.id, { tx });
    else await lines.update(line.id, { priceCents: -to, qty: 1, forLineIds: alive }, { tx });
    if (to !== amount)
      adjusted.push({
        id: line.id,
        billId,
        tableId,
        reason: line.reason ?? line.name,
        fromCents: amount,
        toCents: Math.max(0, to),
        at: new Date().toISOString(),
      });
  }
  return adjusted;
}
