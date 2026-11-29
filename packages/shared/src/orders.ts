/** A bill (spec 13.3): one open bill per table; it is closed by paying. */
export type BillStatus = 'open' | 'paid';

/** A table as the waiter's table selection shows it (`GET /api/orders/tables`). */
export interface WaiterTable {
  id: string;
  label: string;
  /** The id of the table's open bill, or null when the table has none. */
  openBillId: string | null;
}
