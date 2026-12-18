import {
  ApiError,
  type BillMoved,
  type MoveResult,
  type PayPart,
  type StorageProvider,
  type TablesProvider,
  type Tx,
} from '@mcrs/shared';
import { lineView, type BillRecord, type LineRecord, type OrderRecord } from './index';
import { pick, type Deps } from './pay';

/** What moving a bill also needs: the tables, to check the target and name both. */
export interface MoveDeps extends Deps {
  tables: TablesProvider;
}

/** The body of moving a bill: `{ tableId }`, the table it goes to. */
export function parseTarget(body: unknown): string {
  const tableId = (body as { tableId?: unknown } | null | undefined)?.tableId;
  if (typeof tableId !== 'string' || tableId === '')
    throw new ApiError(400, 'orders.invalidMove', '"tableId" has to name the table it goes to.');
  return tableId;
}

/** The next place of a bill: after its last line, also one that a cancellation removed. */
async function nextPosition(storage: StorageProvider, billId: string, tx: Tx): Promise<number> {
  const [last] = await storage.collection<LineRecord>('orders_lines').list(
    {
      where: { billId },
      orderBy: [['position', 'desc']],
      limit: 1,
      includeDeleted: true,
    },
    { tx },
  );
  return last === undefined ? 0 : last.position + 1;
}

/**
 * Moves an open bill to another table (spec 13.3, step 8), in one transaction. The bill has to exist
 * and be open, the target an active table other than its own; the guards `orders.bill.moving` run.
 * A free target simply gets the bill. A target with an open bill gets the lines of this one (after
 * its own, with the same ids), the orders point to it from now on, and this bill is closed as
 * `merged`. With `parts` only those pieces move (#232): they become a new open bill on a free target
 * or are added to its open bill, a line that moves in part is split like when paying a part, and the
 * old bill stays open with the rest; all pieces chosen is the whole move. Only after the commit is
 * `orders.bill.moved` announced.
 */
export async function moveBill(
  deps: MoveDeps,
  billId: string,
  toTableId: string,
  parts?: PayPart[],
): Promise<MoveResult> {
  const { storage, tables, hooks } = deps;
  const outbox = deps.outbox();
  try {
    const result = await storage.transaction(async (tx): Promise<MoveResult> => {
      const bills = storage.collection<BillRecord>('orders_bills');
      const lines = storage.collection<LineRecord>('orders_lines');
      const orders = storage.collection<OrderRecord>('orders_orders');
      const bill = await bills.get(billId, { tx });
      if (bill === null)
        throw new ApiError(404, 'orders.billNotFound', 'There is no such bill.', { billId });
      if (bill.status !== 'open')
        throw new ApiError(409, 'orders.billPaid', 'This bill was paid already.', { billId });
      if (bill.tableId === toTableId)
        throw new ApiError(400, 'orders.sameTable', 'The bill is on this table already.', {
          tableId: toTableId,
        });
      const target = await tables.getTable(toTableId, tx);
      if (target === null)
        throw new ApiError(404, 'orders.tableNotFound', 'There is no such table.', {
          tableId: toTableId,
        });
      if (!target.active)
        throw new ApiError(409, 'orders.tableUnavailable', 'This table is switched off.', {
          tableId: toTableId,
        });
      const from = await tables.getTable(bill.tableId, tx);
      const [open] = await bills.list({ where: { tableId: toTableId, status: 'open' } }, { tx });
      const ofBill = await lines.list(
        { where: { billId }, orderBy: [['position', 'asc']] },
        { tx },
      );
      const part = parts === undefined ? null : pick(ofBill, parts);

      await hooks.runGuards(
        'orders.bill.moving',
        {
          billId,
          fromTableId: bill.tableId,
          toTableId,
          intoBillId: open?.id ?? null,
          lineIds: part === null ? null : part.pieces.map(({ line }) => line.id),
        },
        tx,
      );

      const ordersOfBill = await orders.list({ where: { billId } }, { tx });
      const fromTable = { id: bill.tableId, label: from?.label ?? bill.tableId };
      const toTable = { id: toTableId, label: target.label };

      if (part !== null) {
        const receiver =
          open ?? (await bills.insert({ tableId: toTableId, status: 'open' }, { tx }));
        let next = open === undefined ? 0 : await nextPosition(storage, receiver.id, tx);
        const moved: LineRecord[] = [];
        for (const { line, qty } of [...part.pieces].sort(
          (a, b) => a.line.position - b.line.position,
        )) {
          if (qty === line.qty) {
            moved.push(
              await lines.update(line.id, { billId: receiver.id, position: next++ }, { tx }),
            );
            continue;
          }
          await lines.update(line.id, { qty: line.qty - qty }, { tx });
          moved.push(
            await lines.insert(
              {
                orderId: line.orderId,
                billId: receiver.id,
                itemId: line.itemId,
                parentId: line.parentId ?? null,
                name: line.name,
                priceCents: line.priceCents,
                qty,
                note: line.note ?? null,
                position: next++,
              },
              { tx },
            ),
          );
        }
        // The kitchen hears only of orders that moved completely: nothing of them stays behind.
        const taken = new Map(part.pieces.map(({ line, qty }) => [line.id, qty]));
        const stays = new Set(
          ofBill.filter((line) => line.qty - (taken.get(line.id) ?? 0) > 0).map((l) => l.orderId),
        );
        const movedOrders = new Set(part.pieces.map(({ line }) => line.orderId));
        outbox.emit('orders.bill.moved', {
          billId,
          intoBillId: receiver.id,
          fromTable,
          toTable,
          orderIds: [...movedOrders].filter((id) => !stays.has(id)),
          lines: moved.map(lineView),
        } satisfies BillMoved);
        return {
          bill: { id: receiver.id, tableId: toTableId },
          joined: open !== undefined,
          rest: { id: billId },
        };
      }

      if (open === undefined) {
        await bills.update(billId, { tableId: toTableId }, { tx });
      } else {
        let next = await nextPosition(storage, open.id, tx);
        for (const line of ofBill)
          await lines.update(line.id, { billId: open.id, position: next++ }, { tx });
        for (const order of ordersOfBill)
          await orders.update(order.id, { billId: open.id }, { tx });
        await bills.update(billId, { status: 'merged', mergedInto: open.id }, { tx });
      }

      outbox.emit('orders.bill.moved', {
        billId,
        intoBillId: open?.id ?? null,
        fromTable,
        toTable,
        orderIds: ordersOfBill.map((order) => order.id),
      } satisfies BillMoved);
      return {
        bill: { id: open?.id ?? billId, tableId: toTableId },
        joined: open !== undefined,
        rest: null,
      };
    });
    outbox.flush();
    return result;
  } catch (error) {
    outbox.discard();
    throw error;
  }
}
