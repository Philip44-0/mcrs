import { InjectionToken, Injector, type Signal } from '@angular/core';
import type { BillLine } from '@mcrs/shared';

/**
 * The bill on screen, as the components in the slot `bill.footer.actions` (and `bill.line.actions`)
 * see it (spec 11.2, 13.3). The bill view of the orders module provides it; `orders` adds Pay there,
 * `output` a reprint button, and so on.
 */
export interface BillContext {
  /** The table of the bill. */
  readonly tableId: Signal<string>;
  /** Its label, for example "B1" (empty while loading). */
  readonly tableLabel: Signal<string>;
  /** The open bill on the server, or null when nothing was sent yet. */
  readonly billId: Signal<string | null>;
  /** The sum of the sent lines in cents: what is to be paid. */
  readonly sentCents: Signal<number>;
  /** The sent lines as the server stores them, one per order (empty without a bill). */
  readonly sentLines: Signal<readonly BillLine[]>;
  /** How many new (not sent) pieces the draft has. */
  readonly newCount: Signal<number>;
  /** Whether an order of this table is on its way and not confirmed yet. */
  readonly pending: Signal<boolean>;
  /** Loads the bill from the server again, for example after a change. */
  reload(): Promise<void>;
}

export const BILL_CONTEXT = new InjectionToken<BillContext>('mcrs bill context');

/**
 * One sent line of the bill on screen, as the components in the slot `bill.line.actions` see it (spec
 * 11.2, 13.7). A row can stand for several stored lines (the same item from several orders, see
 * `mergeLines`): `lineIds` names all of them, `qty` is their sum.
 */
export interface BillLineContext {
  readonly lineIds: readonly string[];
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  readonly priceCents: number;
  readonly note: string | null;
  /** `discount` for a discount line of the bill (spec 13.11); an item row has none. */
  readonly kind?: 'discount';
  /** For a discount line: the id of the discount (its one stored line). */
  readonly discountId?: string;
}

export const BILL_LINE = new InjectionToken<BillLineContext>('mcrs bill line');

/** An injector for one row's `bill.line.actions` slot: `<mcrs-slot [injector]="...">`. */
export function billLineInjector(line: BillLineContext, parent: Injector): Injector {
  return Injector.create({ providers: [{ provide: BILL_LINE, useValue: line }], parent });
}
