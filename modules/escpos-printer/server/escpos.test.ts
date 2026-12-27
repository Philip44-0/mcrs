import { describe, expect, it } from 'vitest';
import type { OutputJob } from '@mcrs/shared';
import { encode, layout, wrap } from './escpos';

const job = (extra: Partial<OutputJob> = {}): OutputJob => ({
  id: 'j1',
  type: 'order-ticket',
  createdAt: '2026-11-30T12:05:00.000Z',
  table: { id: 't1', label: 'B1' },
  billId: 'b1',
  orderId: 'o1',
  lines: [
    { itemId: 'soup', name: 'Soup', qty: 2, priceCents: 550, note: 'no onions', path: ['Food'] },
    { itemId: 'pils', name: 'Pils', qty: 3, priceCents: 420, note: null, path: ['Drinks'] },
  ],
  ...extra,
});

const utc = { timeZone: 'UTC' } as const;

describe('printing on paper', () => {
  it('wraps long texts at spaces and cuts words that do not fit', () => {
    expect(wrap('Wiener Schnitzel mit Kartoffelsalat', 16)).toEqual([
      'Wiener Schnitzel',
      'mit',
      'Kartoffelsalat',
    ]);
    expect(wrap('Donaudampfschifffahrt', 8)).toEqual(['Donaudam', 'pfschiff', 'fahrt']);
  });

  it('lays out an order ticket in large type with the notes', () => {
    const lines = layout(job(), { paperWidth: 80, language: 'en', ...utc });

    expect(lines.map((line) => line.text)).toEqual([
      'Table B1',
      'Order · 12:05',
      '-'.repeat(48),
      '2x Soup',
      '   no onions',
      '3x Pils',
      '-'.repeat(48),
    ]);
    expect(lines[0]).toMatchObject({ big: true, bold: true, align: 'center' });
    expect(lines[3]).toMatchObject({ big: true });
    expect(lines[4]!.big).toBeUndefined();
  });

  it('lays out a receipt with prices and the total, in German on 58 mm paper', () => {
    const lines = layout(
      job({ type: 'receipt', totalCents: 2360, paidAt: '2026-11-30T13:00:00.000Z' }),
      { paperWidth: 58, language: 'de', ...utc },
    );

    expect(lines.map((line) => line.text)).toEqual([
      'Rechnung',
      'Tisch B1',
      '30.11.26, 13:00',
      '-'.repeat(32),
      '2x Soup' + ' '.repeat(20) + '11,00',
      '3x Pils' + ' '.repeat(20) + '12,60',
      '-'.repeat(32),
      'Summe' + ' '.repeat(22) + '23,60',
    ]);
    expect(lines.every((line) => line.text.length <= 32)).toBe(true);
  });

  it('prints the same item from several orders as one receipt line', () => {
    const soup = job().lines[0]!;
    const lines = layout(
      job({ type: 'receipt', lines: [soup, job().lines[1]!, { ...soup, qty: 1 }] }),
      { paperWidth: 58, language: 'en', ...utc },
    );

    expect(lines.slice(4, -2).map((line) => line.text)).toEqual([
      '3x Soup' + ' '.repeat(20) + '16.50',
      '3x Pils' + ' '.repeat(20) + '12.60',
    ]);
  });

  it('keeps long item names inside the paper with the price on the last line', () => {
    const lines = layout(
      job({
        type: 'receipt',
        lines: [
          {
            itemId: 'x',
            name: 'Wiener Schnitzel mit Kartoffelsalat und Preiselbeeren',
            qty: 1,
            priceCents: 1890,
            note: null,
            path: [],
          },
        ],
      }),
      { paperWidth: 58, language: 'en', ...utc },
    );
    const items = lines.slice(4, -2).map((line) => line.text);

    expect(items.every((text) => text.length <= 32)).toBe(true);
    expect(items.at(-1)!.endsWith('18.90')).toBe(true);
    expect(items[0]!.startsWith('1x Wiener')).toBe(true);
    expect(lines.at(-1)!.text).toBe('Total' + ' '.repeat(22) + '18.90');
  });

  it('encodes ESC/POS bytes: reset, code page 1252 with umlauts and euro, styles, cut', () => {
    const bytes = encode([{ text: 'Grüße €', big: true, bold: true, align: 'center' }]);

    expect([...bytes.subarray(0, 5)]).toEqual([0x1b, 0x40, 0x1b, 0x74, 16]);
    expect([...bytes.subarray(5, 14)]).toEqual([0x1b, 0x61, 1, 0x1b, 0x45, 1, 0x1d, 0x21, 0x11]);
    expect([...bytes.subarray(14, 22)]).toEqual([0x47, 0x72, 0xfc, 0xdf, 0x65, 0x20, 0x80, 0x0a]);
    expect([...bytes.subarray(-4)]).toEqual([0x1d, 0x56, 66, 3]);
    expect([...encode([{ text: '→✓' }]).subarray(14, 17)]).toEqual([0x3f, 0x3f, 0x0a]);
  });
});

