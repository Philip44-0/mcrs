import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  type AuthUser,
  type BackupProvider,
  type BaseRecord,
  type CollectionDef,
  type LiveProvider,
  type SettingsProvider,
  type StorageProvider,
  type TillClosing,
  type TillClosingCheck,
} from '@mcrs/shared';

/** The closings of the till (spec 13.10), one record each. Never changed afterwards. */
export const CLOSINGS: CollectionDef = {
  name: 'till_closings',
  schemaVersion: 2,
  migrations: { 2: async () => {} }, // 2: the field `figures` (empty for earlier closings)
  fields: {
    from: 'datetime',
    to: 'datetime',
    closedById: 'string',
    closedByName: 'string',
    openBills: 'number',
    backup: 'string',
    figures: 'json',
  },
  indexes: [['to']],
};

interface ClosingRecord extends BaseRecord {
  from: string | null;
  to: string;
  closedById: string;
  closedByName: string;
  openBills: number;
  backup: string | null;
  figures: Record<string, unknown> | null;
}

const view = (record: ClosingRecord): TillClosing => ({
  id: record.id,
  from: record.from,
  to: record.to,
  closedBy: { id: record.closedById, name: record.closedByName },
  openBills: record.openBills,
  backup: record.backup,
  figures: record.figures ?? {},
});

/** How many closings `GET /closings` gives at most. */
export const LIST_LIMIT = 100;

const admin = { roles: ['admin'] };

/**
 * Closing the till (Kassenabschluss, spec 13.10), for admins. A closing ends a period: the sales
 * until then belong to it, the reports can show it, and the next period starts.
 *
 * `POST /api/till/closings` `{ force? }` (`force` is refused with 403 `till.forceNotAllowed` when the
 * admin switched `allowForce` off):
 * 1. runs the guards `till.closing` (a check, nothing is written yet; they get the period that ends
 *    now): `orders` refuses while bills are open (409 `orders.openBills` with the tables), unless
 *    `force`;
 * 2. backs up the database (`backup@1`, optional; a failure is 502 `till.backupFailed` and nothing
 *    is closed; without it, or when the admin switched `backupOnClose` off, the closing records
 *    `backup: null`);
 * 3. runs the guards again and stores the closing in one transaction, with the `figures` they added
 *    (for example the cancellations of the period), then announces `till.closed`
 *    (the kitchen display clears its tickets) and, with `live@1`, `till.changed` to admins.
 *
 * `GET /api/till/closings` → `{ closings, since, allowForce, backupOnClose }`: the latest closings, newest first, and when
 * the current period started (`null`: never closed). Menu, users, tables and bills stay as they are.
 */
const till: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const backup = context.capabilities.tryGet<BackupProvider>('backup@1');
    const live = context.capabilities.tryGet<LiveProvider>('live@1');
    const settings = context.capabilities.tryGet<SettingsProvider>('settings@1');
    /** The settings as they are now; without a settings module both are on. */
    const rules = async () => {
      const values = (await settings?.get('till')) ?? {};
      return {
        allowForce: values['allowForce'] !== false,
        backupOnClose: values['backupOnClose'] !== false,
      };
    };
    await storage.defineCollection(CLOSINGS);
    const closings = () => storage.collection<ClosingRecord>(CLOSINGS.name);

    context.routes.add({
      method: 'GET',
      path: '/closings',
      access: admin,
      handler: async (_request, response) => {
        const list = await closings().list({ orderBy: [['to', 'desc']], limit: LIST_LIMIT });
        response.json({
          closings: list.map(view),
          since: list[0]?.to ?? null,
          ...(await rules()),
        });
      },
    });

    context.routes.add({
      method: 'POST',
      path: '/closings',
      access: admin,
      handler: async (request, response) => {
        const body = (request.body ?? {}) as { force?: unknown };
        if (body.force !== undefined && typeof body.force !== 'boolean')
          throw new ApiError(400, 'till.invalid', '"force" has to be true or false.');
        const force = body.force === true;
        const user = response.locals.user as AuthUser;
        const { allowForce, backupOnClose } = await rules();
        if (force && !allowForce)
          throw new ApiError(
            403,
            'till.forceNotAllowed',
            'The till cannot be closed while bills are open.',
          );

        // The period that ends now: from the closing before. A closing at the same time (two admins)
        // is noticed below, inside the transaction.
        const before = (await closings().list({ orderBy: [['to', 'desc']], limit: 1 }))[0];
        const period = { from: before?.to ?? null, to: new Date().toISOString() };
        const checkOf = (): TillClosingCheck => ({
          force,
          period,
          openBills: { count: 0 },
          figures: {},
        });

        // A check first, so no backup is made for a closing that is refused.
        await storage.transaction((tx) => context.hooks.runGuards('till.closing', checkOf(), tx));

        let file: string | null = null;
        if (backup !== undefined && backupOnClose) {
          try {
            file = (await backup.backUp()).file;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            context.log.warn(`backup before closing the till failed: ${message}`);
            throw new ApiError(502, 'till.backupFailed', message);
          }
        }

        const outbox = context.events.outbox();
        const record = await storage.transaction(async (tx) => {
          const latest = (
            await closings().list({ orderBy: [['to', 'desc']], limit: 1 }, { tx })
          )[0];
          if (latest?.id !== before?.id)
            throw new ApiError(
              409,
              'till.changed',
              'The till was closed just now by someone else. Reload the page.',
            );
          const check = checkOf();
          await context.hooks.runGuards('till.closing', check, tx);
          const closed = await closings().insert(
            {
              from: period.from,
              to: period.to,
              closedById: user.id,
              closedByName: user.displayName,
              openBills: check.openBills.count,
              backup: file,
              figures: check.figures,
            },
            { tx },
          );
          outbox.emit('till.closed', view(closed));
          return closed;
        });
        outbox.flush();
        live?.publish('till.changed', null, admin);
        context.log.info(
          `till closed by ${user.displayName}${file === null ? ' (no backup)' : `, backup ${file}`}`,
        );
        response.status(201).json({ closing: view(record) });
      },
    });
  },
};

export default till;
