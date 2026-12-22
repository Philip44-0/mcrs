import type { Tx } from './storage';

/**
 * A bill (spec 13.3): one open bill per table. It is closed by paying, or noted: somebody pays later
 * and it counts as revenue only once an admin marks it paid. `merged` is a bill whose lines were
 * joined into the open bill of another table; it counts for nobody.
 */
export type BillStatus = 'open' | 'noted' | 'paid' | 'merged';

/** The largest tip of one payment, in cents: a guard against typing mistakes. */
export const MAX_TIP_CENTS = 1_000_000;

/** The longest name of who will pay a noted bill. */
export const MAX_NOTE_NAME = 100;

/** The longest note of a line, in characters (typed or made of quick notes). */
export const MAX_LINE_NOTE = 200;

/** How many quick notes the admin can keep (spec 13.3, "Quick notes"). */
export const MAX_QUICK_NOTES = 50;

/** A ready-made note that waiters tap; `categories` are top-level category ids, none = everywhere. */
export interface QuickNote {
  id: string;
  text: string;
  categories: string[];
}

/** A table as the waiter's table selection shows it (`GET /api/orders/tables`). */
export interface WaiterTable {
  id: string;
  label: string;
  /** The id of the table's open bill, or null when the table has none. */
  openBillId: string | null;
}

/** A sent line of a bill (read-only): the item with the name and price it had when it was sent. */
export interface BillLine {
  id: string;
  /** The order ("round") it was sent with. */
  orderId: string;
  itemId: string;
  /** For a choice: the item it belongs to (spec 13.1). */
  parentId?: string;
  name: string;
  priceCents: number;
  qty: number;
  note: string | null;
  /**
   * `discount` for a discount line (spec 13.11): a negative price, one piece, the reason as `name`.
   * Without it the line is an item.
   */
  kind?: 'discount';
  /** For a discount line: why (the same as `name`). */
  reason?: string;
  /** For a discount on a row: the lines it belongs to; none for a discount on the whole bill. */
  forLineIds?: string[];
}

/** A table and its open bill (`GET /api/orders/bills/:tableId`). */
export interface TableBill {
  table: { id: string; label: string };
  /** The open bill with its sent lines in the order they were sent, or null when there is none. */
  bill: { id: string; status: BillStatus; lines: BillLine[] } | null;
}

/** A line as the client sends it: the server takes name and price from the catalog. */
export interface SendOrderLine {
  itemId: string;
  qty: number;
  note?: string;
}

/** The body of `POST /api/orders/bills/:tableId/orders`. The id is chosen by the client (UUIDv7). */
export interface SendOrderRequest {
  id: string;
  lines: SendOrderLine[];
}

/** A sent order: the answer of sending and the payload of the event `orders.order.sent`. */
export interface SentOrder {
  id: string;
  billId: string;
  tableId: string;
  lines: BillLine[];
}

/** At most this many parts in one payment (a merged row has one line per order). */
export const MAX_PAY_PARTS = 100;

/**
 * Some pieces of a line that are paid now, in the body of paying (`lines`, spec 13.3, step 6b): the
 * line's id and how many of its pieces.
 */
export interface PayPart {
  lineId: string;
  qty: number;
}

/** A table as `orders.bill.moved` names it. */
export interface MovedTable {
  id: string;
  label: string;
}

/**
 * An open bill that moved to another table (spec 13.3, step 8): the payload of the event
 * `orders.bill.moved` and of the guard `orders.bill.moving` (without the labels and order ids).
 * With `intoBillId` the bill was joined into the open bill of the other table.
 */
export interface BillMoved {
  /** The bill that moved (the one that was merged, when joined). */
  billId: string;
  /** The open bill it was joined into; null when it simply moved to a free table. */
  intoBillId: string | null;
  fromTable: MovedTable;
  toTable: MovedTable;
  /**
   * The orders (rounds) whose pieces moved completely, so their kitchen tickets show the new table.
   * When only some pieces of an order moved, the order is not named.
   */
  orderIds: string[];
  /** For a part (spec 13.3, step 8): the pieces that moved, as lines of the open bill they went to. */
  lines?: BillLine[];
}

/** The answer of moving a bill: the open bill that holds the lines now, on the new table. */
export interface MoveResult {
  bill: { id: string; tableId: string };
  /** True when the bill (or the part) was added to an open bill that the target table had. */
  joined: boolean;
  /** For a part: the bill on the old table, which still has the rest; null otherwise. */
  rest: { id: string } | null;
}

