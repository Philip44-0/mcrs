import { argon2, randomBytes, timingSafeEqual, type Argon2Parameters } from 'node:crypto';

/**
 * Password hashing with argon2id from `node:crypto` (Node.js 24.7 and later), so nothing native has to
 * be installed or built. Hashes are stored in the PHC string format that other argon2 libraries use
 * too: `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>` (salt and hash in base64 without padding).
 */

/** How expensive one hash is. */
export interface HashCost {
  /** Memory in KiB. */
  memory: number;
  /** Passes over the memory. */
  passes: number;
  parallelism: number;
}

/** The minimum that OWASP recommends for argon2id: 19 MiB, 2 passes, 1 lane (about 25 ms). */
export const DEFAULT_COST: HashCost = { memory: 19456, passes: 2, parallelism: 1 };

const SALT_BYTES = 16;
const HASH_BYTES = 32;
const VERSION = 19; // 0x13, the current version of argon2

/** Limits for stored parameters, so that a damaged hash cannot make the server use gigabytes. */
const LIMITS = { memory: [1024, 1024 * 1024], passes: [1, 10], parallelism: [1, 16] } as const;

function derive(password: string, salt: Buffer, cost: HashCost, length: number): Promise<Buffer> {
  const parameters: Argon2Parameters = {
    message: password,
    nonce: salt,
    memory: cost.memory,
    passes: cost.passes,
    parallelism: cost.parallelism,
    tagLength: length,
  };
  return new Promise((resolve, reject) =>
    argon2('argon2id', parameters, (error, key) => (error ? reject(error) : resolve(key))),
  );
}

const encode = (bytes: Buffer): string => bytes.toString('base64').replace(/=+$/, '');

/** Hashes a password with a new random salt. */
export async function hashPassword(
  password: string,
  cost: HashCost = DEFAULT_COST,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, cost, HASH_BYTES);
  return `$argon2id$v=${VERSION}$m=${cost.memory},t=${cost.passes},p=${cost.parallelism}$${encode(salt)}$${encode(hash)}`;
}

const PHC = /^\$argon2id\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

/** The parts of a stored hash, or null when it is not an argon2id hash this code can check. */
function parse(stored: string): { cost: HashCost; salt: Buffer; hash: Buffer } | null {
  const match = PHC.exec(stored);
  if (match === null || Number(match[1]) !== VERSION) return null;
  const cost: HashCost = {
    memory: Number(match[2]),
    passes: Number(match[3]),
    parallelism: Number(match[4]),
  };
  for (const key of ['memory', 'passes', 'parallelism'] as const) {
    const [min, max] = LIMITS[key];
    if (cost[key] < min || cost[key] > max) return null;
  }
  const salt = Buffer.from(match[5]!, 'base64');
  const hash = Buffer.from(match[6]!, 'base64');
  if (salt.length < 8 || hash.length < 16) return null;
  return { cost, salt, hash };
}

/**
 * Whether the password matches the stored hash. Uses the parameters stored in the hash, so hashes made
 * with an older cost keep working. A hash that cannot be read counts as a wrong password.
 */
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  const parts = parse(stored);
  if (parts === null) return false;
  const candidate = await derive(password, parts.salt, parts.cost, parts.hash.length);
  return timingSafeEqual(candidate, parts.hash);
}
