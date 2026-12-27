import { existsSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

/** "mcrs-2026-11-30-2340.db" (local time), the names of `npm run backup` too, so they sort by date. */
export function backupName(date: Date, automatic = false): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `mcrs-${automatic ? 'auto-' : ''}${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.db`;
}

/**
 * Copies the open database into `folder` with SQLite's online backup, while MCRS keeps running.
 * A second copy in the same minute gets "-2", "-3", ... The copy is one self-contained file (no
 * WAL). Resolves with the file name of the copy.
 */
export async function backUpDatabase(
  db: DatabaseSync,
  folder: string,
  now = new Date(),
  automatic = false,
): Promise<string> {
  await mkdir(folder, { recursive: true });
  const base = backupName(now, automatic);
  let name = base;
  for (let n = 2; existsSync(path.join(folder, name)); n++) name = base.replace('.db', `-${n}.db`);
  const target = path.join(folder, name);
  await backup(db, target);
  const copy = new DatabaseSync(target);
  copy.exec('PRAGMA journal_mode = DELETE');
  copy.close();
  return name;
}

/** The names of automatic backups; other files are never deleted. */
const AUTOMATIC = /^mcrs-auto-(\d{4}-\d\d-\d\d-\d{4})(?:-(\d+))?\.db$/;

/** Deletes all but the newest `keep` automatic backups. Resolves with how many were deleted. */
export async function pruneBackups(folder: string, keep: number): Promise<number> {
  const found = (await readdir(folder).catch(() => []))
    .map((name) => ({ name, match: AUTOMATIC.exec(name) }))
    .filter((file) => file.match !== null)
    // newest first: by time, then by the number of a second copy in the same minute
    .sort(
      (a, b) =>
        b.match![1]!.localeCompare(a.match![1]!) ||
        Number(b.match![2] ?? 1) - Number(a.match![2] ?? 1),
    );
  const old = found.slice(Math.max(1, keep));
  for (const file of old) await rm(path.join(folder, file.name), { force: true });
  return old.length;
}