/** A paid bill: the answer of paying and the payload of the event `orders.bill.paid`. */
export interface PaidBill {
  id: string;
  tableId: string;
  /** The sum of its lines in cents. */
  totalCents: number;
  /** When it was paid (`Date.toISOString()`). */
  paidAt: string;
  /** The id of the user who closed it. */
  paidBy: string;
  /** The tip in cents, when one was given. It is not part of the total and is no revenue. */
  tipCents?: number;
  /** Its sent lines in the order they were sent (for receipts, spec 13.5). */
  lines: BillLine[];
}

/** A noted bill: the answer of noting and the payload of the event `orders.bill.noted`. */
export interface NotedBill {
  id: string;
  tableId: string;
  totalCents: number;
  /** Who will pay, as typed. */
  name: string;
  notedAt: string;
  /** The id of the user who noted it. */
  notedBy: string;
  lines: BillLine[];
}

/** A noted bill that is not paid yet, for the admin's list and the reports. */
export interface NotedBillSummary {
  id: string;
  tableId: string;
  /** The table's label now; null when the table no longer exists. */
  tableLabel: string | null;
  name: string;
  totalCents: number;
  notedAt: string;
}

/** A line of a paid bill for reports: with who sent it and when. */
export interface PaidBillLine extends BillLine {
  /** The id of the user who sent the order of this line. */
  sentBy: string;
  /** When its order was sent (`Date.toISOString()`). */
  sentAt: string;
}

/** A paid bill as `orders@1` lists it for reports (spec 7.3, 13.6). */
export interface PaidBillSummary {
  id: string;
  tableId: string;
  /** The table's label now; null when the table no longer exists. */
  tableLabel: string | null;
  totalCents: number;
  paidAt: string;
  paidBy: string;
  /** The tip in cents, for whoever took the payment (`paidBy`); not part of `totalCents`. */
  tipCents?: number;
  /** Who paid it later, when it was noted first (it then counts for no waiter). */
  payer?: string;
  /** Its lines in the order they were sent. */
  lines: PaidBillLine[];
}

/**
 * The contract of the capability `orders@1` (spec 7.3): what other modules may read of the bills.
 * Reports use it; they never read the orders collections themselves.
 */
export interface OrdersProvider {
  /** The bills paid from `from` (inclusive) to `to` (exclusive), ISO 8601, oldest first. */
  listPaidBills(range: { from: string; to: string }): Promise<PaidBillSummary[]>;
  /** The bills noted from `from` (inclusive) to `to` (exclusive) and not paid yet, oldest first. */
  listNotedBills(range: { from: string; to: string }): Promise<NotedBillSummary[]>;
  /**
   * Cancels pieces of sent lines of an open bill (spec 13.7), in one transaction: the guards
   * `orders.order.cancelling` run, the pieces are taken off the newest of the given lines first (a
   * line at 0 is removed), `record` runs inside the transaction (an audit log), and after the commit
   * `orders.order.cancelled` is announced. Errors: 400 `orders.cancelInvalid`, 404
   * `orders.lineNotFound`, 409 `orders.billPaid`, 409 `orders.cancelTooMany`, or a guard's refusal.
   */
  cancelLines(
    request: CancelRequest,
    record?: (cancelled: OrderCancelled, tx: Tx) => Promise<void>,
  ): Promise<OrderCancelled>;
  /**
   * Gives a discount on an open bill (spec 13.11), in one transaction: on `qty` pieces of a row
   * (`lineIds`) or on the whole bill, as a percent or an amount. The guards `orders.bill.discounting`
   * run, the discount is stored as a line with a negative price, `record` runs inside the
   * transaction (an audit log), and after the commit `orders.bill.discounted` is announced. Errors:
   * 400 `orders.discountInvalid`, 404 `orders.lineNotFound`, 409 `orders.billPaid`, 409
   * `orders.discountTooMany`, 409 `orders.discountTooHigh`, or a guard's refusal.
   */
  addDiscount(
    request: DiscountRequest,
    record?: (added: DiscountAdded, tx: Tx) => Promise<void>,
  ): Promise<DiscountAdded>;
  /** Removes a discount from an open bill (404 `orders.discountNotFound`, 409 `orders.billPaid`). */
  removeDiscount(
    request: { discountId: string; userId: string },
    record?: (removed: DiscountRemoved, tx: Tx) => Promise<void>,
  ): Promise<DiscountRemoved>;
}

/**
 * What to discount (spec 13.11): `qty` pieces of the lines of one row (`lineIds`), or the whole bill
 * without `lineIds`; a `percent` (1 to 100) or an `amountCents`, never both.
 */
export interface DiscountRequest {
  billId: string;
  lineIds?: string[];
  qty?: number;
  percent?: number;
  amountCents?: number;
  /** Why, 1 to 200 characters. */
  reason: string;
  /** Who gives it. */
  userId: string;
  /** At most this percent of what is discounted (a limit for waiters); null or left out: none. */
  maxPercent?: number | null;
}

