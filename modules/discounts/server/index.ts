import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  DEFAULT_QUICK_REASONS,
  MAX_DISCOUNT_REASON,
  type AuthUser,
  type BaseRecord,
  type CollectionDef,
  type DiscountAdded,
  type DiscountAdjusted,
  type DiscountConfig,
  type DiscountLogEntry,
  type DiscountRemoved,
  type FeaturesProvider,
  type OrdersProvider,
  type SettingsProvider,
  type StorageProvider,
  type Tx,
} from '@mcrs/shared';

/** The audit log (spec 13.11): one record for every discount given, removed or made smaller. Never changed. */
export const LOG: CollectionDef = {
  name: 'discounts_log',
  schemaVersion: 1,
  fields: {
    action: 'string',
    discountId: 'string',
    billId: 'string',
    tableId: 'string',
    lineIds: 'json',
    kind: 'string',
    percent: 'number',
    amountCents: 'number',
    baseCents: 'number',
    reason: 'string',
    userId: 'string',
    userName: 'string',
    at: 'datetime',
  },
  indexes: [['billId'], ['at']],
};

type LogRecord = BaseRecord & Omit<DiscountLogEntry, 'id'>;

const view = (record: LogRecord): DiscountLogEntry => ({
  id: record.id,
  action: record.action,
  discountId: record.discountId,
  billId: record.billId,
  tableId: record.tableId,
  lineIds: record.lineIds ?? null,
  kind: record.kind,
  percent: record.percent ?? null,
  amountCents: record.amountCents,
  baseCents: record.baseCents,
  reason: record.reason,
  userId: record.userId,
  userName: record.userName,
  at: record.at,
});

/** How many log entries `GET /log` gives at most. */
export const LOG_LIMIT = 200;

/** The feature switch of the module (spec 11.7). */
const FEATURE = 'discounts.use';

function timeParam(value: unknown): number | undefined {
  if (value === undefined || value === '') return undefined;
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (Number.isNaN(time))
    throw new ApiError(
      400,
      'discounts.invalidPeriod',
      '"from" and "to" have to be ISO 8601 times.',
    );
  return time;
}

const staff = { roles: ['waiter', 'admin'] };

/**
 * Discounts (spec 13.11): a percent or an amount off some pieces of a row or off the whole bill, with
 * a reason, by waiters and admins. The bill is changed by `orders` (`orders@1` `addDiscount` and
 * `removeDiscount`, which run the guards and announce the events); this module checks who may do
 * what and writes the audit log in the same transaction.
 *
 * - `POST /api/discounts` `{ billId, lineIds?, qty?, percent? | amountCents?, reason }` → `{ discount }`
 * - `DELETE /api/discounts/:id` → `{ removed }`
 * - `GET /api/discounts/config` → what the settings mean for this user (waiters need it for their dialog)
 * - `GET /api/discounts/log?billId=&from=&to=` → `{ entries }`, newest first, at most 200 (admin)
 * - with `till` installed, the guard `till.closing` adds `figures.discounts` (spec 13.10)
 *
 * Settings of the module (global, admins): `waitersMayGive`, `maxWaiterPercent`, `onlyQuickReasons`,
 * `quickReasons`. The feature `discounts.use` (spec 11.7) switches it off for everybody.
 */
