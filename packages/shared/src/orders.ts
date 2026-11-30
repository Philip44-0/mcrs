/** A bill (spec 13.3): one open bill per table; it is closed by paying. */
export type BillStatus = 'open' | 'paid';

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
  name: string;
  priceCents: number;
  qty: number;
  note: string | null;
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
  /** Its sent lines in the order they were sent (for receipts, spec 13.5). */
  lines: BillLine[];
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
}

/** What `mergeLines` compares: lines with the same item, price and note are one line. */
export interface MergeableLine {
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
  for (const line of lines) {
    const key = JSON.stringify([line.itemId, line.priceCents, line.note ?? null]);
    const known = merged.get(key);
    if (known) known.qty += line.qty;
    else merged.set(key, { ...line });
  }
  return [...merged.values()];
}
