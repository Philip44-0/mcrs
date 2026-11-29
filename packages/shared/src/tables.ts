import type { Tx } from './storage';

/** A table as the tables module shows it (`/api/tables` and `tables@1`). */
export interface TableInfo {
  id: string;
  /** Free text such as "B1" or "7"; unique among the tables that are not deleted (any case). */
  label: string;
  /** A switched-off table is not offered to waiters. */
  active: boolean;
  sortOrder: number;
  /** Goes up with every change; send it back as `ifRev` to detect changes made meanwhile. */
  rev: number;
}

/**
 * The contract of the `tables@1` capability (spec 13.2): which tables exist, for the waiter's table
 * selection and for orders, which belong to a table.
 */
export interface TablesProvider {
  /** All tables (not the deleted ones) in their order, switched-off ones included. */
  listTables(): Promise<TableInfo[]>;
  /** One table, or null when it does not exist (or was deleted). */
  getTable(id: string, tx?: Tx): Promise<TableInfo | null>;
}
