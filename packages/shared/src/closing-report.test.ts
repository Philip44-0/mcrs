import { describe, expect, it } from 'vitest';
import { closingCsv, closingReport } from './closing-report';
import type { TillClosing } from './till';

const closing: TillClosing = {
  id: 'c1',
  number: 12,
  from: '2026-11-29T17:00:00.000Z',
  to: '2026-11-30T22:40:00.000Z',
  closedBy: { id: '1', name: 'Anna' },
  openBills: 1,
  backup: 'mcrs-2026-11-30-2340.db',
  figures: {
    reports: {
      bills: 3,
      pieces: 7,
      revenueCents: 4550,
      categories: [
        { name: '=Drinks, cold', cents: 2000 },
        { name: null, cents: 2550 },
      ],
      takers: [{ name: 'Bert', cents: 4550 }],
      tips: { totalCents: 150, waiters: [{ name: 'Bert', cents: 150 }] },
      notedCents: 700,
    },
    cancellations: { count: 2, cents: 700 },
    discounts: { count: 1, cents: 300 },
  },
};

describe('the closing report', () => {
  for (const width of [32, 48])
    it(`fits ${width} characters and shows the figures at the right edge`, () => {
      const lines = closingReport(closing, { language: 'en', width, timeZone: 'UTC' });
      const text = lines.map((line) => line.text);

      expect(Math.max(...text.map((t) => t.length))).toBe(width);
      expect(text).toContain('Closing no. 12');
      expect(text).toContain('Revenue'.padEnd(width - 5) + '45.50');
      expect(text).toContain('Cancelled (2)'.padEnd(width - 4) + '7.00');
      expect(text.join('\n')).toContain('Unknown');
    });

  it('speaks German with decimal commas', () => {
    const text = closingReport(closing, { language: 'de', width: 48, timeZone: 'UTC' })
      .map((line) => line.text)
      .join('\n');

    expect(text).toContain('Abschluss Nr. 12');
    expect(text).toContain('45,50');
  });

  it('leaves out what no module added', () => {
    const bare = { ...closing, figures: {}, from: null, backup: null };
    const text = closingReport(bare, { language: 'en', width: 48, timeZone: 'UTC' })
      .map((line) => line.text)
      .join('\n');

    expect(text).not.toContain('Revenue');
    expect(text).toContain('Until');
    expect(text).toContain('none');
  });

  it('is CSV with a BOM, quoted commas and no formulas', () => {
    const csv = closingCsv(closing);

    expect(csv.startsWith('\uFEFFsection,name,value\r\nclosing,number,12\r\n')).toBe(true);
    expect(csv).toContain(`Per category,"'=Drinks, cold",20.00`);
    expect(csv).toContain('closing,Revenue,45.50');
  });
});
