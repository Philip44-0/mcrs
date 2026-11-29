import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Session tokens: JSON Web Tokens signed with HMAC-SHA-256 (HS256), made with `node:crypto` so that no
 * JWT package is needed. Only HS256 is accepted: a token that names another algorithm (or "none") is
 * refused before anything else is looked at.
 */

export interface SessionClaims {
  /** The user's id. */
  sub: string;
  /** The user's roles when the token was made (the server checks the current ones). */
  roles: string[];
  /** The user's tokenVersion when the token was made. */
  tv: number;
  /** Issued at, in seconds since 1970. */
  iat: number;
  /** Expires at, in seconds since 1970. */
  exp: number;
}

const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

const signature = (input: string, key: Buffer): Buffer =>
  createHmac('sha256', key).update(input).digest();

export function signToken(claims: SessionClaims, key: Buffer): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const input = `${HEADER}.${payload}`;
  return `${input}.${signature(input, key).toString('base64url')}`;
}

/** The claims of a token that is well-formed, signed with the key and not expired at `now`; else null. */
export function verifyToken(token: string, key: Buffer, now: number): SessionClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, given] = parts as [string, string, string];
  if (header !== HEADER) return null; // HS256 and nothing else

  const expected = signature(`${header}.${payload}`, key);
  const actual = Buffer.from(given, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!isClaims(claims) || claims.exp <= now) return null;
  return claims;
}

function isClaims(value: unknown): value is SessionClaims {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const claims = value as Record<string, unknown>;
  return (
    typeof claims.sub === 'string' &&
    Array.isArray(claims.roles) &&
    claims.roles.every((role) => typeof role === 'string') &&
    Number.isInteger(claims.tv) &&
    Number.isInteger(claims.iat) &&
    Number.isInteger(claims.exp)
  );
}
