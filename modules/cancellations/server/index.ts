import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  type AuthUser,
  type BaseRecord,
  type CancelLogEntry,
  type CollectionDef,
  type OrdersProvider,
  type StorageProvider,
  type Tx,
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

/** An ISO 8601 time from the query, `undefined` when absent; anything else is a 400. */
function timeParam(value: unknown): number | undefined {
  if (value === undefined || value === '') return undefined;
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (Number.isNaN(time))
    throw new ApiError(
      400,
      'cancellations.invalidPeriod',
      '"from" and "to" have to be ISO 8601 times.',
    );
  return time;
}

/**
 * Cancellations (spec 13.7): sent lines of an open bill can be cancelled with a reason, by waiters
 * and admins. The bill is changed by `orders` (`orders@1` `cancelLines`, which runs the guards
 * `orders.order.cancelling` and announces `orders.order.cancelled`); this module writes the audit log
 * in the same transaction.
 *
 * - `POST /api/cancellations` `{ lineIds, qty, reason }` → `{ cancelled }` (waiter, admin)
 * - `GET /api/cancellations/log?billId=&from=&to=` → `{ entries }`, newest first, at most 200
 *   (admin); `from` (included) and `to` (excluded) are ISO 8601 times and can be used alone
 * - with `till` installed, the guard `till.closing` adds the pieces and the value cancelled in the
 *   period of the closing to the closing (`figures.cancellations`, spec 13.10)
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

    context.hooks.guard('till.closing', async (check, transaction) => {
      const from = check.period.from === null ? -Infinity : Date.parse(check.period.from);
      const to = Date.parse(check.period.to);
      const entries = await log().list({}, { tx: transaction as Tx });
      let count = 0;
      let cents = 0;
      for (const entry of entries) {
        const at = Date.parse(entry.cancelledAt);
        if (at < from || at >= to) continue;
        count += entry.qty;
        cents += entry.qty * entry.priceCents;
      }
      check.figures['cancellations'] = { count, cents };
    });

    context.routes.add({
      method: 'GET',
      path: '/log',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const billId = typeof request.query['billId'] === 'string' ? request.query['billId'] : '';
        const from = timeParam(request.query['from']);
        const to = timeParam(request.query['to']);
        const entries = await log().list({
          ...(billId === '' ? {} : { where: { billId } }),
          orderBy: [['cancelledAt', 'desc']],
        });
        const inPeriod = entries.filter((entry) => {
          const at = Date.parse(entry.cancelledAt);
          return (from === undefined || at >= from) && (to === undefined || at < to);
        });
        response.json({ entries: inPeriod.slice(0, LOG_LIMIT).map(view) });
      },
    });
  },
};

export default cancellations;
