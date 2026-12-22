import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  Reject,
  type FeaturesProvider,
  type SettingsProvider,
  type Tx,
} from '@mcrs/shared';
import { cancelLines } from './cancel';
import { addDiscount, removeDiscount } from './discount';
import { moveBill, parseTarget } from './move';
import { paidBills } from './paid-bills';
import { listNoted, noteBill, parseName, settleBill } from './note';
import { parseParts, parseTip, payBill } from './pay';
import { checkQuickNotes, readQuickNotes } from './quick-notes';
import { parseOrder, sendOrder } from './send';
import type {
  AuthUser,
  BaseRecord,
  CatalogProvider,
  BillLine,
  BillStatus,
  CollectionDef,
  OrdersProvider,
  StorageProvider,
  TableBill,
  TablesProvider,
  WaiterTable,
} from '@mcrs/shared';

/**
 * The bills (spec 13.3): one open bill per table. Bills are opened when the first order of a table
 * is sent and closed by paying.
 */
export const BILLS: CollectionDef = {
  name: 'orders_bills',
  schemaVersion: 5,
  // 2: paidAt and paidBy; 3: noted bills; 4: tips; 5: merged bills (the storage adds the empty columns)
  fields: {
    tableId: 'string',
    status: 'string',
    paidAt: 'datetime',
    paidBy: 'string',
    notedAt: 'datetime',
    notedBy: 'string',
    noteName: 'string',
    tipCents: 'number',
    mergedInto: 'string',
  },
  migrations: { 2: async () => {}, 3: async () => {}, 4: async () => {}, 5: async () => {} },
  indexes: [['status'], ['tableId']],
};

export interface BillRecord extends BaseRecord {
  tableId: string;
  status: BillStatus;
  /** When it was paid; null while it is open. */
  paidAt: string | null;
  /** Who closed it; null while it is open. */
  paidBy: string | null;
  /** For a noted bill: when, by whom, and who will pay (null otherwise). */
  notedAt?: string | null;
  notedBy?: string | null;
  noteName?: string | null;
  /** The tip given with the payment; null or 0 without one. */
  tipCents?: number | null;
  /** For a merged bill: the open bill its lines were joined into. */
  mergedInto?: string | null;
}

/** The orders ("rounds") sent for a bill. Their ids are chosen by the client (spec 13.3). */
export const ORDERS: CollectionDef = {
  name: 'orders_orders',
  schemaVersion: 1,
  fields: { billId: 'string', sentBy: 'string' },
  indexes: [['billId']],
};

export interface OrderRecord extends BaseRecord {
  billId: string;
  /** The id of the user who sent it. */
  sentBy: string;
}

/** The lines of the orders, with a snapshot of the item's name and price. */
export const LINES: CollectionDef = {
  name: 'orders_lines',
  // 2: parentId, the item of a choice; 3: discount lines (the storage adds the empty columns)
  schemaVersion: 3,
  migrations: { 2: async () => {}, 3: async () => {} },
  fields: {
    orderId: 'string',
    billId: 'string',
    itemId: 'string',
    parentId: 'string',
    name: 'string',
    priceCents: 'number',
    qty: 'number',
    note: 'string',
    position: 'number',
    kind: 'string',
    reason: 'string',
    forLineIds: 'json',
  },
  indexes: [['billId'], ['orderId']],
};

export interface LineRecord extends BaseRecord {
  orderId: string;
  billId: string;
  itemId: string;
  /** For a choice: its item, as it was when the line was sent. */
  parentId?: string | null;
  name: string;
  priceCents: number;
  qty: number;
  note: string | null;
  /** The place of the line in its bill (0, 1, …): the order in which lines were sent. */
  position: number;
  /** `discount` for a discount line (spec 13.11); empty for an item. */
  kind?: 'discount' | null;
  /** For a discount line: why. */
  reason?: string | null;
  /** For a discount on a row: the lines it belongs to; empty for one on the whole bill. */
  forLineIds?: string[] | null;
}

export const lineView = (line: LineRecord): BillLine => ({
  id: line.id,
  orderId: line.orderId,
  itemId: line.itemId,
  ...(line.parentId ? { parentId: line.parentId } : {}),
  name: line.name,
  priceCents: line.priceCents,
  qty: line.qty,
  note: line.note ?? null,
  ...(line.kind === 'discount'
    ? {
        kind: 'discount' as const,
        reason: line.reason ?? line.name,
        ...(line.forLineIds && line.forLineIds.length > 0 ? { forLineIds: line.forLineIds } : {}),
      }
    : {}),
});

const staff = { roles: ['waiter', 'admin'] };

/**
 * The orders module: bills, orders and paying (spec 13.3): the waiter's table selection
 * (`GET /api/orders/tables`), a table's open bill with its sent lines (`GET /api/orders/bills/:tableId`)
 * sending (`POST /api/orders/bills/:tableId/orders`) and paying (`POST /api/orders/bills/:billId/pay`).
 */
