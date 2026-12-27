import type {
  AutoBackupStatus,
  BackupProvider,
  BaseRecord,
  CollectionDef,
  SettingsProvider,
  StorageProvider,
} from '@mcrs/shared';

/** What the automatic backup did last (spec 13.10), one record. */
export const BACKUP_STATE: CollectionDef = {
  name: 'till_backup',
  schemaVersion: 1,
  fields: { lastAt: 'datetime', lastGood: 'datetime', lastError: 'string' },
};

interface StateRecord extends BaseRecord {
  lastAt: string;
  lastGood: string | null;
  lastError: string | null;
}

/** How many automatic backups are kept when the admin set nothing. */
export const KEEP_DEFAULT = 30;

/** The last moment before `now` at which the time of day "HH:MM" came (server's local time). */
export function lastOccurrence(now: Date, time: string): Date {
  const [hour, minute] = time.split(':').map(Number);
  const at = new Date(now);
  at.setHours(hour!, minute!, 0, 0);
  if (at > now) at.setDate(at.getDate() - 1);
  return at;
}

export interface AutoBackupDeps {
  storage: StorageProvider;
  backup: BackupProvider | undefined;
  settings: SettingsProvider | undefined;
  done(file: string): void;
  failed(error: string): void;
}

/**
 * The scheduled backup: due when no attempt was made since the last time of day set. So a server
 * that was off then makes it at its next start, and a failed one is tried again the next day, not
 * every minute.
 */
export function autoBackup(deps: AutoBackupDeps) {
  const state = () => deps.storage.collection<StateRecord>(BACKUP_STATE.name);
  let running = false;

  const rules = async () => {
    const values = (await deps.settings?.get('till')) ?? {};
    const at = values['autoBackupAt'];
    const keep = values['autoBackupKeep'];
    return {
      at: typeof at === 'string' && /^\d\d:\d\d$/.test(at) ? at : null,
      keep: typeof keep === 'number' ? keep : KEEP_DEFAULT,
    };
  };

  return {
    async status(): Promise<AutoBackupStatus> {
      const [record] = await state().list();
      return {
        at: (await rules()).at,
        lastGood: record?.lastGood ?? null,
        lastError: record?.lastError ?? null,
      };
    },

    async runIfDue(): Promise<void> {
      if (running || deps.backup === undefined) return;
      running = true;
      try {
        const { at, keep } = await rules();
        if (at === null) return;
        const now = new Date();
        const [record] = await state().list();
        if (record && Date.parse(record.lastAt) >= lastOccurrence(now, at).getTime()) return;

        let next: Pick<StateRecord, 'lastAt' | 'lastGood' | 'lastError'>;
        try {
          const { file } = await deps.backup.backUp({ automatic: true });
          next = { lastAt: now.toISOString(), lastGood: now.toISOString(), lastError: null };
          await deps.backup.prune?.(keep);
          deps.done(file);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          next = {
            lastAt: now.toISOString(),
            lastGood: record?.lastGood ?? null,
            lastError: message,
          };
          deps.failed(message);
        }
        if (record) await state().update(record.id, next);
        else await state().insert(next);
      } finally {
        running = false;
      }
    },
  };
}
