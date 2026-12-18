import type {
  NotedBillSummary,
  NotedRow,
  PaidBillSummary,
  Report,
  ReportGroup,
  ReportRow,
} from '@mcrs/shared';
import { REPORT_GROUPS } from '@mcrs/shared';

export interface ReportOptions {
  from: string;
  to: string;
  timeZone: string;
  /** The category (top level) of an item, or null when the item is gone. */
  categoryOf(itemId: string): string | null;
  /** The name of a user, or null when unknown. */
  userName(userId: string): string | null;
}

class Rows {
  private readonly rows = new Map<string, ReportRow & { billIds: Set<string> }>();

  add(key: string, name: string | null, billId: string, pieces: number, cents: number): void {
    let row = this.rows.get(key);
    if (!row) {
      row = { key, name, pieces: 0, bills: 0, revenueCents: 0, billIds: new Set() };
      this.rows.set(key, row);
    }
    if (name !== null) row.name = name; // the newest name wins
    row.pieces += pieces;
    row.revenueCents += cents;
    row.billIds.add(billId);
  }

  list(order: 'key' | 'revenue'): ReportRow[] {
    const rows = [...this.rows.values()].map(({ billIds, ...row }) => ({
      ...row,
      bills: billIds.size,
    }));
    return order === 'key'
      ? rows.sort((a, b) => a.key.localeCompare(b.key))
      : rows.sort(
          (a, b) =>
            b.revenueCents - a.revenueCents ||
            b.pieces - a.pieces ||
            (a.name ?? '').localeCompare(b.name ?? ''),
        );
  }
}

/**
 * A report of paid bills (spec 13.6): revenue and pieces per day (in the given time zone, by when
 * the bill was paid), item, category, waiter (who sent the line) and table. A bill that was noted
 * and paid later counts for no waiter. Tips are no revenue and are summed apart, for the waiter who
 * took the payment. `noted` are the bills still waiting to be paid.
 */
export function buildReport(
  bills: readonly PaidBillSummary[],
  options: ReportOptions,
  noted: readonly NotedBillSummary[] = [],
): Report {
  const dayOf = new Intl.DateTimeFormat('en-CA', {
    timeZone: options.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const tips = new Map<string, number>();
  const groups: Record<ReportGroup, Rows> = {
    days: new Rows(),
    items: new Rows(),
    categories: new Rows(),
    waiters: new Rows(),
    tables: new Rows(),
  };
  let pieces = 0;
  let revenueCents = 0;
  const reasons = new Map<string, { count: number; cents: number }>();

  for (const bill of bills) {
    if (bill.tipCents) tips.set(bill.paidBy, (tips.get(bill.paidBy) ?? 0) + bill.tipCents);
    const day = dayOf.format(new Date(bill.paidAt));
    for (const line of bill.lines) {
      const cents = line.qty * line.priceCents;
      if (line.kind === 'discount') {
        // A discount is no piece and no item: it lowers the revenue of the bill's day, waiter and
        // table, and is summed apart per reason (spec 13.11).
        revenueCents += cents;
        groups.days.add(day, day, bill.id, 0, cents);
        if (bill.payer === undefined)
          groups.waiters.add(line.sentBy, options.userName(line.sentBy), bill.id, 0, cents);
        groups.tables.add(bill.tableId, bill.tableLabel, bill.id, 0, cents);
        const reason = line.reason ?? line.name;
        const known = reasons.get(reason) ?? { count: 0, cents: 0 };
        reasons.set(reason, { count: known.count + 1, cents: known.cents - cents });
        continue;
      }
      pieces += line.qty;
      revenueCents += cents;
      groups.days.add(day, day, bill.id, line.qty, cents);
      groups.items.add(line.itemId, line.name, bill.id, line.qty, cents);
      const category = options.categoryOf(line.itemId);
      groups.categories.add(category ?? '', category, bill.id, line.qty, cents);
      if (bill.payer === undefined)
        groups.waiters.add(line.sentBy, options.userName(line.sentBy), bill.id, line.qty, cents);
      groups.tables.add(bill.tableId, bill.tableLabel, bill.id, line.qty, cents);
    }
  }

  const report = {
    from: options.from,
    to: options.to,
    timeZone: options.timeZone,
    bills: bills.length,
    pieces,
    revenueCents,
    noted: notedRows(noted),
    discounts: {
      totalCents: [...reasons.values()].reduce((sum, row) => sum + row.cents, 0),
      reasons: [...reasons]
        .map(([reason, row]) => ({ reason, ...row }))
        .sort((a, b) => b.cents - a.cents || a.reason.localeCompare(b.reason)),
    },
    tips: {
      totalCents: [...tips.values()].reduce((sum, cents) => sum + cents, 0),
      waiters: [...tips]
        .map(([key, tipCents]) => ({ key, name: options.userName(key), tipCents }))
        .sort((a, b) => b.tipCents - a.tipCents || (a.name ?? '').localeCompare(b.name ?? '')),
    },
  } as Report;
  for (const group of REPORT_GROUPS)
    report[group] = groups[group].list(group === 'days' ? 'key' : 'revenue');
  return report;
}

function notedRows(noted: readonly NotedBillSummary[]): NotedRow[] {
  const rows = new Map<string, NotedRow>();
  for (const bill of noted) {
    const row = rows.get(bill.name) ?? { name: bill.name, bills: 0, totalCents: 0 };
    row.bills++;
    row.totalCents += bill.totalCents;
    rows.set(bill.name, row);
  }
  return [...rows.values()].sort(
    (a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name),
  );
}

const money = (cents: number) => (cents / 100).toFixed(2);

function cell(value: string | number): string {
  // A text that starts like a formula would run in a spreadsheet: a leading ' keeps it text.
  const text =
    typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The report as CSV (RFC 4180, comma, UTF-8 with BOM so spreadsheets read umlauts): one row per
 * group entry, with a first row for the total, and at the end the tips (sum and per waiter) and the noted bills per name. Amounts with a decimal point and two places.
 */
export function toCsv(report: Report): string {
  const rows: Array<Array<string | number>> = [
    ['group', 'key', 'name', 'pieces', 'bills', 'revenue'],
    ['total', '', '', report.pieces, report.bills, money(report.revenueCents)],
  ];
  for (const group of REPORT_GROUPS)
    for (const row of report[group])
      rows.push([group, row.key, row.name ?? '', row.pieces, row.bills, money(row.revenueCents)]);
  if (report.tips.totalCents > 0)
    rows.push(['tip-total', '', '', '', '', money(report.tips.totalCents)]);
  for (const row of report.tips.waiters)
    rows.push(['tip', row.key, row.name ?? '', '', '', money(row.tipCents)]);
  if (report.discounts.totalCents > 0)
    rows.push(['discount-total', '', '', '', '', money(report.discounts.totalCents)]);
  for (const row of report.discounts.reasons)
    rows.push(['discount', row.reason, row.reason, '', row.count, money(row.cents)]);
  for (const row of report.noted)
    rows.push(['noted', row.name, row.name, '', row.bills, money(row.totalCents)]);
  return '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