const orders: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const tables = context.capabilities.get<TablesProvider>('tables@1');
    const catalog = context.capabilities.get<CatalogProvider>('catalog@1');
    // What an admin switched off (spec 12.2, #233) is refused here too, not only hidden in the app.
    const features = context.capabilities.tryGet<FeaturesProvider>('features@1');
    const settings = context.capabilities.tryGet<SettingsProvider>('settings@1');
    await storage.defineCollection(BILLS);
    await storage.defineCollection(ORDERS);
    await storage.defineCollection(LINES);
    const bills = () => storage.collection<BillRecord>(BILLS.name);
    const lines = () => storage.collection<LineRecord>(LINES.name);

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

    // The quick notes the waiters tap (spec 13.3): the admin edits them in the settings of this module.
    context.hooks.guard('settings.values.saving', checkQuickNotes);
    context.routes.add({
      method: 'GET',
      path: '/quick-notes',
      access: staff,
      handler: async (_request, response) => {
        response.json({ notes: await readQuickNotes(settings) });
      },
    });

    // A table with its open bill and the lines sent so far (the bill view).
    context.routes.add({
      method: 'GET',
      path: '/bills/:tableId',
      access: staff,
      handler: async (request, response) => {
        const tableId = String(request.params.tableId);
        const table = await tables.getTable(tableId);
        if (table === null)
          throw new ApiError(404, 'orders.tableNotFound', 'There is no such table.', { tableId });
        const [bill] = await bills().list({ where: { tableId, status: 'open' } });
        const answer: TableBill = {
          table: { id: table.id, label: table.label },
          bill:
            bill === undefined
              ? null
              : {
                  id: bill.id,
                  status: bill.status,
                  lines: (
                    await lines().list({
                      where: { billId: bill.id },
                      orderBy: [['position', 'asc']],
                    })
                  ).map(lineView),
                },
        };
        response.json(answer);
      },
    });

    // Sending an order: one transaction, guards, snapshot, then the event (spec 13.3, step 4).
    const deps = {
      storage,
      tables,
      catalog,
      hooks: context.hooks,
      outbox: () => context.events.outbox(),
    };
    // orders@1 (spec 7.3): paid bills for reports, cancelling for the cancellations module.
    context.capabilities.provide<OrdersProvider>('orders@1', {
      ...paidBills(storage, tables),
      cancelLines: (request, record) => cancelLines(deps, request, record),
      addDiscount: (request, record) => addDiscount(deps, request, record),
      removeDiscount: (request, record) => removeDiscount(deps, request, record),
    });
    context.routes.add({
      method: 'POST',
      path: '/bills/:tableId/orders',
      access: staff,
      handler: async (request, response) => {
        const order = parseOrder(request.body);
        const user = response.locals.user as AuthUser;
        const sent = await sendOrder(deps, String(request.params.tableId), order, user.id);
        // 201 when stored now, 200 for a repeat of an order that was stored before
        response.status(sent.repeated ? 200 : 201).json({ order: sent.order });
      },
    });

    // Paying closes the bill (spec 13.3, step 6). The id is the bill's, not the table's.
    context.routes.add({
      method: 'POST',
      path: '/bills/:billId/pay',
      access: staff,
      handler: async (request, response) => {
        const user = response.locals.user as AuthUser;
        const parts = parseParts(request.body);
        if (parts !== undefined) await features?.require('orders.payPart');
        const bill = await payBill(
          deps,
          String(request.params.billId),
          user.id,
          // Without the amounts feature a tip in the request is ignored (#240).
          (await features?.allowed('orders.payAmounts')) === false ? 0 : parseTip(request.body),
          parts,
        );
        response.json({ bill });
      },
    });

    // Moving an open bill to another table, or joining it into the bill there (spec 13.3, step 8).
    context.routes.add({
      method: 'POST',
      path: '/bills/:billId/move',
      access: staff,
      handler: async (request, response) => {
        await features?.require('orders.move');
        const toTableId = parseTarget(request.body);
        response.json(
          await moveBill(deps, String(request.params.billId), toTableId, parseParts(request.body)),
        );
      },
    });

    // Noting closes the bill too, but nobody has paid yet (spec 13.3, step 7).
    context.routes.add({
      method: 'POST',
      path: '/bills/:billId/note',
      access: staff,
      handler: async (request, response) => {
        await features?.require('orders.note');
        const name = parseName(request.body);
        const user = response.locals.user as AuthUser;
        const parts = parseParts(request.body);
        if (parts !== undefined) await features?.require('orders.notePart');
        const bill = await noteBill(deps, String(request.params.billId), user.id, name, parts);
        response.json({ bill });
      },
    });
    context.routes.add({
      method: 'GET',
      path: '/noted',
      access: { roles: ['admin'] },
      handler: async (_request, response) => {
        response.json({ bills: await listNoted(storage, tables) });
      },
    });
    context.routes.add({
      method: 'POST',
      path: '/noted/:billId/settle',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const user = response.locals.user as AuthUser;
        const bill = await settleBill(storage, String(request.params.billId), user.id);
        response.json({ bill });
      },
    });

    // Closing the till (spec 13.10): refused while bills are open, unless the admin closes anyway;
    // then the open bills stay open and count in the next period once they are paid.
    context.hooks.guard('till.closing', async (check, transaction) => {
      const open = await bills().list({ where: { status: 'open' } }, { tx: transaction as Tx });
      check.openBills.count += open.length;
      if (open.length === 0 || check.force) return;
      // Inside the transaction of the closing: a read outside it would wait for the transaction.
      const named = await Promise.all(
        [...new Set(open.map((bill) => bill.tableId))].map(async (id) => {
          const table = await tables.getTable(id, transaction as Tx);
          return { label: table?.label ?? id, order: table?.sortOrder ?? Infinity };
        }),
      );
      named.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
      throw new Reject('orders.openBills', {
        count: open.length,
        tables: named.map((table) => table.label),
      });
    });
  },
};

export default orders;
