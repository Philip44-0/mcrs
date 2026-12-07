/**
 * Reports (spec 13.6): what was sold in a time range, from the paid bills of `orders@1`.
 * `GET /api/reports/summary` answers with `{ report }`.
 */

/** One row of a report: a day, item, category, waiter or table. */
export interface ReportRow {
  /** The day (YYYY-MM-DD), or the id of the item, category name, user or table. */
  key: string;
  /** What to show; null when it is no longer known (a deleted table, item or user). */
  name: string | null;
  /** Pieces sold. */
  pieces: number;
  /** Paid bills with at least one line of this row. */
  bills: number;
  revenueCents: number;
}

/** The tips of one waiter (who took the payments). */
export interface TipRow {
  key: string;
  /** The waiter's name; null when unknown. */
  name: string | null;
  tipCents: number;
}

/** The noted bills of one name that are not paid yet (not part of the revenue). */
export interface NotedRow {
  name: string;
  bills: number;
  totalCents: number;
}

export interface Report {
  /** The range (ISO 8601): from inclusive, to exclusive. */
  from: string;
  to: string;
  /** The time zone the days are counted in, for example "Europe/Berlin". */
  timeZone: string;
  bills: number;
  pieces: number;
  revenueCents: number;
  /** Oldest first, only days with sales. */
  days: ReportRow[];
  /** The others: highest revenue first. */
  items: ReportRow[];
  categories: ReportRow[];
  waiters: ReportRow[];
  tables: ReportRow[];
  /** Noted in the range and not paid yet, per name, highest amount first. */
  noted: NotedRow[];
  /** The tips of the paid bills, apart from the revenue: the sum and per waiter, highest first. */
  tips: { totalCents: number; waiters: TipRow[] };
}

/** The groups of a report, in the order they are shown and exported. */
export const REPORT_GROUPS = ['days', 'items', 'categories', 'waiters', 'tables'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

/** The longest range a report may cover, in days. */
export const REPORT_MAX_DAYS = 366;
