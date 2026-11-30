import { describe, expect, it } from 'vitest';
import { mergeLines, type BillLine } from './orders';

const line = (id: string, orderId: string, extra: Partial<BillLine> = {}): BillLine => ({
  id,
  orderId,
  itemId: 'cola',
  name: 'Cola',
  priceCents: 350,
  qty: 1,
  note: null,
  ...extra,
});

describe('merging sent lines', () => {
  it('adds up the same item from several orders, where it was first sent', () => {
    const merged = mergeLines([
      line('l1', 'o1'),
      line('l2', 'o1', { itemId: 'beer', name: 'Beer', priceCents: 400, qty: 2 }),
      line('l3', 'o2', { qty: 2 }),
    ]);

    expect(merged.map((l) => [l.name, l.qty])).toEqual([
      ['Cola', 3],
      ['Beer', 2],
    ]);
    expect(merged[0]).toMatchObject({ id: 'l1', orderId: 'o1', priceCents: 350 });
  });

  it('keeps lines apart that differ in note or price', () => {
    const merged = mergeLines([
      line('l1', 'o1'),
      line('l2', 'o2', { note: 'no ice' }),
      line('l3', 'o3', { priceCents: 380 }),
      line('l4', 'o4', { note: 'no ice' }),
    ]);

    expect(merged.map((l) => [l.qty, l.note, l.priceCents])).toEqual([
      [1, null, 350],
      [2, 'no ice', 350],
      [1, null, 380],
    ]);
  });

  it('leaves the lines it was given unchanged', () => {
    const lines = [line('l1', 'o1'), line('l2', 'o2')];
    mergeLines(lines);
    expect(lines.map((l) => l.qty)).toEqual([1, 1]);
  });
});
