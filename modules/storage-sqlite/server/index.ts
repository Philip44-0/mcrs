import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { ServerModule } from '@mcrs/core-server';
import type { BackupProvider, StorageProvider } from '@mcrs/shared';
import { backUpDatabase, pruneBackups } from './backup';
import { openDatabase } from './open-database';
import { createSqliteStorage, type SqliteStorage } from './sqlite-storage';

let storage: SqliteStorage | undefined;

/**
 * The default storage: provides `storage@1` with a SQLite database in the data directory
 * (`config.file`, default `mcrs.db`; `:memory:` for a database that is not kept), and `backup@1`
 * for a file database: a copy into `backups/` next to the data directory (where `npm run backup`
 * puts its copies with the default setup), made while MCRS runs.
 */
const sqliteStorage: ServerModule = {
  register(context) {
    const file = String(context.config.file ?? 'mcrs.db');
    const target = file === ':memory:' ? file : path.join(context.dataDir, file);
    if (file !== ':memory:') mkdirSync(context.dataDir, { recursive: true });

    const db = openDatabase(target);
    storage = createSqliteStorage(db);
    context.capabilities.provide<StorageProvider>('storage@1', storage);
    if (file !== ':memory:') {
      const folder = path.join(path.dirname(path.resolve(context.dataDir)), 'backups');
      context.capabilities.provide<BackupProvider>('backup@1', {
        prune: (keep) => pruneBackups(folder, keep),
        backUp: async (options) => {
          const name = await backUpDatabase(db, folder, new Date(), options?.automatic === true);
          context.log.info(`backup: ${path.join(folder, name)}`);
          return { file: name };
        },
      });
    }
    context.log.info(`database: ${target}`);
  },

  stop() {
    storage?.close();
    storage = undefined;
  },
};

export default sqliteStorage;
