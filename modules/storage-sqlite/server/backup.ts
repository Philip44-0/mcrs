import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';

/** "mcrs-2026-11-30-2340.db" (local time), the names of `npm run backup` too, so they sort by date. */
export function backupName(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `mcrs-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.db`;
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
): Promise<string> {
  await mkdir(folder, { recursive: true });
  let name = backupName(now);
  for (let n = 2; existsSync(path.join(folder, name)); n++)
    name = backupName(now).replace('.db', `-${n}.db`);
  const target = path.join(folder, name);
  await backup(db, target);
  const copy = new DatabaseSync(target);
  copy.exec('PRAGMA journal_mode = DELETE');
  copy.close();
  return name;
}
