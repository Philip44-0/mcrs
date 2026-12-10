import type { Tx } from './storage';

/**
 * The contract of the `catalog@1` capability (spec 7.3): what can be ordered. The orders module takes
 * a snapshot of name and price from `getOrderable` for every order line, so replacing the catalog
 * module never corrupts order history.
 */
export interface Orderable {
  id: string;
  name: string;
  /** What it costs now (a choice without a price of its own: the price of its item). */
  priceCents: number;
  /** False when the item, its sub-category or its category is deactivated, or a filter says so. */
  available: boolean;
  unavailableReason?: 'inactive' | 'sold-out' | 'no-price' | string;
  /** Names of the category and the sub-category, for example ["Drinks", "Soft drinks"]. */
  /** For a choice: the item it belongs to. What is counted per item (stock) is counted there. */
  parentId?: string;
  /** The choices of an item, in a list of orderables: one of them is ordered, not the item. */
  choices?: Orderable[];
  path: string[];
}

export interface CatalogProvider {
  /** One item, or null when it does not exist (or was removed). */
  getOrderable(itemId: string, tx?: Tx): Promise<Orderable | null>;
  /** The items of a sub-category in their order, passed through the filter `catalog.items.list`. */
  listOrderables(subCategoryId: string, request?: unknown): Promise<Orderable[]>;
  /**
   * Puts the children of `parentId` in this order (null: the top-level categories; a category: its
   * sub-categories; a sub-category: its items). `orderedIds` has to list exactly those children.
   */
  reorder(parentId: string | null, orderedIds: string[]): Promise<void>;
}

/** A category or sub-category as the API shows it. */
export interface CatalogCategory {
  id: string;
  name: string;
  /** Null for a top-level category. */
  parentId: string | null;
  active: boolean;
  sortOrder: number;
  /** Goes up with every change; send it back as `ifRev` to detect changes made meanwhile. */
  rev: number;
}

/** An item as the API shows it. */
export interface CatalogItem {
  id: string;
  /** The sub-category it belongs to. */
  categoryId: string;
  /** For a choice of an item: that item. */
  parentId?: string;
  name: string;
  /**
   * The price as saved, in cents. Null is no price (0 is free): a choice then uses the price of its
   * item, and something without any price cannot be ordered (`unavailableReason: 'no-price'`).
   */
  priceCents: number | null;
  active: boolean;
  sortOrder: number;
  /** Goes up with every change; send it back as `ifRev` to detect changes made meanwhile. */
  rev: number;
}

/** What a category contains (`GET /api/catalog/categories/:id/contents`). */
export interface CategoryContents {
  subCategories: number;
  items: number;
}
