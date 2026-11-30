import type {
  OrdersProvider,
  PaidBillLine,
  PaidBillSummary,
  StorageProvider,
  TablesProvider,
} from '@mcrs/shared';
import { lineView, type BillRecord, type LineRecord, type OrderRecord } from './index';

/** How many ids go into one `in` query. */
const CHUNK = 200;

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

/**
 * `orders@1` `listPaidBills` (spec 7.3): the bills paid in a time range with their lines, who sent
 * each line and when, and the table's label. For reports, which never read the orders collections.
 */
export function paidBills(
  storage: StorageProvider,
  tables: TablesProvider,
): Pick<OrdersProvider, 'listPaidBills'> {
  return {
    async listPaidBills({ from, to }) {
      const start = Date.parse(from);
      const end = Date.parse(to);
      if (Number.isNaN(start) || Number.isNaN(end)) throw new RangeError('invalid time range');
      const bills = (
        await storage
          .collection<BillRecord>('orders_bills')
          .list({ where: { status: 'paid' }, orderBy: [['paidAt', 'asc']] })
      ).filter((bill) => {
        const paidAt = Date.parse(bill.paidAt ?? '');
        return paidAt >= start && paidAt < end;
      });
      if (bills.length === 0) return [];

      const ids = bills.map((bill) => bill.id);
      const lines: LineRecord[] = [];
      const orders = new Map<string, OrderRecord>();
      for (const part of chunks(ids)) {
        lines.push(
          ...(await storage
            .collection<LineRecord>('orders_lines')
            .list({ where: { billId: { in: part } }, orderBy: [['position', 'asc']] })),
        );
        for (const order of await storage
          .collection<OrderRecord>('orders_orders')
          .list({ where: { billId: { in: part } } }))
          orders.set(order.id, order);
      }
      const linesOf = new Map<string, PaidBillLine[]>();
      for (const line of lines) {
        const order = orders.get(line.orderId);
        const list = linesOf.get(line.billId) ?? [];
        list.push({
          ...lineView(line),
          sentBy: order?.sentBy ?? '',
          sentAt: order?.createdAt ?? line.createdAt,
        });
        linesOf.set(line.billId, list);
      }

      const labels = new Map<string, string | null>();
      for (const tableId of new Set(bills.map((bill) => bill.tableId))) {
        const table = await tables.getTable(tableId).catch(() => null);
        labels.set(tableId, table?.label ?? null);
      }

      return bills.map((bill): PaidBillSummary => {
        const billLines = linesOf.get(bill.id) ?? [];
        return {
          id: bill.id,
          tableId: bill.tableId,
          tableLabel: labels.get(bill.tableId) ?? null,
          totalCents: billLines.reduce((sum, line) => sum + line.qty * line.priceCents, 0),
          paidAt: bill.paidAt!,
          paidBy: bill.paidBy ?? '',
          lines: billLines,
        };
      });
    },
  };
}
