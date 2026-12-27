import type { Orderable } from './catalog';
import type {
  BillMoved,
  DiscountAdded,
  DiscountAdjusted,
  DiscountRemoved,
  NotedBill,
  OrderCancelled,
  PaidBill,
  SendOrderLine,
  SentOrder,
} from './orders';
import type { TillClosing, TillClosingCheck } from './till';

/**
 * Typed payloads for events, guards and filters.
 *
 * Names that are listed here get their payload type checked. Any other name (for example the events
 * of a module written by someone else) is allowed too, with an unknown payload. The shapes below are
 * drafts; the module that owns a name defines its final shape.
 */

/** Event name -> payload. */
export interface EventPayloads {
  'stock.changed': { itemId: string; quantity: number | null };
  'catalog.item.created': { itemId: string };
  'catalog.item.updated': { itemId: string };
  'catalog.item.removed': { itemId: string };
  'tables.table.changed': { tableId: string };
  /** After the commit of a sent order, with the stored lines (snapshots of name and price). */
  'orders.order.sent': SentOrder;
  /** After the commit of deleting a user (spec 13.4), for example to delete what belongs to them. */
  'auth.user.deleted': { userId: string };
  /** After the commit of paying a bill. */
  'orders.bill.paid': PaidBill;
  /** After the commit of noting a bill (somebody pays it later). */
  'orders.bill.noted': NotedBill;
  /** After the commit of a discount (spec 13.11). */
  'orders.bill.discounted': DiscountAdded;
  /** After the commit of removing a discount. */
  'orders.discount.removed': DiscountRemoved;
  /** After the commit of a cancellation that made a discount smaller. */
  'orders.discount.adjusted': DiscountAdjusted;
  /** After the commit of moving or joining an open bill (spec 13.3, step 8). */
  'orders.bill.moved': BillMoved;
  /** After the commit of a cancellation (spec 13.7), for example to restock. */
  'orders.order.cancelled': OrderCancelled;
  /** After the till was closed (spec 13.10), for example to clear the kitchen display. */
  'till.closed': TillClosing;
  /** The closing report of this closing is to be printed (spec 13.10). */
  'till.report.requested': TillClosing;
  /** An automatic backup was made, or failed (spec 13.10). */
  'till.backup.done': { file: string };
  'till.backup.failed': { error: string };
}

/** Guard name -> payload that is passed to the guards. */
export interface GuardPayloads {
  'orders.order.sending': {
    orderId: string;
    tableId: string;
    /** As sent; `parentId` is what the server's catalog says about a choice. */
    lines: Array<SendOrderLine & { parentId?: string }>;
  };
  /** Before a bill is closed (paid or noted); a guard may refuse (for example while something is still open). */
  'orders.bill.paying': { billId: string; tableId: string; totalCents: number };
  /** Before a discount is given on an open bill; a guard may refuse (approval rules). */
  'orders.bill.discounting': {
    billId: string;
    tableId: string;
    amountCents: number;
    reason: string;
    userId: string;
  };
  /** Before an open bill moves to another table or is joined into the bill there; a guard may refuse. */
  'orders.bill.moving': {
    billId: string;
    fromTableId: string;
    toTableId: string;
    /** The open bill of the target table that this one is joined into; null for a free table. */
    intoBillId: string | null;
    /** The lines that move, when only a part of the bill does (spec 13.3, step 8); null for the whole bill. */
    lineIds: string[] | null;
  };
  /** Before sent lines are cancelled; a guard may refuse (approval rules). */
  'orders.order.cancelling': {
    billId: string;
    tableId: string;
    lineIds: string[];
    qty: number;
    reason: string;
    userId: string;
  };
  /**
   * Before an admin's global settings of a module are saved (spec 12.2), after the configSchema
   * accepted them, with the values as they will be stored; a guard may refuse, for example what the
   * schema cannot say (the module's own notes must be unique).
   */
  'settings.values.saving': { moduleId: string; values: Record<string, unknown> };
  /** Before the till is closed (spec 13.10); orders refuses while bills are open, unless forced. */
  'till.closing': TillClosingCheck;
}

/** Filter name -> the value that is passed through the filters. */
export interface FilterValues {
  /** The orderables of a sub-category; filters may mark items unavailable (stock: sold out). */
  'catalog.items.list': Orderable[];
}

export type PayloadOf<N extends string> = N extends keyof EventPayloads
  ? EventPayloads[N]
  : unknown;
export type EmitArgs<N extends string> = N extends keyof EventPayloads
  ? [payload: EventPayloads[N]]
  : [payload?: unknown];
export type GuardPayloadOf<N extends string> = N extends keyof GuardPayloads
  ? GuardPayloads[N]
  : unknown;
export type FilterValueOf<N extends string> = N extends keyof FilterValues
  ? FilterValues[N]
  : unknown;