describe('the receipt of a noted bill (#179)', () => {
  it('says who pays later', () => {
    const job: OutputJob = {
      id: 'j1',
      type: 'receipt',
      createdAt: '2026-11-30T12:00:00.000Z',
      table: { id: 't1', label: 'B1' },
      billId: 'b1',
      lines: [],
      totalCents: 700,
      payer: 'Fire brigade',
    };
    const text = layout(job, { paperWidth: 80, language: 'de' }).map((line) => line.text);
    expect(text).toContain('Zahlt später: Fire brigade');
  });
});

describe('discounts on a receipt (#228)', () => {
  const discounted = job({
    type: 'receipt',
    totalCents: 2360 - 300 - 100,
    paidAt: '2026-11-30T13:00:00.000Z',
    lines: [
      ...job().lines,
      {
        itemId: 'discount',
        name: 'Staff',
        qty: 1,
        priceCents: -300,
        note: null,
        path: [],
        kind: 'discount',
      },
      {
        itemId: 'discount',
        name: 'Staff',
        qty: 1,
        priceCents: -100,
        note: null,
        path: [],
        kind: 'discount',
      },
    ],
  });

  it('prints them as lines with a minus, each on its own, in the language of the printer', () => {
    const lines = layout(discounted, { paperWidth: 58, language: 'en', ...utc }).map((l) => l.text);

    expect(lines).toEqual([
      'Receipt',
      'Table B1',
      '30/11/2026, 13:00',
      '-'.repeat(32),
      '2x Soup' + ' '.repeat(20) + '11.00',
      '3x Pils' + ' '.repeat(20) + '12.60',
      'Discount: Staff' + ' '.repeat(12) + '-3.00',
      'Discount: Staff' + ' '.repeat(12) + '-1.00',
      '-'.repeat(32),
      'Total' + ' '.repeat(22) + '19.60',
    ]);
  });

  it('say Rabatt in German', () => {
    const lines = layout(discounted, { paperWidth: 80, language: 'de', ...utc }).map((l) => l.text);

    expect(lines.some((text) => text.startsWith('Rabatt: Staff') && text.endsWith('-3,00'))).toBe(
      true,
    );
  });
});

describe('a closing report on paper (#230)', () => {
  for (const paperWidth of [58, 80] as const)
    it(`is laid out for ${paperWidth} mm`, () => {
      const lines = layout(
        job({
          type: 'closing-report',
          lines: [],
          closing: {
            id: 'c1',
            number: 12,
            from: null,
            to: '2026-11-30T12:00:00.000Z',
            closedBy: { id: '1', name: 'Anna' },
            openBills: 0,
            backup: null,
            figures: {},
          },
        }),
        { paperWidth, language: 'en', ...utc },
      );

      expect(lines.map((line) => line.text)).toContain('Closing no. 12');
      expect(Math.max(...lines.map((line) => line.text.length))).toBe(paperWidth === 58 ? 32 : 48);
    });
});
