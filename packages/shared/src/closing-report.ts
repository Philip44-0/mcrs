import type { ClosingRevenue, TillClosing } from './till';

/** One line of a printed text. `big`: double height and width (half as many characters fit). */
export interface PrintLine {
  text: string;
  align?: 'left' | 'center';
  bold?: boolean;
  big?: boolean;
}

export interface ClosingReportOptions {
  language: 'en' | 'de';
  /** Characters per line: 32 on 58 mm paper, 48 on 80 mm. */
  width: number;
  /** The time zone for printed times; the server's own when left out. */
  timeZone?: string;
}

const WORDS = {
  en: {
    title: 'Closing report',
    number: 'Closing no.',
    until: 'Until',
    from: 'From',
    to: 'To',
    by: 'Closed by',
    bills: 'Bills paid',
    pieces: 'Pieces',
    revenue: 'Revenue',
    categories: 'Per category',
    takers: 'Taken by',
    tips: 'Tips',
    noted: 'Noted, not paid',
    open: 'Open bills',
    cancelled: 'Cancelled',
    discounts: 'Discounts',
    backup: 'Backup',
    none: 'none',
    unknown: 'Unknown',
  },
  de: {
    title: 'Abschlussbericht',
    number: 'Abschluss Nr.',
    until: 'Bis',
    from: 'Von',
    to: 'Bis',
    by: 'Abgeschlossen von',
    bills: 'Bezahlte Rechnungen',
    pieces: 'Stück',
    revenue: 'Umsatz',
    categories: 'Je Kategorie',
    takers: 'Kassiert von',
    tips: 'Trinkgeld',
    noted: 'Notiert, unbezahlt',
    open: 'Offene Rechnungen',
    cancelled: 'Storniert',
    discounts: 'Rabatte',
    backup: 'Sicherung',
    none: 'keine',
    unknown: 'Unbekannt',
  },
} as const;

/** `figures.cancellations` and `figures.discounts`, when those modules added them. */
function counted(closing: TillClosing, id: string): { count: number; cents: number } | null {
  const value = closing.figures[id] as { count?: unknown; cents?: unknown } | undefined;
  return typeof value?.count === 'number' && typeof value.cents === 'number'
    ? { count: value.count, cents: value.cents }
    : null;
}

/** `figures.reports`, when the reports module added it. */
export function closingRevenue(closing: TillClosing): ClosingRevenue | null {
  const value = closing.figures['reports'] as ClosingRevenue | undefined;
  if (typeof value?.revenueCents !== 'number') return null;
  // What is missing counts as nothing, so an older or partial record still prints.
  return {
    ...value,
    bills: value.bills ?? 0,
    pieces: value.pieces ?? 0,
    categories: value.categories ?? [],
    takers: value.takers ?? [],
    tips: value.tips ?? { totalCents: 0, waiters: [] },
    notedCents: value.notedCents ?? 0,
  };
}

/** The rows of the report: a heading, or a label with its value. */
type Row = { heading: string } | { label: string; value: string; bold?: boolean; section?: string };

function rows(
  closing: TillClosing,
  language: 'en' | 'de',
  time: (iso: string) => string,
  money: (cents: number) => string,
): Row[] {
  const words = WORDS[language];
  const out: Row[] = [];
  const add = (label: string, value: string, bold = false) => out.push({ label, value, bold });
  if (closing.from === null) add(words.until, time(closing.to));
  else {
    add(words.from, time(closing.from));
    add(words.to, time(closing.to));
  }
  add(words.by, closing.closedBy.name);

  const sales = closingRevenue(closing);
  if (sales !== null) {
    add(words.bills, String(sales.bills));
    add(words.pieces, String(sales.pieces));
    add(words.revenue, money(sales.revenueCents), true);
    const list = (heading: string, entries: ClosingRevenue['categories']) => {
      if (entries.length === 0) return;
      out.push({ heading });
      for (const entry of entries)
        out.push({
          label: entry.name ?? words.unknown,
          value: money(entry.cents),
          section: heading,
        });
    };
    list(words.categories, sales.categories);
    list(words.takers, sales.takers);
    if (sales.tips.totalCents > 0) {
      add(words.tips, money(sales.tips.totalCents), true);
      for (const tip of sales.tips.waiters) add(tip.name ?? words.unknown, money(tip.cents));
    }
    add(words.noted, money(sales.notedCents));
  }
  add(words.open, String(closing.openBills));
  const cancelled = counted(closing, 'cancellations');
  if (cancelled !== null) add(`${words.cancelled} (${cancelled.count})`, money(cancelled.cents));
  const discounts = counted(closing, 'discounts');
  if (discounts !== null) add(`${words.discounts} (${discounts.count})`, money(discounts.cents));
  add(words.backup, closing.backup ?? words.none);
  return out;
}

/**
 * The closing report as printed text (spec 13.10): on the printer and as the TXT export. A value
 * stands at the right edge, or on a line of its own when label and value do not fit together.
 */
export function closingReport(closing: TillClosing, options: ClosingReportOptions): PrintLine[] {
  const { language, width } = options;
  const words = WORDS[language];
  const format = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: options.timeZone,
  });
  const money = (cents: number) =>
    language === 'de' ? (cents / 100).toFixed(2).replace('.', ',') : (cents / 100).toFixed(2);
  const rule: PrintLine = { text: '-'.repeat(width) };
  const out: PrintLine[] = [
    { text: words.title, align: 'center', bold: true },
    { text: `${words.number} ${closing.number}`, align: 'center', bold: true },
    rule,
  ];
  for (const row of rows(closing, language, (iso) => format.format(new Date(iso)), money)) {
    if ('heading' in row) {
      out.push(rule, { text: row.heading.slice(0, width), bold: true });
      continue;
    }
    const bold = row.bold ? { bold: true } : {};
    if (row.label.length + 1 + row.value.length <= width)
      out.push({ text: row.label.padEnd(width - row.value.length) + row.value, ...bold });
    else
      out.push(
        { text: row.label.slice(0, width), ...bold },
        { text: row.value.slice(0, width).padStart(width), ...bold },
      );
  }
  out.push(rule);
  return out;
}

function cell(value: string): string {
  // A text that starts like a formula would run in a spreadsheet: a leading ' keeps it text.
  const text = /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The closing report as CSV (RFC 4180, comma, UTF-8 with BOM), like the reports' export. */
export function closingCsv(closing: TillClosing): string {
  const out: string[][] = [
    ['section', 'name', 'value'],
    ['closing', 'number', String(closing.number)],
  ];
  for (const row of rows(
    closing,
    'en',
    (iso) => iso,
    (cents) => (cents / 100).toFixed(2),
  ))
    if (!('heading' in row)) out.push([row.section ?? 'closing', row.label, row.value]);
  return '\uFEFF' + out.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
