# storage-sqlite

The default storage module: provides the capability `storage@1` (see `packages/shared/src/storage.ts`)
with a SQLite database, using the `node:sqlite` module that is built into Node.js. Nothing has to be
installed for it.

## Configuration

```json
{ "id": "storage-sqlite", "path": "modules/storage-sqlite", "config": { "file": "mcrs.db" } }
```

- `file`: the name of the database file inside the data directory (`data/` next to `mcrs.config.json`
  by default). Only a plain file name is allowed. `:memory:` gives a database that is not kept.

## How the data is stored

- One table per collection, named like the collection. Booleans are stored as 0 and 1, `json` fields as
  text. The table `_mcrs_collections` remembers which version of which collection the file contains.
- Unique groups are checked by this module and also protected by unique indexes that only count active
  records (`WHERE "deletedAt" IS NULL`).
- The database runs in WAL mode (`mcrs.db`, `mcrs.db-wal` and `mcrs.db-shm` belong together; back up all
  three, or stop the server first).
- To look inside: `sqlite3 data/mcrs.db` and `.tables`, or any SQLite viewer. Do not change data by hand
  while the server runs.

## Migrations

When a module raises the `schemaVersion` of a collection, the server brings the stored data up to the
new version at startup, before any module starts:

1. Every collection is checked first. If one cannot be upgraded, the server does not start and
   nothing is changed. All problems are reported together:
   - a step `migrations[N]` is missing for a version above the stored one,
   - the database is newer than the code,
   - the definition changed but the `schemaVersion` stayed the same,
   - a field keeps its name but changes its type (add a field with a new name and copy the values
     over in a migration),
   - a field comes back that an earlier version dropped (its old values are still in the table).
2. Each upgrade runs in one transaction: new fields become new columns (empty for existing records),
   then `migrations[N]` runs for every version above the stored one, in order, then the indexes of
   the new version are built. If a step throws, the whole upgrade is undone and the collection stays
   at its stored version.

Inside a migration, pass its `tx` to every operation. Without it, operations throw
`StorageError('invalid-collection')`, because the storage is not migrated yet.

Dropped fields keep their column and their values: the storage never throws data away on its own.

## Backups (`backup@1`)

For a file database the module also provides `backup@1`: `backUp()` copies the database with
SQLite's online backup while MCRS keeps running, into `backups/` next to the data folder (with the
default setup the same folder as `npm run backup`). The copies are called `mcrs-YYYY-MM-DD-HHMM.db`
(`-2`, `-3`, ... within the same minute) and are one self-contained file each. Closing the till
uses it. A database in memory gets no `backup@1`.

Automatic backups (the till's daily one) are named `mcrs-auto-…`; `prune(keep)` deletes only old
ones of these.

## Limits

- Several processes may open the same database file: every change outside a transaction takes the
  write lock first (`BEGIN IMMEDIATE`), so no two of them sell the last portion. A process waits up to
  5 seconds for the lock (`busy_timeout`), and its event loop is blocked while it waits.
- `node:sqlite` is still marked experimental in Node.js, so Node prints a warning when the server starts.

## Tests

`npm test -w @mcrs/module-storage-sqlite` runs the storage conformance suite from `@mcrs/shared`
(the same tests every storage module has to pass) and a few tests for what is special about SQLite.
