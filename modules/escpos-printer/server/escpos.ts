import { closingReport, mergeLines, type OutputJob, type PrintLine } from '@mcrs/shared';

/** The paper widths the module knows (mm), with the characters per line in the normal font. */
export const COLUMNS = { 58: 32, 80: 48 } as const;
export type PaperWidth = keyof typeof COLUMNS;
export type PrintLanguage = 'en' | 'de';

export type { PrintLine };

export interface LayoutOptions {
  paperWidth: PaperWidth;
  language: PrintLanguage;
  /** The time zone for printed times; the server's own when left out. */
  timeZone?: string;
}

const WORDS = {
  en: {
    table: 'Table',
    order: 'Order',
    receipt: 'Receipt',
    total: 'Total',
    discount: 'Discount',
    payer: 'Pays later',
    test: 'Test print',
  },
  de: {
    table: 'Tisch',
    order: 'Bestellung',
    receipt: 'Rechnung',
    total: 'Summe',
    discount: 'Rabatt',
    payer: 'Zahlt später',
    test: 'Testdruck',
  },
} as const;

const LOCALES = { en: 'en-GB', de: 'de-DE' } as const;

/** Breaks a text into lines of at most `width` characters, at spaces where possible. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter((w) => w !== '')) {
    let rest = word;
    while (rest.length > width) {
      if (line !== '') {
        lines.push(line);
        line = '';
      }
      lines.push(rest.slice(0, width));
      rest = rest.slice(width);
    }
    if (line === '') line = rest;
    else if (line.length + 1 + rest.length <= width) line += ` ${rest}`;
    else {
      lines.push(line);
      line = rest;
    }
  }
  if (line !== '') lines.push(line);
  return lines.length === 0 ? [''] : lines;
}

/** `prefix` in front of the first line, the others indented by as much. */
function hanging(prefix: string, text: string, width: number): string[] {
  const indent = ' '.repeat(prefix.length);
  return wrap(text, Math.max(1, width - prefix.length)).map(
    (line, i) => (i === 0 ? prefix : indent) + line,
  );
}

function money(cents: number, language: PrintLanguage): string {
  const text = (cents / 100).toFixed(2);
  return language === 'de' ? text.replace('.', ',') : text;
}

/**
 * What a job looks like on paper (spec 13.5): an order ticket in large type for the kitchen or bar
 * (table, time, items with quantities and notes), or a receipt with the prices and the total.
 */
export function layout(job: OutputJob, options: LayoutOptions): PrintLine[] {
  const width = COLUMNS[options.paperWidth];
  const words = WORDS[options.language];
  if (job.type === 'closing-report')
    return job.closing === undefined
      ? []
      : closingReport(job.closing, {
          language: options.language,
          width,
          timeZone: options.timeZone,
        });
  const time = new Intl.DateTimeFormat(LOCALES[options.language], {
    dateStyle: job.type === 'receipt' ? 'short' : undefined,
    timeStyle: 'short',
    timeZone: options.timeZone,
  }).format(new Date(job.paidAt ?? job.createdAt));
  const rule: PrintLine = { text: '-'.repeat(width) };
  const out: PrintLine[] = [];

  if (job.type === 'order-ticket') {
    out.push({ text: `${words.table} ${job.table.label}`, align: 'center', big: true, bold: true });
    out.push({ text: `${words.order} · ${time}`, align: 'center' });
    out.push(rule);
    for (const line of job.lines) {
      for (const text of hanging(`${line.qty}x `, line.name, width / 2))
        out.push({ text, big: true });
      if (line.note) for (const text of hanging('   ', line.note, width)) out.push({ text });
    }
    out.push(rule);
    return out;
  }

  out.push({ text: words.receipt, align: 'center', big: true, bold: true });
  out.push({ text: `${words.table} ${job.table.label}`, align: 'center' });
  out.push({ text: time, align: 'center' });
  if (job.payer)
    for (const text of wrap(`${words.payer}: ${job.payer}`, width))
      out.push({ text, align: 'center', bold: true });
  out.push(rule);
  for (const line of mergeLines(job.lines)) {
    const amount = money(line.qty * line.priceCents, options.language);
    const texts =
      line.kind === 'discount'
        ? hanging(`${words.discount}: `, line.name, width - amount.length - 1)
        : hanging(`${line.qty}x `, line.name, width - amount.length - 1);
    texts.forEach((text, i) =>
      out.push({
        text: i === texts.length - 1 ? text.padEnd(width - amount.length) + amount : text,
      }),
    );
  }
  out.push(rule);
  const total = money(
    job.totalCents ?? job.lines.reduce((sum, l) => sum + l.qty * l.priceCents, 0),
    options.language,
  );
  out.push({ text: words.total.padEnd(width - total.length) + total, bold: true });
  return out;
}

/** A short page to check the printer: the paper width as a ruler. */
export function testPage(options: LayoutOptions): PrintLine[] {
  const width = COLUMNS[options.paperWidth];
  return [
    { text: WORDS[options.language].test, align: 'center', big: true, bold: true },
    { text: `${options.paperWidth} mm`, align: 'center' },
    { text: '1234567890'.repeat(Math.ceil(width / 10)).slice(0, width) },
    { text: 'ÄÖÜ äöü ß € é' },
  ];
}

const ESC = 0x1b;
const GS = 0x1d;

/** Code page WPC1252 (ESC t 16): Latin-1 plus €, which covers German and most western texts. */
function cp1252(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text.normalize('NFC')) {
    const code = char.codePointAt(0)!;
    if (code === 0x20ac) bytes.push(0x80);
    else if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff)) bytes.push(code);
    else bytes.push(0x3f); // '?'
  }
  return bytes;
}

/** The bytes for an ESC/POS printer: reset, code page, the lines, some feed and a cut. */
export function encode(lines: readonly PrintLine[]): Buffer {
  const bytes: number[] = [ESC, 0x40, ESC, 0x74, 16];
  for (const line of lines) {
    bytes.push(ESC, 0x61, line.align === 'center' ? 1 : 0);
    bytes.push(ESC, 0x45, line.bold ? 1 : 0);
    bytes.push(GS, 0x21, line.big ? 0x11 : 0x00);
    bytes.push(...cp1252(line.text), 0x0a);
  }
  bytes.push(ESC, 0x61, 0, ESC, 0x45, 0, GS, 0x21, 0);
  bytes.push(GS, 0x56, 66, 3); // feed 3 lines, partial cut
  return Buffer.from(bytes);
}
