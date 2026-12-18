import {
  ApiError,
  discountShares,
  isRowDiscount,
  partTotalCents,
  type PayPart,
  type StorageProvider,
  type Tx,
} from '@mcrs/shared';
import { lineView, type LineRecord } from './index';

/** The pieces a part takes from a bill, what they cost with the discounts that go along, and those discounts. */
export interface Picked {
  pieces: Array<{ line: LineRecord; qty: number }>;
  totalCents: number;
  /** The discounts on rows whose pieces are (partly) chosen, with their share in cents. */
  shares: Array<{ line: LineRecord; cents: number }>;
}

/**
 * Picks what a part names from the lines of a bill; null when it names everything that can be named
 * (every item line and every discount on the whole bill, in full): that is the whole bill. A discount
 * on a row cannot be named: it goes along with its pieces (spec 13.11).
 */
export function pick(lines: LineRecord[], parts: PayPart[]): Picked | null {
  const views = lines.map(lineView);
  const nameable = lines.filter((line) => !isRowDiscount(lineView(line)));
  const byId = new Map(nameable.map((line) => [line.id, line]));
  const pieces = parts.map((part) => {
    const line = byId.get(part.lineId);
    if (line === undefined)
      throw new ApiError(404, 'orders.lineNotFound', 'A line is not on the bill any more.');
    if (part.qty > line.qty)
      throw new ApiError(409, 'orders.partTooMany', 'There are not that many pieces.', {
        lineId: line.id,
        available: line.qty,
      });
    return { line, qty: part.qty };
  });
  const all =
    pieces.length === nameable.length && pieces.every(({ line, qty }) => qty === line.qty);
  if (all) return null;
  const chosen = new Map(pieces.map(({ line, qty }) => [line.id, qty]));
  const record = new Map(lines.map((line) => [line.id, line]));
  return {
    pieces,
    totalCents: partTotalCents(views, chosen),
    shares: discountShares(views, chosen).map(({ line, cents }) => ({
      line: record.get(line.id)!,
      cents,
    })),
  };
}

/**
 * Takes the picked pieces, and the shares of the discounts on rows, off a bill and puts them on
 * `receiverId` (spec 13.3 steps 6 to 8, 13.11): a line that is chosen whole moves with its id, of a
 * line chosen in part the pieces are copied to a new line, and a discount on a row moves whole or is
 * split into two lines, each pointing at the lines it belongs to. `place` gives the place of a line
 * on the receiving bill (default: it keeps its own). Returns the lines now on the receiving bill.
 */
export async function carryOut(
  storage: StorageProvider,
  tx: Tx,
  picked: Picked,
  receiverId: string,
  place?: (line: LineRecord) => number,
): Promise<LineRecord[]> {
  const lines = storage.collection<LineRecord>('orders_lines');
  const moved: LineRecord[] = [];
  /** An original line and the line that holds its moved pieces on the receiving bill. */
  const held = new Map<string, string>();
  /** Lines that have no pieces left on the old bill. */
  const gone = new Set<string>();
  for (const { line, qty } of [...picked.pieces].sort(
    (a, b) => a.line.position - b.line.position,
  )) {
    const position = place?.(line) ?? line.position;
    if (qty === line.qty) {
      moved.push(await lines.update(line.id, { billId: receiverId, position }, { tx }));
      held.set(line.id, line.id);
      gone.add(line.id);
      continue;
    }
    await lines.update(line.id, { qty: line.qty - qty }, { tx });
    const copy = await lines.insert(
      {
        orderId: line.orderId,
        billId: receiverId,
        itemId: line.itemId,
        parentId: line.parentId ?? null,
        name: line.name,
        priceCents: line.priceCents,
        qty,
        note: line.note ?? null,
        position,
        ...(line.kind ? { kind: line.kind, reason: line.reason ?? null } : {}),
        ...(line.forLineIds ? { forLineIds: line.forLineIds } : {}),
      },
      { tx },
    );
    moved.push(copy);
    held.set(line.id, copy.id);
  }
  for (const { line, cents } of picked.shares) {
    const whole = -line.priceCents * line.qty;
    const forMoved = (line.forLineIds ?? []).flatMap((id) => (held.has(id) ? [held.get(id)!] : []));
    const position = place?.(line) ?? line.position;
    if (cents >= whole) {
      moved.push(
        await lines.update(line.id, { billId: receiverId, position, forLineIds: forMoved }, { tx }),
      );
      continue;
    }
    await lines.update(
      line.id,
      {
        priceCents: -(whole - cents),
        qty: 1,
        forLineIds: (line.forLineIds ?? []).filter((id) => !gone.has(id)),
      },
      { tx },
    );
    moved.push(
      await lines.insert(
        {
          orderId: line.orderId,
          billId: receiverId,
          itemId: line.itemId,
          parentId: null,
          name: line.name,
          priceCents: -cents,
          qty: 1,
          note: null,
          position,
          kind: 'discount',
          reason: line.reason ?? line.name,
          forLineIds: forMoved,
        },
        { tx },
      ),
    );
  }
  return moved;
}
