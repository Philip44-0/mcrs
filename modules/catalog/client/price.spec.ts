import { formatPrice, parsePrice } from './price';

describe('prices', () => {
  it('are typed with up to two decimals, with a point or a comma, and become cents', () => {
    expect(parsePrice('3.50')).toBe(350);
    expect(parsePrice('3,5')).toBe(350);
    expect(parsePrice('3')).toBe(300);
    expect(parsePrice(' 12.05 ')).toBe(1205);
    expect(parsePrice('0')).toBe(0);
  });

  it('refuse anything else', () => {
    for (const text of ['', 'abc', '3.505', '-1', '1e3', '3.', '.5', '1234567'])
      expect(parsePrice(text)).toBeNull();
  });

  it('are shown with two decimals', () => {
    expect(formatPrice(350)).toBe('3.50');
    expect(formatPrice(5)).toBe('0.05');
  });
});
