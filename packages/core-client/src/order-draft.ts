import { InjectionToken } from '@angular/core';

/** What the draft needs of an item: its id and, for showing the bill, its name and price. */
export interface DraftItem {
  readonly id: string;
  readonly name: string;
  readonly priceCents: number;
  /** The top-level category the item was picked in, so the note dialog can offer the quick notes for it. */
  readonly categoryId?: string;
}

/**
 * The draft bill of a table as other modules see it (spec 13.3): the lines not sent yet. It lives on
 * the client only. The `orders` module provides `ORDER_DRAFT`; the catalog's item tiles use it to add
 * an item and to show how many are in the draft. Without a provider the items cannot be tapped.
 */
export interface OrderDraft {
  /** Adds one of the item to the table's draft (or one more, when it is there already). */
  add(tableId: string, item: DraftItem): void;
  /** How many of the item are in the table's draft. Reads a signal, so templates follow changes. */
  quantity(tableId: string, itemId: string): number;
}

export const ORDER_DRAFT = new InjectionToken<OrderDraft>('mcrs order draft');
