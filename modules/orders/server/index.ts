import type { ServerModule } from '@mcrs/core-server';
import type {
  BaseRecord,
  BillStatus,
  CollectionDef,
  StorageProvider,
  TablesProvider,
  WaiterTable,
} from '@mcrs/shared';

/**
 * The bills (spec 13.3): one open bill per table. Bills are opened when the first order of a table
 * is sent and closed by paying.
 */
export const BILLS: CollectionDef = {
  name: 'orders_bills',
  schemaVersion: 1,
  fields: { tableId: 'string', status: 'string' },
  indexes: [['status'], ['tableId']],
};

export interface BillRecord extends BaseRecord {
  tableId: string;
  status: BillStatus;
}

const staff = { roles: ['waiter', 'admin'] };

/**
 * The orders module: bills, orders and paying (spec 13.3). For now: the waiter's table selection,
 * `GET /api/orders/tables`, with the open bill of every table.
 */
const orders: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const tables = context.capabilities.get<TablesProvider>('tables@1');
    await storage.defineCollection(BILLS);
    const bills = () => storage.collection<BillRecord>(BILLS.name);

    context.routes.add({
      method: 'GET',
      path: '/tables',
      access: staff,
      handler: async (_request, response) => {
        const [all, open] = await Promise.all([
          tables.listTables(),
          bills().list({ where: { status: 'open' } }),
        ]);
        const billOf = new Map(open.map((bill) => [bill.tableId, bill.id]));
        const list: WaiterTable[] = all
          .filter((table) => table.active)
          .map((table) => ({
            id: table.id,
            label: table.label,
            openBillId: billOf.get(table.id) ?? null,
          }));
        response.json({ tables: list });
      },
    });
  },
};

export default orders;
