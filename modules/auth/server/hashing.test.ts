import type { Tx } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentUsers } from './index';
import * as password from './password';
import { startAuth, stopAll } from './testing';

vi.mock('./password', async (original) => {
  const actual = await original<typeof import('./password')>();
  return { ...actual, hashPassword: vi.fn(actual.hashPassword) };
});

afterEach(async () => {
  vi.mocked(password.hashPassword).mockClear();
  await stopAll();
});

/**
 * A server whose storage notes, for every password hash, whether a transaction was running: they
 * run one after another, so a hash inside one would hold up every other change (an order, say).
 */
async function start() {
  const actual = await vi.importActual<typeof import('./password')>('./password');
  const storage = createMemoryStorage();
  let running = 0;
  const transaction = storage.transaction.bind(storage);
  storage.transaction = <R>(work: (tx: Tx) => Promise<R>): Promise<R> =>
    transaction(async (tx) => {
      running++;
      try {
        return await work(tx);
      } finally {
        running--;
      }
    });
  const hashedInTransaction: boolean[] = [];
  vi.mocked(password.hashPassword).mockImplementation(async (...args) => {
    hashedInTransaction.push(running > 0);
    return actual.hashPassword(...args);
  });
  const server = await startAuth({ storage });
  return { ...server, hashedInTransaction };
}

describe('password hashes', () => {
  it('are made outside of transactions: setup, new users, resets and changes', async () => {
    const { call, hashedInTransaction } = await start();
    const setup = await call('POST', '/auth/setup', {
      username: 'anna',
      displayName: 'Anna',
      password: 'correct horse',
    });
    expect(setup.status).toBe(201);
    const login = await call('POST', '/auth/login', {
      username: 'anna',
      password: 'correct horse',
    });
    const cookie = login.headers
      .getSetCookie()
      .find((c) => c.startsWith('mcrs_session='))!
      .split(';')[0]!;
    const anna = (method: string, route: string, body?: unknown) =>
      call(method, route, body, { cookie });

    const created = await anna('POST', '/auth/users', {
      username: 'bert',
      displayName: 'Bert',
      password: 'battery staple',
      roles: ['waiter'],
    });
    expect(created.status).toBe(201);
    const reset = await anna('POST', `/auth/users/${created.body.user.id}/reset-password`, {
      password: 'temporary pass',
      adminPassword: 'correct horse',
    });
    expect(reset.status).toBe(200);
    const changed = await anna('POST', '/auth/change-password', {
      currentPassword: 'correct horse',
      newPassword: 'a new password',
    });
    expect(changed.status).toBe(200);

    // Setup, new user, reset, change: four hashes, none of them inside a transaction.
    expect(hashedInTransaction).toEqual([false, false, false, false]);
  });

  it('are not made for a setup once a user exists', async () => {
    const { call } = await start();
    await currentUsers().create({
      username: 'anna',
      displayName: 'Anna',
      password: 'correct horse',
      roles: ['admin'],
    });
    vi.mocked(password.hashPassword).mockClear();

    const again = await call('POST', '/auth/setup', {
      username: 'mallory',
      displayName: 'Mallory',
      password: 'x'.repeat(1024),
    });

    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('auth.setupDone');
    expect(password.hashPassword).not.toHaveBeenCalled();
  });
});
