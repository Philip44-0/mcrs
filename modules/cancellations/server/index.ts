import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  MAX_CANCEL_REASON,
  type AuthUser,
  type BaseRecord,
  type CancelConfig,
  type CancelLogEntry,
  type CollectionDef,
  type FeaturesProvider,
  type OrderCancelled,
  type OrdersProvider,
  type SettingsProvider,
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

/** The feature switch of the module (spec 11.7). */
const FEATURE = 'cancellations.use';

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
 * - `GET /api/cancellations/config` → what the rules mean for this user (waiter, admin)
 * - `GET /api/cancellations/log?billId=&from=&to=` → `{ entries }`, newest first, at most 200
 *   (admin); `from` (included) and `to` (excluded) are ISO 8601 times and can be used alone
 * - with `till` installed, the guard `till.closing` adds the pieces and the value cancelled in the
 *   period of the closing to the closing (`figures.cancellations`, spec 13.10)
 *
 * Settings of the module (global, admins): `waitersMayCancel`, `waiterMinutes`, `onlyQuickReasons`,
 * `quickReasons`. The feature `cancellations.use` (spec 11.7) switches it off for everybody.
 *
 * Without the module, sent lines stay read-only.
 */
const cancellations: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const orders = context.capabilities.get<OrdersProvider>('orders@1');
    await storage.defineCollection(LOG);
    const log = () => storage.collection<LogRecord>(LOG.name);
    const settings = context.capabilities.tryGet<SettingsProvider>('settings@1');
    const features = context.capabilities.tryGet<FeaturesProvider>('features@1');

    /** The rules as they are now; without a settings module everybody may cancel anything. */
    const read = async () => {
      const values = (await settings?.get('cancellations')) ?? {};
      const list = Array.isArray(values['quickReasons'])
        ? (values['quickReasons'] as unknown[]).filter((r): r is string => typeof r === 'string')
        : null;
      return {
        waitersMayCancel: values['waitersMayCancel'] !== false,
        waiterMinutes: typeof values['waiterMinutes'] === 'number' ? values['waiterMinutes'] : null,
        onlyQuickReasons: values['onlyQuickReasons'] === true && list !== null && list.length > 0,
        quickReasons: list,
      };
    };
    const isAdmin = (user: AuthUser) => user.roles.includes('admin');

    context.routes.add({
      method: 'GET',
      path: '/config',
      access: { roles: ['waiter', 'admin'] },
      handler: async (_request, response) => {
        const user = response.locals.user as AuthUser;
        const rules = await read();
        const config: CancelConfig = {
          mayCancel: isAdmin(user) || rules.waitersMayCancel,
          onlyQuickReasons: rules.onlyQuickReasons,
          quickReasons: rules.quickReasons,
        };
        response.json(config);
      },
    });

    context.routes.add({
      method: 'POST',
      path: '/',
      access: { roles: ['waiter', 'admin'] },
      handler: async (request, response) => {
        const user = response.locals.user as AuthUser;
        const body = (request.body ?? {}) as { lineIds?: unknown; qty?: unknown; reason?: unknown };
        await features?.require(FEATURE);
        const rules = await read();
        if (!isAdmin(user) && !rules.waitersMayCancel)
          throw new ApiError(403, 'cancellations.notAllowed', 'Only admins may cancel.');
        const reason = typeof body.reason === 'string' ? body.reason.trim() : body.reason;
        if (rules.onlyQuickReasons && !rules.quickReasons!.includes(reason as string))
          throw new ApiError(
            400,
            'cancellations.reasonNotAllowed',
            `Choose one of the quick reasons (at most ${MAX_CANCEL_REASON} characters).`,
          );
        const asked = {
          lineIds: body.lineIds as string[],
          qty: body.qty as number,
          reason: reason as string,
          userId: user.id,
          ...(isAdmin(user) || rules.waiterMinutes === null
            ? {}
            : { sentAfter: new Date(Date.now() - rules.waiterMinutes * 60_000).toISOString() }),
        };
        const record = async (done: OrderCancelled, tx: Tx) => {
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
        };
        const cancelled = await orders.cancelLines(asked, record).catch((error: unknown) => {
          if (error instanceof ApiError && error.code === 'orders.cancelTooLate')
            throw new ApiError(409, 'cancellations.tooLate', 'These were sent too long ago.');
          throw error;
        });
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
