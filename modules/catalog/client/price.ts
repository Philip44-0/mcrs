/**
 * Prices are whole cents (spec 14). People type them with up to two decimals, with a point or a comma:
 * "3.5", "3,50" and "3" become 350, 350 and 300. Anything else gives null.
 */
export function parsePrice(text: string): number | null {
  const match = /^\s*(\d{1,6})(?:[.,](\d{1,2}))?\s*$/.exec(text);
  if (match === null) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** 350 becomes "3.50". Without a currency sign; the currency comes from the installation's config. */
export function formatPrice(cents: number): string {
  return (cents / 100).toFixed(2);
}
