import type { EventOutbox, ModuleHooks } from '@mcrs/core-server';
import {
  ApiError,
  MAX_PAY_PARTS,
  MAX_TIP_CENTS,
  type BillLine,
  type PaidBill,
  type PayPart,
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
  parts?: PayPart[],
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
      const allCents = lines.reduce((sum, line) => sum + line.qty * line.priceCents, 0);
      const part = parts === undefined ? null : pick(lines, parts);
      const totalCents = part === null ? allCents : part.totalCents;

      await hooks.runGuards(
        'orders.bill.paying',
        { billId, tableId: bill.tableId, totalCents },
        tx,
      );

      if (part !== null) {
        // A part: the pieces leave the open bill and become a paid bill of their own.
        const at = new Date().toISOString();
        const created = await bills.insert({ tableId: bill.tableId, status: 'open' }, { tx });
        const linesOf = storage.collection<LineRecord>('orders_lines');
        const moved: LineRecord[] = [];
        for (const { line, qty } of part.pieces) {
          if (qty === line.qty) {
            moved.push(await linesOf.update(line.id, { billId: created.id }, { tx }));
          } else {
            await linesOf.update(line.id, { qty: line.qty - qty }, { tx });
            moved.push(
              await linesOf.insert(
                {
                  orderId: line.orderId,
                  billId: created.id,
                  itemId: line.itemId,
                  parentId: line.parentId ?? null,
                  name: line.name,
                  priceCents: line.priceCents,
                  qty,
                  note: line.note ?? null,
                  position: line.position,
                },
                { tx },
              ),
            );
          }
        }
        const { patch, result } = close(
          {
            id: created.id,
            tableId: bill.tableId,
            totalCents,
            at,
            lines: moved.sort((a, b) => a.position - b.position).map(lineView),
          },
          outbox,
        );
        await bills.update(created.id, patch, { tx });
        return result;
      }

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

/** The pieces a part takes from the lines of a bill, and what they cost; null when they are all of it. */
export function pick(
  lines: LineRecord[],
  parts: PayPart[],
): { pieces: Array<{ line: LineRecord; qty: number }>; totalCents: number } | null {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const pieces = parts.map((part) => {
    const line = byId.get(part.lineId);
    if (line === undefined)
      throw new ApiError(404, 'orders.lineNotFound', 'A line is not on the bill any more.');
    if (part.qty > line.qty)
      throw new ApiError(409, 'orders.partTooMany', 'There are not that many pieces.', {
        lineId: line.id,
        available: line.qty,
      });
    return { line, qty: part.qty };
  });
  const all = pieces.length === lines.length && pieces.every(({ line, qty }) => qty === line.qty);
  if (all) return null;
  return {
    pieces,
    totalCents: pieces.reduce((sum, { line, qty }) => sum + qty * line.priceCents, 0),
  };
}

/** The `lines` of the body of paying: absent means the whole bill. */
export function parseParts(body: unknown): PayPart[] | undefined {
  const lines = (body as { lines?: unknown } | null | undefined)?.lines;
  if (lines === undefined) return undefined;
  const bad = (): ApiError =>
    new ApiError(
      400,
      'orders.invalidParts',
      `Name 1 to ${MAX_PAY_PARTS} different lines with a whole number of pieces from 1.`,
    );
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_PAY_PARTS) throw bad();
  const seen = new Set<string>();
  return lines.map((entry: unknown) => {
    const { lineId, qty } = (entry ?? {}) as Partial<PayPart>;
    if (
      typeof lineId !== 'string' ||
      !Number.isInteger(qty) ||
      (qty as number) < 1 ||
      seen.has(lineId)
    )
      throw bad();
    seen.add(lineId);
    return { lineId, qty: qty as number };
  });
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
  parts?: PayPart[],
): Promise<PaidBill> {
  return closeBill(
    deps,
    billId,
    ({ at, ...bill }, outbox) => {
      const tip = tipCents > 0 ? { tipCents } : {};
      const result: PaidBill = { ...bill, paidAt: at, paidBy, ...tip };
      outbox.emit('orders.bill.paid', result);
      return { patch: { status: 'paid', paidAt: at, paidBy, ...tip }, result };
    },
    parts,
  );
}
