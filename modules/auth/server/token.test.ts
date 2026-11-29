import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signToken, verifyToken, type SessionClaims } from './token';

const key = randomBytes(32);
const claims: SessionClaims = { sub: 'u1', roles: ['admin'], tv: 0, iat: 1000, exp: 1000 + 3600 };

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const sign = (input: string, secret = key) =>
  createHmac('sha256', secret).update(input).digest('base64url');

describe('session tokens (JWT, HS256)', () => {
  it('is a standard JWT with the HS256 header and the claims', () => {
    const token = signToken(claims, key);
    const [header, payload, signature] = token.split('.');

    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({
      alg: 'HS256',
      typ: 'JWT',
    });
    expect(JSON.parse(Buffer.from(payload!, 'base64url').toString())).toEqual(claims);
    expect(signature).toBe(sign(`${header}.${payload}`));
  });

  it('accepts its own tokens until they expire', () => {
    const token = signToken(claims, key);

    expect(verifyToken(token, key, 1000)).toEqual(claims);
    expect(verifyToken(token, key, 4599)).toEqual(claims);
    expect(verifyToken(token, key, 4600)).toBeNull();
  });

  it('refuses tokens with another key, a changed payload or another algorithm', () => {
    const token = signToken(claims, key);
    const [header, , signature] = token.split('.');
    const forged = b64({ ...claims, roles: ['admin', 'boss'] });
    const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.`;
    const otherAlg = `${b64({ alg: 'HS512', typ: 'JWT' })}.${b64(claims)}`;

    expect(verifyToken(token, randomBytes(32), 1000)).toBeNull();
    expect(verifyToken(`${header}.${forged}.${signature}`, key, 1000)).toBeNull();
    expect(verifyToken(none, key, 1000)).toBeNull();
    expect(verifyToken(`${otherAlg}.${sign(otherAlg)}`, key, 1000)).toBeNull();
  });

  it('refuses anything that is not a well-formed token', () => {
    const header = b64({ alg: 'HS256', typ: 'JWT' });
    const signed = (payload: string) => `${header}.${payload}.${sign(`${header}.${payload}`)}`;

    for (const token of [
      '',
      'a.b',
      'a.b.c.d',
      signed('not-json'),
      signed(b64([1, 2])),
      signed(b64({ ...claims, sub: 42 })),
      signed(b64({ ...claims, roles: 'admin' })),
      signed(b64({ ...claims, tv: '0' })),
      signed(b64({ ...claims, exp: undefined })),
      signed(b64({ ...claims, iat: 'yesterday' })),
    ])
      expect(verifyToken(token, key, 1000)).toBeNull();
  });
});
