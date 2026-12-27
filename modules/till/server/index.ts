import type { ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  type AuthUser,
  type BackupProvider,
  closingCsv,
  closingReport,
  type BaseRecord,
  type ClosingFiguresProvider,
  type CollectionDef,
  type LiveProvider,
  type SettingsProvider,
  type StorageProvider,
  type TillClosing,
  type TillClosingCheck,
} from '@mcrs/shared';
import { BACKUP_STATE, autoBackup } from './auto-backup';

/** The closings of the till (spec 13.10), one record each. Never changed afterwards. */
export const CLOSINGS: CollectionDef = {
  name: 'till_closings',
  schemaVersion: 3,
  // 2: the field `figures`; 3: `number` (both empty for earlier closings, numbered at the start)
  migrations: { 2: async () => {}, 3: async () => {} },
  fields: {
    number: 'number',
    from: 'datetime',
    to: 'datetime',
    closedById: 'string',
    closedByName: 'string',
    openBills: 'number',
    backup: 'string',
    figures: 'json',
  },
  indexes: [['to'], ['number']],
};

interface ClosingRecord extends BaseRecord {
  number: number | null;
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
  number: record.number ?? 0,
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
 * Every closing has a running `number`. What providers of `till.figures@1` know about the period is
 * asked after the check and kept in `figures`, so the closing report stays as it was. With the
 * setting `printReport` (default on) `till.report.requested` asks for a printout;
 * `POST /closings/:id/print` asks again, `GET /closings/:id/report?format=txt|csv|json&lang=` exports.
 * An automatic backup runs daily at `autoBackupAt` (see `auto-backup.ts`).
 *
 * `GET /api/till/closings` → `{ closings, since, allowForce, backupOnClose }`: the latest closings, newest first, and when
 * the current period started (`null`: never closed). Menu, users, tables and bills stay as they are.
 */
/** The timer and the scheduler of the running module. */
let timer: ReturnType<typeof setInterval> | undefined;
let scheduled: ReturnType<typeof autoBackup> | undefined;

const till: ServerModule = {
  async start(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    // Closings made before they had numbers get theirs, oldest first.
    const rows = storage.collection<ClosingRecord>(CLOSINGS.name);
    const all = await rows.list({ orderBy: [['to', 'asc']] });
    if (all.some((closing) => closing.number === null || closing.number === undefined))
      await storage.transaction(async (tx) => {
        for (const [index, closing] of all.entries())
          if (closing.number === null || closing.number === undefined)
            await rows.update(closing.id, { number: index + 1 }, { tx });
      });
    const run = () =>
      void scheduled
        ?.runIfDue()
        .catch((error: unknown) => context.log.warn(`automatic backup: ${String(error)}`));
    timer = setInterval(run, 60_000);
    timer.unref?.();
    run();
  },

  stop() {
    clearInterval(timer);
  },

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
    await storage.defineCollection(BACKUP_STATE);
    scheduled = autoBackup({
      storage,
      backup,
      settings,
      done: (file) => {
        context.events.emit('till.backup.done', { file });
        live?.publish('till.changed', null, admin);
      },
      failed: (error) => {
        context.log.warn(`automatic backup failed: ${error}`);
        context.events.emit('till.backup.failed', { error });
        live?.publish('till.changed', null, admin);
      },
    });
    const auto = scheduled;
    const closings = () => storage.collection<ClosingRecord>(CLOSINGS.name);

    context.routes.add({
      method: 'GET',
      path: '/closings',
      access: admin,
      handler: async (_request, response) => {
        const list = await closings().list({ orderBy: [['number', 'desc']], limit: LIST_LIMIT });
        response.json({
          closings: list.map(view),
          since: list[0]?.to ?? null,
          ...(await rules()),
          autoBackup: await auto.status(),
        });
      },
    });

    const found = async (id: string) => {
      const record = await closings().get(id);
      if (record === null)
        throw new ApiError(404, 'till.notFound', 'There is no such closing.', { id });
      return view(record);
    };
    context.routes.add({
      method: 'POST',
      path: '/closings/:id/print',
      access: admin,
      handler: async (request, response) => {
        context.events.emit('till.report.requested', await found(String(request.params.id)));
        response.status(202).end();
      },
    });
    context.routes.add({
      method: 'GET',
      path: '/closings/:id/report',
      access: admin,
      handler: async (request, response) => {
        const closing = await found(String(request.params.id));
        const format = ['csv', 'json'].includes(String(request.query['format']))
          ? String(request.query['format'])
          : 'txt';
        response.attachment(`mcrs-closing-${closing.number}-${closing.to.slice(0, 10)}.${format}`);
        if (format === 'json')
          response.type('application/json').send(JSON.stringify(closing, null, 2));
        else if (format === 'csv')
          response.type('text/csv; charset=utf-8').send(closingCsv(closing));
        else {
          const language = request.query['lang'] === 'de' ? 'de' : 'en';
          const lines = closingReport(closing, { language, width: 48 });
          response
            .type('text/plain; charset=utf-8')
            .send(lines.map((line) => line.text).join('\n') + '\n');
        }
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
        const before = (await closings().list({ orderBy: [['number', 'desc']], limit: 1 }))[0];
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

        // What modules know about the period, asked before the closing is stored (spec 13.10).
        const figures: Record<string, unknown> = {};
        try {
          for (const provider of context.capabilities.getAll<ClosingFiguresProvider>(
            'till.figures@1',
          ))
            figures[provider.id] = await provider.figures(period);
        } catch (error) {
          context.log.warn(`the closing report could not be made: ${String(error)}`);
          throw new ApiError(502, 'till.reportFailed', 'The closing report could not be made.');
        }

        const outbox = context.events.outbox();
        const record = await storage.transaction(async (tx) => {
          const latest = (
            await closings().list({ orderBy: [['number', 'desc']], limit: 1 }, { tx })
          )[0];
          if (latest?.id !== before?.id)
            throw new ApiError(
              409,
              'till.changed',
              'The till was closed just now by someone else. Reload the page.',
            );
          const check = checkOf();
          await context.hooks.runGuards('till.closing', check, tx);
          // From the highest number, not the newest time: two closings can share a millisecond.
          const earlier = (await closings().list({}, { tx })).reduce(
            (highest, closing) => Math.max(highest, closing.number ?? 0),
            0,
          );
          const closed = await closings().insert(
            {
              number: earlier + 1,
              from: period.from,
              to: period.to,
              closedById: user.id,
              closedByName: user.displayName,
              openBills: check.openBills.count,
              backup: file,
              figures: { ...check.figures, ...figures },
            },
            { tx },
          );
          outbox.emit('till.closed', view(closed));
          return closed;
        });
        outbox.flush();
        if ((await settings?.get('till'))?.['printReport'] !== false)
          context.events.emit('till.report.requested', view(record));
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