/** A discount that was given: the answer of `addDiscount` and the payload of `orders.bill.discounted`. */
export interface DiscountAdded {
  /** The id of the discount line. */
  id: string;
  billId: string;
  tableId: string;
  /** The lines it belongs to; null for the whole bill. */
  lineIds: string[] | null;
  /** How many pieces of the row; null for the whole bill. */
  qty: number | null;
  kind: 'percent' | 'amount';
  percent: number | null;
  /** The discount in cents (positive). */
  amountCents: number;
  /** What it was taken from, in cents. */
  baseCents: number;
  reason: string;
  userId: string;
  at: string;
}

/** A discount that was removed: the answer of `removeDiscount` and the payload of `orders.discount.removed`. */
export interface DiscountRemoved {
  id: string;
  billId: string;
  tableId: string;
  lineIds: string[] | null;
  amountCents: number;
  reason: string;
  userId: string;
  at: string;
}

/**
 * A discount that became smaller or went away because pieces it belonged to were cancelled: the
 * payload of `orders.discount.adjusted`.
 */
export interface DiscountAdjusted {
  id: string;
  billId: string;
  tableId: string;
  reason: string;
  fromCents: number;
  /** 0 when the discount went away. */
  toCents: number;
  at: string;
}

/** What to cancel: `qty` pieces of these lines (one bill; for a merged row, all its lines). */
export interface CancelRequest {
  /** Only pieces of orders sent at or after this time (ISO 8601) may be cancelled (spec 13.7). */
  sentAfter?: string;
  lineIds: string[];
  qty: number;
  /** Why, 1 to 200 characters. */
  reason: string;
  /** Who cancels. */
  userId: string;
}

/** A line that lost pieces: `qty` is how many were cancelled, `left` how many remain. */
export interface CancelledLine {
  lineId: string;
  orderId: string;
  itemId: string;
  /** For a choice: the item it belongs to. */
  parentId?: string;
  name: string;
  priceCents: number;
  note: string | null;
  qty: number;
  left: number;
}

/** The payload of the event `orders.order.cancelled` and the answer of `cancelLines`. */
export interface OrderCancelled {
  billId: string;
  tableId: string;
  reason: string;
  userId: string;
  cancelledAt: string;
  lines: CancelledLine[];
}

/** An entry of the cancellations audit log (`GET /api/cancellations/log`, spec 13.7). */
export interface CancelLogEntry {
  id: string;
  billId: string;
  tableId: string;
  lineId: string;
  orderId: string;
  itemId: string;
  name: string;
  priceCents: number;
  /** Pieces cancelled. */
  qty: number;
  reason: string;
  userId: string;
  /** The user's name at the time. */
  userName: string;
  cancelledAt: string;
}

/** The longest reason for a cancellation. */
export const MAX_CANCEL_REASON = 200;

/** What `mergeLines` compares: lines with the same item, price and note are one line. */
export interface MergeableLine {
  /** The ids of the stored lines behind this one; merged lines get all of them. */
  lineIds?: string[];
  /** A discount line is never merged with another one. */
  kind?: 'discount';
  itemId: string;
  priceCents: number;
  qty: number;
  note: string | null;
}

/**
 * The lines as the bill and the receipt show them (spec 13.3): the same item, sent with the same
 * price and note in several orders, becomes one line with the quantities added up, where it was
 * first sent. The stored lines stay one per order (kitchen tickets, cancellations need them); this
 * is only for showing. Returns copies; the lines given are not changed.
 */
export function mergeLines<T extends MergeableLine>(lines: readonly T[]): T[] {
  const merged = new Map<string, T>();
  let own = 0;
  for (const line of lines) {
    const key =
      line.kind === 'discount'
        ? `discount ${own++}`
        : JSON.stringify([line.itemId, line.priceCents, line.note ?? null]);
    const known = merged.get(key);
    if (known) {
      known.qty += line.qty;
      if (known.lineIds && line.lineIds) known.lineIds = [...known.lineIds, ...line.lineIds];
    } else merged.set(key, { ...line, ...(line.lineIds ? { lineIds: [...line.lineIds] } : {}) });
  }
  return [...merged.values()];
}

/** `GET /api/cancellations/config` (spec 13.7): what the rules mean for the user who asks. */
export interface CancelConfig {
  mayCancel: boolean;
  /** Free text is switched off; never true while the list of quick reasons is empty. */
  onlyQuickReasons: boolean;
  /** The list the admin keeps; null: none saved, so the app offers its four translated ones. */
  quickReasons: string[] | null;
}
