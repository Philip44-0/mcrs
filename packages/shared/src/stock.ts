import type { Tx } from './storage';

/** The remaining quantity of an item (`/api/stock/levels` and `stock@1`). */
export interface StockLevel {
  itemId: string;
  /** How many are left; null means unlimited (also for an item that was never given a quantity). */
  quantity: number | null;
}

/** The largest quantity that can be set. */
export const MAX_STOCK = 1_000_000;

/**
 * The contract of the `stock@1` capability (spec 13.4): the remaining quantities of the items. An item
 * without a level is unlimited.
 */
export interface StockProvider {
  /** The level of one item (quantity null when it is unlimited). */
  getLevel(itemId: string, tx?: Tx): Promise<StockLevel>;
  /** The items that have a limited quantity. */
  listLevels(): Promise<StockLevel[]>;
}
