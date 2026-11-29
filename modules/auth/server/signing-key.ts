import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const KEY_BYTES = 32; // 256 bits

/**
 * The key that signs the session tokens: `dataDir/secrets/auth-session.key`, 256 random bits written as
 * hex. It is made on the first start and read on every later one, so sessions survive a restart.
 * Deleting the file logs everybody out. A damaged file is refused, not replaced.
 */
export function loadSigningKey(dataDir: string): Buffer {
  const folder = path.join(dataDir, 'secrets');
  const file = path.join(folder, 'auth-session.key');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  try {
    // "wx": only when the file does not exist, so two processes cannot overwrite each other's key.
    writeFileSync(file, `${randomBytes(KEY_BYTES).toString('hex')}\n`, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }

  const text = readFileSync(file, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(text))
    throw new Error(
      `${file} is not a valid key (64 hex digits). Delete it to make a new one; everybody is then logged out.`,
    );
  return Buffer.from(text, 'hex');
}
