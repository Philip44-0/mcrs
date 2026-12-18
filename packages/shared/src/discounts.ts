import type { BillLine } from './orders';

/** The item id that every discount line has (they are no items of the catalog). */
export const DISCOUNT_ITEM_ID = 'discount';
/** The longest reason of a discount, in characters. */
export const MAX_DISCOUNT_REASON = 200;

/** What the discount helpers look at of a line. */
type DiscountLine = Pick<BillLine, 'id' | 'priceCents' | 'qty' | 'kind' | 'forLineIds'>;

export const isDiscountLine = (line: Pick<BillLine, 'kind'>): boolean => line.kind === 'discount';

/** A discount that belongs to the pieces of some lines: it moves and is paid with them. */
export const isRowDiscount = (line: Pick<BillLine, 'kind' | 'forLineIds'>): boolean =>
  line.kind === 'discount' && (line.forLineIds?.length ?? 0) > 0;

/**
 * The part of a discount (a positive amount in cents) that belongs to `chosen` of `total` pieces:
 * all of it for all pieces, otherwise rounded half up. The server and the screens use this one
 * function, so the amount that is shown is the amount that is booked.
 */
export function discountShare(amountCents: number, chosen: number, total: number): number {
  if (total <= 0 || chosen <= 0) return 0;
  if (chosen >= total) return amountCents;
  return Math.floor((amountCents * chosen) / total + 0.5);
}

/** How much of a discount on a row goes with the chosen pieces. */
export interface DiscountShare<T extends DiscountLine = DiscountLine> {
  line: T;
  /** The positive amount that goes along, in cents (at most the whole discount). */
  cents: number;
}

/**
 * The discounts on rows whose pieces are (partly) chosen, with their share. `chosen` says how many
 * pieces of each line are chosen (item lines, and discounts on the whole bill by their own id).
 */
export function discountShares<T extends DiscountLine>(
  lines: readonly T[],
  chosen: ReadonlyMap<string, number>,
): Array<DiscountShare<T>> {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const shares: Array<DiscountShare<T>> = [];
  for (const line of lines) {
    if (!isRowDiscount(line)) continue;
    const belongs = (line.forLineIds ?? [])
      .map((id) => byId.get(id))
      .filter((l) => l !== undefined);
    const total = belongs.reduce((sum, l) => sum + l.qty, 0);
    const picked = belongs.reduce((sum, l) => sum + (chosen.get(l.id) ?? 0), 0);
    const cents = discountShare(-line.priceCents * line.qty, picked, total);
    if (cents > 0) shares.push({ line, cents });
  }
  return shares;
}

/**
 * What the chosen pieces cost, with the discounts that go along: the items and the discounts on the
 * whole bill that are chosen, minus the share of the discounts on rows.
 */
export function partTotalCents(
  lines: readonly DiscountLine[],
  chosen: ReadonlyMap<string, number>,
): number {
  let total = 0;
  for (const line of lines)
    if (!isRowDiscount(line)) total += (chosen.get(line.id) ?? 0) * line.priceCents;
  for (const { cents } of discountShares(lines, chosen)) total -= cents;
  return total;
}

/** What the settings of the module `discounts` mean for the user who asks (`GET /api/discounts/config`). */
export interface DiscountConfig {
  /** Whether this user may give and remove discounts at all. */
  mayGive: boolean;
  /** The most percent this user may give; null: no limit (admins always have none). */
  maxPercent: number | null;
  /** True: only the quick reasons are accepted, no free text. */
  onlyQuickReasons: boolean;
  quickReasons: string[];
}

/** The quick reasons a fresh installation has. */
export const DEFAULT_QUICK_REASONS = ['Staff', 'Helper', 'Complaint', 'Invitation'];

/** An entry of the discounts audit log (`GET /api/discounts/log`, spec 13.11). Never changed. */
export interface DiscountLogEntry {
  id: string;
  /** `given`, `removed`, or `adjusted` (it became smaller because pieces were cancelled). */
  action: 'given' | 'removed' | 'adjusted';
  /** The id of the discount line. */
  discountId: string;
  billId: string;
  tableId: string;
  /** The lines it belongs to; null for the whole bill. */
  lineIds: string[] | null;
  kind: 'percent' | 'amount';
  percent: number | null;
  /** The discount in cents (positive); for `adjusted` how much it lost. */
  amountCents: number;
  baseCents: number;
  reason: string;
  userId: string;
  userName: string;
  at: string;
}
