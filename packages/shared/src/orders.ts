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
