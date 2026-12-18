import { describe, expect, it } from 'vitest';
import {
  discountShare,
  discountShares,
  isRowDiscount,
  partTotalCents,
  DISCOUNT_ITEM_ID,
} from './discounts';
import { mergeLines, type BillLine } from './orders';

const item = (id: string, qty: number, priceCents: number): BillLine => ({
  id,
  orderId: 'o1',
  itemId: id,
  name: id,
  priceCents,
  qty,
  note: null,
});
const discount = (id: string, cents: number, forLineIds?: string[]): BillLine => ({
  id,
  orderId: 'o2',
  itemId: DISCOUNT_ITEM_ID,
  name: 'Staff',
  priceCents: -cents,
  qty: 1,
  note: null,
  kind: 'discount',
  reason: 'Staff',
  ...(forLineIds ? { forLineIds } : {}),
});

describe('the share of a discount (#228)', () => {
  it('is all of it for all pieces, none for none, otherwise rounded half up', () => {
    expect(discountShare(100, 3, 3)).toBe(100);
    expect(discountShare(100, 4, 3)).toBe(100); // never more than there is
    expect(discountShare(100, 0, 3)).toBe(0);
    expect(discountShare(100, 1, 3)).toBe(33);
    expect(discountShare(100, 2, 3)).toBe(67);
    expect(discountShare(101, 1, 2)).toBe(51);
  });

  it('adds up: the shares of the parts are the whole', () => {
    for (const [amount, total] of [
      [100, 3],
      [999, 7],
      [1, 2],
    ] as const) {
      const left = discountShare(amount, 1, total);
      const rest = discountShare(amount, total - 1, total);
      expect(left + rest).toBeGreaterThanOrEqual(amount - 1);
      expect(left + rest).toBeLessThanOrEqual(amount + 1);
    }
  });
});

describe('discounts on rows and on the whole bill (#228)', () => {
  const lines = [
    item('a', 2, 900),
    item('b', 1, 350),
    discount('d1', 300, ['a']), // on the two schnitzel
    discount('d2', 100), // on the whole bill
  ];

  it('tell row discounts from bill discounts', () => {
    expect(lines.map((l) => isRowDiscount(l))).toEqual([false, false, true, false]);
  });

  it('go along with the pieces that are chosen', () => {
    expect(discountShares(lines, new Map([['a', 1]]))).toEqual([{ line: lines[2], cents: 150 }]);
    expect(discountShares(lines, new Map([['b', 1]]))).toEqual([]);
    expect(discountShares(lines, new Map([['a', 2]]))).toEqual([{ line: lines[2], cents: 300 }]);
  });

  it('count the chosen part with the share and the bill discounts that are chosen', () => {
    expect(partTotalCents(lines, new Map([['a', 1]]))).toBe(900 - 150);
    expect(
      partTotalCents(
        lines,
        new Map([
          ['a', 1],
          ['b', 1],
          ['d2', 1],
        ]),
      ),
    ).toBe(900 - 150 + 350 - 100);
    expect(
      partTotalCents(
        lines,
        new Map([
          ['a', 2],
          ['b', 1],
          ['d2', 1],
        ]),
      ),
    ).toBe(2150 - 300 - 100 + 0 - 0 + 0 - 0 + 0);
  });

  it('are never merged with one another when a bill is shown', () => {
    const merged = mergeLines([discount('x', 100), discount('y', 100), item('a', 1, 900)]);
    expect(merged.map((l) => l.id)).toEqual(['x', 'y', 'a']);
  });
});