const discountsModule: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const orders = context.capabilities.get<OrdersProvider>('orders@1');
    const settings = context.capabilities.tryGet<SettingsProvider>('settings@1');
    const features = context.capabilities.tryGet<FeaturesProvider>('features@1');
    await storage.defineCollection(LOG);
    const log = () => storage.collection<LogRecord>(LOG.name);

    /** The settings as they are now; the defaults without a settings module. */
    const read = async (): Promise<
      Omit<DiscountConfig, 'mayGive' | 'maxPercent'> & {
        waitersMayGive: boolean;
        maxWaiterPercent: number | null;
      }
    > => {
      const values = (await settings?.get('discounts')) ?? {};
      const reasons = Array.isArray(values['quickReasons'])
        ? (values['quickReasons'] as unknown[]).filter((r): r is string => typeof r === 'string')
        : DEFAULT_QUICK_REASONS;
      return {
        waitersMayGive: values['waitersMayGive'] !== false,
        maxWaiterPercent:
          typeof values['maxWaiterPercent'] === 'number' ? values['maxWaiterPercent'] : null,
        onlyQuickReasons: values['onlyQuickReasons'] === true,
        quickReasons: reasons,
      };
    };
    const isAdmin = (user: AuthUser) => user.roles.includes('admin');
    const configFor = async (user: AuthUser): Promise<DiscountConfig> => {
      const config = await read();
      return {
        mayGive: isAdmin(user) || config.waitersMayGive,
        maxPercent: isAdmin(user) ? null : config.maxWaiterPercent,
        onlyQuickReasons: config.onlyQuickReasons,
        quickReasons: config.quickReasons,
      };
    };

    context.routes.add({
      method: 'GET',
      path: '/config',
      access: staff,
      handler: async (_request, response) =>
        void response.json(await configFor(response.locals.user as AuthUser)),
    });

    /** What a discount adds to the log. */
    const entry = (
      action: DiscountLogEntry['action'],
      done: DiscountAdded | DiscountRemoved,
      user: AuthUser | null,
    ) => ({
      action,
      discountId: done.id,
      billId: done.billId,
      tableId: done.tableId,
      lineIds: done.lineIds,
      kind: 'kind' in done ? done.kind : ('amount' as const),
      percent: 'percent' in done ? done.percent : null,
      amountCents: done.amountCents,
      baseCents: 'baseCents' in done ? done.baseCents : 0,
      reason: done.reason,
      userId: done.userId,
      userName: user?.displayName ?? '',
      at: done.at,
    });

    context.routes.add({
      method: 'POST',
      path: '/',
      access: staff,
      handler: async (request, response) => {
        const user = response.locals.user as AuthUser;
        await features?.require(FEATURE);
        const config = await configFor(user);
        if (!config.mayGive)
          throw new ApiError(403, 'discounts.notAllowed', 'Only admins may give discounts.');
        const body = (request.body ?? {}) as Record<string, unknown>;
        const reason = typeof body['reason'] === 'string' ? body['reason'].trim() : '';
        if (config.onlyQuickReasons && !config.quickReasons.includes(reason))
          throw new ApiError(
            400,
            'discounts.reasonNotAllowed',
            `Choose one of the quick reasons (at most ${MAX_DISCOUNT_REASON} characters).`,
          );
        const discount = await orders.addDiscount(
          {
            billId: body['billId'] as string,
            ...(body['lineIds'] !== undefined ? { lineIds: body['lineIds'] as string[] } : {}),
            ...(body['qty'] !== undefined ? { qty: body['qty'] as number } : {}),
            ...(body['percent'] !== undefined ? { percent: body['percent'] as number } : {}),
            ...(body['amountCents'] !== undefined
              ? { amountCents: body['amountCents'] as number }
              : {}),
            reason,
            userId: user.id,
            maxPercent: config.maxPercent,
          },
          async (added, tx) => void (await log().insert(entry('given', added, user), { tx })),
        );
        response.json({ discount });
      },
    });

    context.routes.add({
      method: 'DELETE',
      path: '/:id',
      access: staff,
      handler: async (request, response) => {
        const user = response.locals.user as AuthUser;
        await features?.require(FEATURE);
        if (!(await configFor(user)).mayGive)
          throw new ApiError(403, 'discounts.notAllowed', 'Only admins may remove discounts.');
        const removed = await orders.removeDiscount(
          { discountId: String(request.params['id']), userId: user.id },
          async (done, tx) => void (await log().insert(entry('removed', done, user), { tx })),
        );
        response.json({ removed });
      },
    });

    // A discount that became smaller because pieces were cancelled (spec 13.11).
    context.events.on('orders.discount.adjusted', async (change: DiscountAdjusted) => {
      await log().insert({
        action: 'adjusted',
        discountId: change.id,
        billId: change.billId,
        tableId: change.tableId,
        lineIds: null,
        kind: 'amount',
        percent: null,
        amountCents: change.fromCents - change.toCents,
        baseCents: 0,
        reason: change.reason,
        userId: '',
        userName: '',
        at: change.at,
      });
    });

    context.hooks.guard('till.closing', async (check, transaction) => {
      const from = check.period.from === null ? -Infinity : Date.parse(check.period.from);
      const to = Date.parse(check.period.to);
      let count = 0;
      let cents = 0;
      for (const item of await log().list({}, { tx: transaction as Tx })) {
        const at = Date.parse(item.at);
        if (at < from || at >= to) continue;
        const sign = item.action === 'given' ? 1 : -1;
        if (item.action !== 'adjusted') count += sign;
        cents += sign * item.amountCents;
      }
      check.figures['discounts'] = { count, cents };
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
          orderBy: [['at', 'desc']],
        });
        const inPeriod = entries.filter((item) => {
          const at = Date.parse(item.at);
          return (from === undefined || at >= from) && (to === undefined || at < to);
        });
        response.json({ entries: inPeriod.slice(0, LOG_LIMIT).map(view) });
      },
    });
  },
};

export default discountsModule;
