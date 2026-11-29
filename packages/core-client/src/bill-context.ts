import { InjectionToken, type Signal } from '@angular/core';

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
  /** How many new (not sent) pieces the draft has. */
  readonly newCount: Signal<number>;
  /** Whether an order of this table is on its way and not confirmed yet. */
  readonly pending: Signal<boolean>;
  /** Loads the bill from the server again, for example after a change. */
  reload(): Promise<void>;
}

export const BILL_CONTEXT = new InjectionToken<BillContext>('mcrs bill context');
