import type { ServerModule } from '@mcrs/core-server';
import {
  type AuthUser,
  type BaseRecord,
  type CancelLogEntry,
  type CollectionDef,
  type OrdersProvider,
  type StorageProvider,
} from '@mcrs/shared';

/** The audit log: one record per line that lost pieces (spec 13.7). Never changed afterwards. */
export const LOG: CollectionDef = {
  name: 'cancellations_log',
  schemaVersion: 1,
  fields: {
    billId: 'string',
    tableId: 'string',
    lineId: 'string',
    orderId: 'string',
    itemId: 'string',
    name: 'string',
    priceCents: 'number',
    qty: 'number',
    reason: 'string',
    userId: 'string',
    userName: 'string',
    cancelledAt: 'datetime',
  },
  indexes: [['billId'], ['cancelledAt']],
};

type LogRecord = BaseRecord & Omit<CancelLogEntry, 'id'>;

const view = (record: LogRecord): CancelLogEntry => ({
  id: record.id,
  billId: record.billId,
  tableId: record.tableId,
  lineId: record.lineId,
  orderId: record.orderId,
  itemId: record.itemId,
  name: record.name,
  priceCents: record.priceCents,
  qty: record.qty,
  reason: record.reason,
  userId: record.userId,
  userName: record.userName,
  cancelledAt: record.cancelledAt,
});

/** How many log entries `GET /log` gives at most. */
export const LOG_LIMIT = 200;

/**
 * Cancellations (spec 13.7): sent lines of an open bill can be cancelled with a reason, by waiters
 * and admins. The bill is changed by `orders` (`orders@1` `cancelLines`, which runs the guards
 * `orders.order.cancelling` and announces `orders.order.cancelled`); this module writes the audit log
 * in the same transaction.
 *
 * - `POST /api/cancellations` `{ lineIds, qty, reason }` → `{ cancelled }` (waiter, admin)
 * - `GET /api/cancellations/log?billId=` → `{ entries }`, newest first, at most 200 (admin)
 *
 * Without the module, sent lines stay read-only.
 */
const cancellations: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const orders = context.capabilities.get<OrdersProvider>('orders@1');
    await storage.defineCollection(LOG);
    const log = () => storage.collection<LogRecord>(LOG.name);

    context.routes.add({
      method: 'POST',
      path: '/',
      access: { roles: ['waiter', 'admin'] },
      handler: async (request, response) => {
        const user = response.locals.user as AuthUser;
        const body = (request.body ?? {}) as { lineIds?: unknown; qty?: unknown; reason?: unknown };
        const cancelled = await orders.cancelLines(
          {
            lineIds: body.lineIds as string[],
            qty: body.qty as number,
            reason: body.reason as string,
            userId: user.id,
          },
          async (done, tx) => {
            for (const line of done.lines)
              await log().insert(
                {
                  billId: done.billId,
                  tableId: done.tableId,
                  lineId: line.lineId,
                  orderId: line.orderId,
                  itemId: line.itemId,
                  name: line.name,
                  priceCents: line.priceCents,
                  qty: line.qty,
                  reason: done.reason,
                  userId: done.userId,
                  userName: user.displayName,
                  cancelledAt: done.cancelledAt,
                },
                { tx },
              );
          },
        );
        response.json({ cancelled });
      },
    });

    context.routes.add({
      method: 'GET',
      path: '/log',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const billId = typeof request.query['billId'] === 'string' ? request.query['billId'] : '';
        const entries = await log().list({
          ...(billId === '' ? {} : { where: { billId } }),
          orderBy: [['cancelledAt', 'desc']],
          limit: LOG_LIMIT,
        });
        response.json({ entries: entries.map(view) });
      },
    });
  },
};

export default cancellations;
