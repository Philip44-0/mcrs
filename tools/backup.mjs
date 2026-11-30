#!/usr/bin/env node
/**
 * Backs up the MCRS database (docs/deployment.md): a consistent copy of the SQLite file, also while
 * the server runs (SQLite's online backup, `node:sqlite` `backup()`). Everything is in it: menu,
 * tables, users, settings, bills and logs.
 *
 * Usage: node tools/backup.mjs [--config <file>] [--to <folder>] [--keep <n>]
 *   --to    where the copies go (default: backups/ next to mcrs.config.json)
 *   --keep  keep only the newest n copies in that folder (default: keep all)
 *
 * Restore: stop MCRS, replace <dataDir>/mcrs.db with the copy, delete mcrs.db-wal and mcrs.db-shm
 * next to it if they exist, start MCRS.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The database file of a config: `<dataDir>/<storage-sqlite file>` (defaults `./data`, `mcrs.db`). */
export async function databaseOf(configFile) {
  const config = JSON.parse(await readFile(configFile, 'utf8'));
  const storage = (config.modules ?? []).find((entry) => entry.id === 'storage-sqlite');
  if (storage === undefined) throw new Error('the config has no storage-sqlite module');
  const name = storage.config?.file ?? 'mcrs.db';
  if (name === ':memory:')
    throw new Error('the database is kept in memory only: nothing to back up');
  return path.resolve(path.dirname(configFile), config.dataDir ?? './data', name);
}

/** "mcrs-2026-11-30-1415.db" (local time), so the names sort by date. */
export function backupName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `mcrs-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.db`;
}

/** Copies `database` into `folder`, removes all but the newest `keep` copies; returns the new file. */
export async function backUp(database, folder, { keep, now = new Date() } = {}) {
  if (!existsSync(database)) throw new Error(`there is no database at ${database}`);
  await mkdir(folder, { recursive: true });
  let target = path.join(folder, backupName(now));
  for (let n = 2; existsSync(target); n++)
    target = path.join(folder, backupName(now).replace('.db', `-${n}.db`));
  const source = new DatabaseSync(database, { readOnly: true });
  try {
    await backup(source, target);
  } finally {
    source.close();
  }
  // One self-contained file: without WAL, opening the copy creates no -wal/-shm files next to it.
  const copy = new DatabaseSync(target);
  copy.exec('PRAGMA journal_mode = DELETE');
  copy.close();
  if (keep !== undefined) {
    const copies = [];
    for (const name of await readdir(folder))
      if (/^mcrs-\d{4}-.*\.db$/.test(name))
        copies.push({ name, time: (await stat(path.join(folder, name))).mtimeMs });
    copies.sort((a, b) => a.time - b.time || a.name.localeCompare(b.name));
    for (const old of copies.slice(0, Math.max(0, copies.length - keep)))
      await rm(path.join(folder, old.name), { force: true });
  }
  return target;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argument = (name) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? undefined : process.argv[index + 1];
  };
  try {
    const configFile = path.resolve(
      argument('--config') ?? process.env.MCRS_CONFIG ?? path.join(REPO_ROOT, 'mcrs.config.json'),
    );
    const folder = path.resolve(argument('--to') ?? path.join(path.dirname(configFile), 'backups'));
    const keepText = argument('--keep');
    const keep = keepText === undefined ? undefined : Number.parseInt(keepText, 10);
    if (keep !== undefined && !(keep > 0)) throw new Error('--keep needs a number from 1');
    const file = await backUp(await databaseOf(configFile), folder, { keep });
    console.log(`backup: ${file}`);
  } catch (error) {
    console.error(`backup: ${error.message}`);
    process.exit(1);
  }
}
