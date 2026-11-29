import { afterEach, describe, expect, it } from 'vitest';
import { currentUsers } from './index';
import { loadSigningKey } from './signing-key';
import { startAuth, stopAll, type StartOptions } from './testing';
import { signToken, verifyToken, type SessionClaims } from './token';
import type { UserRecord } from './users';

afterEach(stopAll);

const HOURS_12 = 12 * 60 * 60;

/** A server with the users anna (admin, waiter) and bert (waiter), and a route only admins reach. */
async function start(options: StartOptions = {}) {
  const server = await startAuth({
    ...options,
    routes: (add) =>
      add({
        method: 'GET',
        path: '/admin-only',
        access: { roles: ['admin'] },
        handler: (_request, response) => response.json({ user: response.locals.user }),
      }),
  });
  const users = currentUsers();
  const anna = await users.create({
    username: 'anna',
    displayName: 'Anna',
    password: 'correct horse',
    roles: ['admin', 'waiter'],
  });
  const bert = await users.create({
    username: 'bert',
    displayName: 'Bert',
    password: 'battery staple',
    roles: ['waiter'],
    mustChangePassword: true,
  });
  const key = loadSigningKey(server.dataDir);
  const login = (username: string, password: string) =>
    server.call('POST', '/auth/login', { username, password });
  const change = (id: string, patch: Partial<UserRecord>) =>
    server.storage.collection<UserRecord>('auth_users').update(id, patch);
  return { ...server, anna, bert, key, login, change };
}

/** The value of mcrs_session in a Set-Cookie header, and the header itself. */
function sessionCookie(headers: Headers): { token: string; header: string } | null {
  const header = headers.getSetCookie().find((cookie) => cookie.startsWith('mcrs_session='));
  if (header === undefined) return null;
  return { token: header.slice('mcrs_session='.length).split(';')[0]!, header };
}

const withSession = (token: string) => ({ cookie: `other=1; mcrs_session=${token}` });
const now = () => Math.floor(Date.now() / 1000);

