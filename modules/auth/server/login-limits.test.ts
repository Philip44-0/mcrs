import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentUsers } from './index';
import * as password from './password';
import { startAuth, stopAll, type StartOptions } from './testing';

vi.mock('./password', async (original) => {
  const actual = await original<typeof import('./password')>();
  return { ...actual, verifyPassword: vi.fn(actual.verifyPassword) };
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.mocked(password.verifyPassword).mockClear();
  await stopAll();
});

async function start(config: Record<string, unknown> = {}) {
  const options: StartOptions = {
    config: {
      loginAttemptsPerUser: 3,
      loginAttemptsPerIp: 6,
      loginWindowMinutes: 15,
      loginLockoutMinutes: 10,
      ...config,
    },
  };
  const server = await startAuth(options);
  await currentUsers().create({
    username: 'anna',
    displayName: 'Anna',
    password: 'correct horse',
    roles: ['admin'],
  });
  const login = (username: string, secret: string) =>
    server.call('POST', '/auth/login', { username, password: secret });
  return { ...server, login };
}

describe('login limits', () => {
  it('locks a username after the allowed failures, even for the right password', async () => {
    const { login } = await start();
    for (let i = 0; i < 3; i++) expect((await login('anna', 'wrong')).status).toBe(401);

    const locked = await login('anna', 'correct horse');

    expect(locked.status).toBe(429);
    expect(locked.body.error).toMatchObject({
      code: 'auth.tooManyAttempts',
      message: 'Too many failed logins. Please wait and try again.',
      details: { retryAfterSeconds: 600 },
    });
    expect(locked.headers.get('retry-after')).toBe('600');
    expect(locked.headers.getSetCookie()).toEqual([]);
  });

  it('locks unknown usernames the same way, so a lockout does not reveal users', async () => {
    const { login } = await start();
    for (let i = 0; i < 3; i++) await login('nobody', 'wrong');

    expect((await login('nobody', 'wrong')).body.error.code).toBe('auth.tooManyAttempts');
  });

  it('locks an address that tries many usernames', async () => {
    const { login } = await start();
    for (let i = 0; i < 6; i++) await login(`guess${i}`, 'wrong');

    expect((await login('anna', 'correct horse')).status).toBe(429);
  });

  it('lets only as many parallel guesses through as the limit allows', async () => {
    const { login } = await start();

    const answers = await Promise.all(Array.from({ length: 10 }, () => login('anna', 'wrong')));

    expect(answers.filter((answer) => answer.status === 401)).toHaveLength(3);
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(7);
  });

  it('lets the user in again once the lockout expired', async () => {
    const { login } = await start();
    for (let i = 0; i < 3; i++) await login('anna', 'wrong');
    expect((await login('anna', 'correct horse')).status).toBe(429);

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000 + 1000);

    expect((await login('anna', 'correct horse')).status).toBe(200);
  });

  it('does not hash at all while locked, and starts counting anew after a success', async () => {
    const { login } = await start();
    await login('anna', 'wrong');
    await login('anna', 'wrong');
    expect((await login('anna', 'correct horse')).status).toBe(200);
    await login('anna', 'wrong');
    await login('anna', 'wrong');
    expect((await login('anna', 'correct horse')).status).toBe(200); // 2 failures since the success

    for (let i = 0; i < 3; i++) await login('anna', 'wrong');
    vi.mocked(password.verifyPassword).mockClear();
    await login('anna', 'correct horse');
    expect(password.verifyPassword).not.toHaveBeenCalled();
  });

  it('checks a dummy hash for unknown users, so timing does not reveal them', async () => {
    const { login } = await start();

    vi.mocked(password.verifyPassword).mockClear();
    const answer = await login('nobody', 'correct horse');

    expect(answer.status).toBe(401);
    expect(password.verifyPassword).toHaveBeenCalledTimes(1);
    expect(vi.mocked(password.verifyPassword).mock.calls[0]![0]).toMatch(/^\$argon2id\$/);
  });

  it('can be configured', async () => {
    const { login } = await start({ loginAttemptsPerUser: 1, loginLockoutMinutes: 1 });

    await login('anna', 'wrong');
    const locked = await login('anna', 'correct horse');

    expect(locked.status).toBe(429);
    expect(locked.body.error.details).toEqual({ retryAfterSeconds: 60 });
  });
});
