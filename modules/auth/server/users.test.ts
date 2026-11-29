import { ApiError, type StorageProvider } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { beforeEach, describe, expect, it } from 'vitest';
import { USERS, Users, type NewUser } from './users';

let storage: StorageProvider;
let users: Users;

beforeEach(async () => {
  storage = createMemoryStorage();
  users = new Users(storage, { minPasswordLength: 8 });
  await storage.defineCollection(USERS);
  await storage.migrate();
});

const anna: NewUser = {
  username: 'Anna',
  displayName: 'Anna Huber',
  password: 'correct horse',
  roles: ['admin'],
};

async function apiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError');
}

describe('users', () => {
  it('defines auth_users with the fields of the specification', () => {
    expect(USERS.name).toBe('auth_users');
    expect(USERS.fields).toEqual({
      username: 'string',
      displayName: 'string',
      passwordHash: 'string',
      roles: 'json',
      active: 'boolean',
      tokenVersion: 'number',
      mustChangePassword: 'boolean',
    });
    expect(USERS.unique).toEqual([['username']]);
  });

  it('creates a user with a hashed password and the defaults', async () => {
    const user = await users.create(anna);

    expect(user).toMatchObject({
      username: 'anna',
      displayName: 'Anna Huber',
      roles: ['admin'],
      active: true,
      tokenVersion: 0,
      mustChangePassword: false,
    });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain('correct horse');
    expect(await users.count()).toBe(1);
  });

  it('finds usernames without minding upper and lower case', async () => {
    const { id } = await users.create(anna);

    expect((await users.findByUsername('ANNA'))?.id).toBe(id);
    expect((await users.findByUsername(' anna '))?.id).toBe(id);
    expect(await users.findByUsername('bert')).toBeNull();
  });

  it('refuses a username that differs only in case', async () => {
    await users.create(anna);

    const error = await apiError(users.create({ ...anna, username: 'ANNA' }));

    expect(error.status).toBe(409);
    expect(error.code).toBe('auth.usernameTaken');
    expect(await users.count()).toBe(1);
  });

  it('checks the password of a user', async () => {
    const user = await users.create(anna);

    expect(await users.checkPassword(user, 'correct horse')).toBe(true);
    expect(await users.checkPassword(user, 'wrong horse')).toBe(false);
  });

  it('refuses passwords shorter than the configured minimum', async () => {
    const strict = new Users(storage, { minPasswordLength: 12 });

    const error = await apiError(strict.create({ ...anna, password: 'elevenchars' }));
    expect(error.status).toBe(400);
    expect(error.code).toBe('auth.passwordTooShort');
    expect(error.details).toEqual({ minLength: 12 });

    await expect(strict.create({ ...anna, password: 'twelve chars' })).resolves.toBeDefined();
  });

  it('counts characters, not bytes, and refuses very long passwords', async () => {
    await expect(users.create({ ...anna, password: '😀😀😀😀😀😀😀😀' })).resolves.toBeDefined();
    expect(
      (await apiError(users.create({ ...anna, username: 'bert', password: 'x'.repeat(1025) })))
        .code,
    ).toBe('auth.passwordTooLong');
  });

  it('refuses usernames, display names and roles that break the rules', async () => {
    for (const username of ['ab', 'with space', 'ümlaut', '-dash', 'x'.repeat(33), ''])
      expect((await apiError(users.create({ ...anna, username }))).code).toBe(
        'auth.invalidUsername',
      );
    for (const displayName of ['', '   ', 'x'.repeat(101)])
      expect((await apiError(users.create({ ...anna, displayName }))).code).toBe(
        'auth.invalidDisplayName',
      );
    for (const roles of [[], ['Admin'], ['admin', 'admin'], ['with space']])
      expect((await apiError(users.create({ ...anna, roles }))).code).toBe('auth.invalidRoles');
    expect(await users.count()).toBe(0);
  });

  it('turns a user into the AuthUser of the contract, without the secrets', async () => {
    const user = await users.create({ ...anna, roles: ['admin', 'waiter'] });

    expect(users.toAuthUser(user)).toEqual({
      id: user.id,
      username: 'anna',
      displayName: 'Anna Huber',
      roles: ['admin', 'waiter'],
    });
  });
});
