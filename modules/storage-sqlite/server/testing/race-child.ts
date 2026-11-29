/**
 * A second process for the race tests: it opens the same database file and counts a stock down as
 * fast as it can. Started by `sqlite-storage.test.ts` with `fork(..., { execArgv: ['--import', 'tsx'] })`.
 *
 * Arguments: <database file> <record id> <attempts>. It sends `ready` once it is migrated, waits for
 * `go`, and then sends `{ sold }`: how many of its adjustments succeeded.
 */
import { openDatabase } from '../open-database';
import { createSqliteStorage } from '../sqlite-storage';
import { STOCK, type Stock } from './stock';

const [file, id, attempts] = process.argv.slice(2);
if (file === undefined || id === undefined || attempts === undefined || process.send === undefined)
  throw new Error('usage: race-child <file> <id> <attempts>, started with fork()');

const storage = createSqliteStorage(openDatabase(file));
await storage.defineCollection(STOCK);
await storage.migrate();
const stock = storage.collection<Stock>(STOCK.name);

process.once('message', async () => {
  let sold = 0;
  for (let i = 0; i < Number(attempts); i++)
    if ((await stock.adjust(id, 'qty', -1, { min: 0 })).ok) sold++;
  storage.close();
  process.send?.({ sold }, () => process.exit(0));
});
process.send({ ready: true });
