import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, it } from 'node:test';
import { backUp, backupName, databaseOf } from './backup.mjs';

const folders = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function folder() {
  const dir = await mkdtemp(path.join(tmpdir(), 'mcrs-backup-'));
  folders.push(dir);
  return dir;
}

describe('backup', () => {
  it('finds the database of a config, with the defaults', async () => {
    const dir = await folder();
    const config = path.join(dir, 'mcrs.config.json');
    await writeFile(config, JSON.stringify({ modules: [{ id: 'storage-sqlite', path: 'x' }] }));
    assert.equal(await databaseOf(config), path.join(dir, 'data', 'mcrs.db'));
    await writeFile(
      config,
      JSON.stringify({
        dataDir: 'var',
        modules: [{ id: 'storage-sqlite', path: 'x', config: { file: 'shop.db' } }],
      }),
    );
    assert.equal(await databaseOf(config), path.join(dir, 'var', 'shop.db'));
  });

  it('copies a database that is open and in use, and keeps only the newest copies', async () => {
    const dir = await folder();
    const file = path.join(dir, 'mcrs.db');
    const live = new DatabaseSync(file);
    live.exec('PRAGMA journal_mode = WAL');
    live.exec('CREATE TABLE t (v TEXT)');
    live.exec("INSERT INTO t VALUES ('kept')"); // still in the WAL file, the server keeps it open
    const out = path.join(dir, 'backups');

    const first = await backUp(file, out, { now: new Date(2026, 10, 30, 14, 15) });
    assert.equal(path.basename(first), 'mcrs-2026-11-30-1415.db');
    const copy = new DatabaseSync(first, { readOnly: true });
    assert.deepEqual(
      copy
        .prepare('SELECT v FROM t')
        .all()
        .map((row) => row.v),
      ['kept'],
    );
    copy.close();

    const second = await backUp(file, out, { now: new Date(2026, 10, 30, 14, 15) });
    assert.equal(path.basename(second), 'mcrs-2026-11-30-1415-2.db'); // same minute
    await new Promise((resolve) => setTimeout(resolve, 20));
    await backUp(file, out, { now: new Date(2026, 11, 1, 9, 0), keep: 2 });
    live.close();
    // The oldest copy went; no -wal or -shm files next to the copies.
    assert.deepEqual((await readdir(out)).sort(), [
      'mcrs-2026-11-30-1415-2.db',
      'mcrs-2026-12-01-0900.db',
    ]);
  });

  it('names copies so they sort by date', () => {
    assert.equal(backupName(new Date(2026, 0, 5, 7, 3)), 'mcrs-2026-01-05-0703.db');
  });
});