describe('login', () => {
  it('sets the session cookie and answers with the user', async () => {
    const { login, anna } = await start();

    const answer = await login('ANNA', 'correct horse');

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({
      user: { id: anna.id, username: 'anna', displayName: 'Anna', roles: ['admin', 'waiter'] },
      mustChangePassword: false,
    });
    const cookie = sessionCookie(answer.headers)!;
    expect(cookie.header).toMatch(/; Max-Age=43200;/);
    expect(cookie.header).toMatch(/; Path=\//);
    expect(cookie.header).toMatch(/; HttpOnly/);
    expect(cookie.header).toMatch(/; SameSite=Lax/);
    expect(cookie.header).not.toMatch(/Secure/); // secureCookie "auto" over plain HTTP
  });

  it('puts sub, roles, tv, iat and exp into a JWT signed with the key', async () => {
    const { login, anna, key } = await start();

    const { token } = sessionCookie((await login('anna', 'correct horse')).headers)!;

    const claims = verifyToken(token, key, now())!;
    expect(claims).toEqual({
      sub: anna.id,
      roles: ['admin', 'waiter'],
      tv: 0,
      iat: expect.any(Number),
      exp: claims.iat + HOURS_12,
    });
    expect(Math.abs(claims.iat - now())).toBeLessThan(5);
  });

  it('tells the client when the password has to be changed', async () => {
    const { login } = await start();

    expect((await login('bert', 'battery staple')).body.mustChangePassword).toBe(true);
  });

  it('gives the same answer for a wrong password, an unknown user and an inactive user', async () => {
    const { login, change, bert } = await start();
    await change(bert.id, { active: false });

    const answers = await Promise.all([
      login('anna', 'wrong horse'),
      login('nobody', 'correct horse'),
      login('bert', 'battery staple'),
    ]);

    for (const answer of answers) {
      expect(answer.status).toBe(401);
      expect(answer.body.error).toMatchObject({
        code: 'auth.invalidCredentials',
        message: 'The username or the password is wrong.',
      });
      expect(sessionCookie(answer.headers)).toBeNull();
    }
  });

  it('needs the CSRF token, so another website cannot log a browser in', async () => {
    const { call } = await start();
    const body = { username: 'anna', password: 'correct horse' };

    const missing = await call('POST', '/auth/login', body, { 'x-csrf-token': '' });
    const wrong = await call('POST', '/auth/login', body, {
      cookie: `mcrs_csrf=${'a'.repeat(43)}`,
      'x-csrf-token': 'b'.repeat(43),
    });

    for (const answer of [missing, wrong]) {
      expect(answer.status).toBe(403);
      expect(answer.body.error.code).toBe('csrf.badToken');
      expect(sessionCookie(answer.headers)).toBeNull();
    }
  });

  it('refuses a body without username and password as text', async () => {
    const { call } = await start();

    for (const body of [null, {}, { username: 'anna' }, { username: 'anna', password: 1 }])
      expect((await call('POST', '/auth/login', body)).status).toBe(400);
  });
});

describe('the session', () => {
  it('lets the user through to routes that need it, and /me reports the user', async () => {
    const { login, call, anna } = await start();
    const { token } = sessionCookie((await login('anna', 'correct horse')).headers)!;

    const me = await call('GET', '/auth/me', undefined, withSession(token));
    expect(me.status).toBe(200);
    expect(me.body).toEqual({
      user: { id: anna.id, username: 'anna', displayName: 'Anna', roles: ['admin', 'waiter'] },
      mustChangePassword: false,
    });
    expect((await call('GET', '/test/admin-only', undefined, withSession(token))).status).toBe(200);
  });

  it('needs a cookie: without one, /me answers 401 auth.required', async () => {
    const { call } = await start();

    const me = await call('GET', '/auth/me');

    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('auth.required');
  });

  it('checks the roles from the database, not the ones in the token', async () => {
    const { login, call, change, anna } = await start();
    const { token } = sessionCookie((await login('anna', 'correct horse')).headers)!;

    await change(anna.id, { roles: ['waiter'] });

    expect((await call('GET', '/test/admin-only', undefined, withSession(token))).status).toBe(403);
  });

  it('ends when the user is deactivated or removed', async () => {
    const { login, call, change, storage, anna, bert } = await start();
    const annaToken = sessionCookie((await login('anna', 'correct horse')).headers)!.token;
    const bertToken = sessionCookie((await login('bert', 'battery staple')).headers)!.token;

    await change(anna.id, { active: false });
    await storage.collection('auth_users').remove(bert.id);

    expect((await call('GET', '/auth/me', undefined, withSession(annaToken))).status).toBe(401);
    expect((await call('GET', '/auth/me', undefined, withSession(bertToken))).status).toBe(401);
  });

  it('ends everywhere when the tokenVersion is raised', async () => {
    const { login, call, change, anna } = await start();
    const first = sessionCookie((await login('anna', 'correct horse')).headers)!.token;
    const second = sessionCookie((await login('anna', 'correct horse')).headers)!.token;

    await change(anna.id, { tokenVersion: 1 });

    for (const token of [first, second])
      expect((await call('GET', '/auth/me', undefined, withSession(token))).status).toBe(401);
    const third = sessionCookie((await login('anna', 'correct horse')).headers)!.token;
    expect((await call('GET', '/auth/me', undefined, withSession(third))).status).toBe(200);
  });

  it('refuses an expired, a forged and a garbled token', async () => {
    const { call, anna, key } = await start();
    const claims: SessionClaims = {
      sub: anna.id,
      roles: ['admin'],
      tv: 0,
      iat: now() - HOURS_12 - 10,
      exp: now() - 10,
    };
    const expired = signToken(claims, key);
    const forged = signToken({ ...claims, iat: now(), exp: now() + 100 }, Buffer.alloc(32, 1));

    for (const token of [expired, forged, 'garbage', ''])
      expect((await call('GET', '/auth/me', undefined, withSession(token))).status).toBe(401);
  });

  it('slides: after half of its lifetime, a request gets a fresh cookie', async () => {
    const { call, anna, key } = await start();
    const old = signToken(
      { sub: anna.id, roles: ['admin'], tv: 0, iat: now() - 7 * 3600, exp: now() + 5 * 3600 },
      key,
    );
    const fresh = signToken(
      { sub: anna.id, roles: ['admin'], tv: 0, iat: now() - 60, exp: now() + HOURS_12 - 60 },
      key,
    );

    const refreshed = await call('GET', '/auth/me', undefined, withSession(old));
    expect(refreshed.status).toBe(200);
    const renewed = verifyToken(sessionCookie(refreshed.headers)!.token, key, now())!;
    expect(renewed.exp).toBeGreaterThanOrEqual(now() + HOURS_12 - 5);
    expect(renewed.roles).toEqual(['admin', 'waiter']); // brought up to date

    const kept = await call('GET', '/auth/me', undefined, withSession(fresh));
    expect(kept.status).toBe(200);
    expect(sessionCookie(kept.headers)).toBeNull();
  });
});

describe('logout', () => {
  it('removes the cookie', async () => {
    const { login, call } = await start();
    const { token } = sessionCookie((await login('anna', 'correct horse')).headers)!;

    const answer = await call('POST', '/auth/logout', undefined, withSession(token));

    expect(answer.status).toBe(204);
    const cleared = sessionCookie(answer.headers)!;
    expect(cleared.token).toBe('');
    expect(cleared.header).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cleared.header).toMatch(/; HttpOnly/);
  });

  it('works without a session too', async () => {
    const { call } = await start();

    expect((await call('POST', '/auth/logout')).status).toBe(204);
  });
});

describe('configuration', () => {
  it('marks the cookie Secure when secureCookie is true, and never when it is false', async () => {
    const secure = await start({ config: { secureCookie: true } });
    expect(sessionCookie((await secure.login('anna', 'correct horse')).headers)!.header).toMatch(
      /; Secure/,
    );
    await stopAll();

    const plain = await start({ config: { secureCookie: false } });
    expect(sessionCookie((await plain.login('anna', 'correct horse')).headers)!.header).not.toMatch(
      /Secure/,
    );
  });

  it('uses sessionHours for the lifetime', async () => {
    const { login, key } = await start({ config: { sessionHours: 2 } });

    const answer = await login('anna', 'correct horse');

    const { header, token } = sessionCookie(answer.headers)!;
    expect(header).toMatch(/; Max-Age=7200;/);
    const claims = verifyToken(token, key, now())!;
    expect(claims.exp - claims.iat).toBe(7200);
  });
});
