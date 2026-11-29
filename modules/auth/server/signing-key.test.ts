import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSigningKey } from './signing-key';
import { stopAll, tempDir } from './testing';

afterEach(stopAll);

describe('the signing key', () => {
  it('is made on first start: 256 random bits in dataDir/secrets', async () => {
    const dataDir = await tempDir();

    const key = loadSigningKey(dataDir);

    expect(key).toHaveLength(32);
    const file = path.join(dataDir, 'secrets', 'auth-session.key');
    expect(Buffer.from((await readFile(file, 'utf8')).trim(), 'hex')).toEqual(key);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it('is read again on the next start, so sessions survive a restart', async () => {
    const dataDir = await tempDir();

    expect(loadSigningKey(dataDir)).toEqual(loadSigningKey(dataDir));
  });

  it('is different for every installation', async () => {
    expect(loadSigningKey(await tempDir())).not.toEqual(loadSigningKey(await tempDir()));
  });

  it('refuses a damaged key file instead of replacing it', async () => {
    const dataDir = await tempDir();
    loadSigningKey(dataDir);
    await writeFile(path.join(dataDir, 'secrets', 'auth-session.key'), 'too short');

    expect(() => loadSigningKey(dataDir)).toThrow(/auth-session\.key/);
  });
});
