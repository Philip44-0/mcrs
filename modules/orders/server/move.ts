import { ApiError, type BillMoved, type MoveResult, type TablesProvider } from '@mcrs/shared';
import type { BillRecord, LineRecord, OrderRecord } from './index';
import type { Deps } from './pay';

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

/**
 * Moves an open bill to another table (spec 13.3, step 8), in one transaction. The bill has to exist
 * and be open, the target an active table other than its own; the guards `orders.bill.moving` run.
 * A free target simply gets the bill. A target with an open bill gets the lines of this one (after
 * its own, with the same ids), the orders point to it from now on, and this bill is closed as
 * `merged`. Only after the commit is `orders.bill.moved` announced.
 */
export async function moveBill(
  deps: MoveDeps,
  billId: string,
  toTableId: string,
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

      await hooks.runGuards(
        'orders.bill.moving',
        {
          billId,
          fromTableId: bill.tableId,
          toTableId,
          intoBillId: open?.id ?? null,
        },
        tx,
      );

      const ordersOfBill = await orders.list({ where: { billId } }, { tx });
      if (open === undefined) {
        await bills.update(billId, { tableId: toTableId }, { tx });
      } else {
        // After the last place of the target, also one that a cancellation removed.
        const [last] = await lines.list(
          {
            where: { billId: open.id },
            orderBy: [['position', 'desc']],
            limit: 1,
            includeDeleted: true,
          },
          { tx },
        );
        let next = last === undefined ? 0 : last.position + 1;
        const moving = await lines.list(
          { where: { billId }, orderBy: [['position', 'asc']] },
          { tx },
        );
        for (const line of moving)
          await lines.update(line.id, { billId: open.id, position: next++ }, { tx });
        for (const order of ordersOfBill)
          await orders.update(order.id, { billId: open.id }, { tx });
        await bills.update(billId, { status: 'merged', mergedInto: open.id }, { tx });
      }

      const moved: BillMoved = {
        billId,
        intoBillId: open?.id ?? null,
        fromTable: { id: bill.tableId, label: from?.label ?? bill.tableId },
        toTable: { id: toTableId, label: target.label },
        orderIds: ordersOfBill.map((order) => order.id),
      };
      outbox.emit('orders.bill.moved', moved);
      return { bill: { id: open?.id ?? billId, tableId: toTableId }, joined: open !== undefined };
    });
    outbox.flush();
    return result;
  } catch (error) {
    outbox.discard();
    throw error;
  }
}
