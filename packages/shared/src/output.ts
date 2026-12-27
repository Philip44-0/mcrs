import type { TillClosing } from './till';

/**
 * Output (spec 13.5): the `output` module turns sent orders and paid bills into jobs and hands them
 * to targets (printers, displays). Targets are modules that provide the multi capability
 * `output.target@1`.
 */

/**
 * What a job is: a ticket for the kitchen or bar, the receipt of a closed (paid or noted) bill, or
 * the report of a closing of the till.
 */
export type OutputJobType = 'order-ticket' | 'receipt' | 'closing-report';

export const OUTPUT_JOB_TYPES: readonly OutputJobType[] = [
  'order-ticket',
  'receipt',
  'closing-report',
];

/** One line of a job: what was ordered, with the names of its category and sub-category. */
export interface OutputLine {
  /** The stored order line, so a target can follow a cancellation (`orders.order.cancelled`). */
  lineId?: string;
  itemId: string;
  name: string;
  qty: number;
  priceCents: number;
  note: string | null;
  /** `discount`: a discount of the bill (spec 13.11), shown on receipts; it is never on a ticket. */
  kind?: 'discount';
  /** For example ["Drinks", "Soft drinks"]; empty when the item is no longer in the catalog. */
  path: string[];
}

/** What a target gets. A target gets only the lines that its routing rules send to it. */
export interface OutputJob {
  /** Unique per job and target. */
  id: string;
  type: OutputJobType;
  /** When the job was made (ISO 8601, UTC). */
  createdAt: string;
  table: { id: string; label: string };
  billId: string;
  /** The order (round) of an `order-ticket`. */
  orderId?: string;
  lines: OutputLine[];
  /** The total of the whole bill, for a `receipt`. */
  totalCents?: number;
  /** When the bill was paid, for a `receipt`. */
  paidAt?: string;
  /** For the receipt of a noted bill (nobody has paid yet): who will pay. */
  payer?: string;
  /** For a `closing-report`: the closing. Such a job has no table, bill or lines (empty). */
  closing?: TillClosing;
}

/** The contract `output.target@1` (multi): a printer, a display, … */
export interface OutputTarget {
  /** Unique among the targets, for example "bar-printer". Routing rules name it. */
  id: string;
  kind: 'printer' | 'display' | string;
  /** The job types this target can handle. */
  accepts: OutputJobType[];
  /** Delivers a job. A rejection counts as a failure: it is logged and shown to admins. */
  send(job: OutputJob): Promise<void>;
}

/**
 * Several targets from one module whose number can change while MCRS runs, for example one per
 * printer on the settings page (`output.targets@1`, several providers allowed). A module provides
 * a capability only once, so a driver of several devices provides this instead of
 * `output.target@1`. `output` asks for the list with every job, so changes take effect at once.
 */
export interface OutputTargetSource {
  targets(): Promise<readonly OutputTarget[]>;
}

/**
 * A routing rule (global setting of `output`): jobs of `job` go to `target`. With `category`, only
 * lines whose category or sub-category has this name (any case) go there; a receipt always goes whole.
 */
export interface OutputRule {
  target: string;
  job: OutputJobType;
  category?: string;
}

/** A target as `GET /api/output/targets` lists it. */
export interface OutputTargetInfo {
  id: string;
  kind: string;
  accepts: OutputJobType[];
}

/** How the delivery of one job to one target went. */
export interface OutputDelivery {
  jobId: string;
  type: OutputJobType;
  target: string;
  tableLabel: string;
  lineCount: number;
  createdAt: string;
  status: 'sent' | 'failed';
  /** The error message of a failure. */
  error?: string;
}

/** A ticket on the kitchen display (`GET /api/kitchen-display/tickets`). */
export interface KitchenTicket {
  id: string;
  table: { id: string; label: string };
  /** The label of the table it was on before its bill moved to this one (spec 13.3, step 8). */
  movedFrom?: string;
  orderId: string | null;
  /** `qty` is what was ordered; `cancelled` how many of those were cancelled since. */
  lines: Array<{
    name: string;
    qty: number;
    note: string | null;
    lineId?: string;
    cancelled?: number;
  }>;
  /** When the order was sent (ISO 8601, UTC). */
  createdAt: string;
}

/** `GET /api/kitchen-display/config` (spec 13.5a): how the display marks tickets. */
export interface KitchenConfig {
  lateAfterMinutes: number;
  showMinutes: boolean;
  /** A first, yellow step before late; null: none. */
  warnAfterMinutes: number | null;
}
