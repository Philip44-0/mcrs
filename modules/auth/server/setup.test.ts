import { afterEach, describe, expect, it } from 'vitest';
import { currentUsers } from './index';
import { startAuth, stopAll } from './testing';

afterEach(stopAll);

async function start() {
  const { call } = await startAuth();
  const status = async () => {
    const { status, body } = await call('GET', '/auth/setup-status');
    return { status, body };
  };
  const setup = async (body: unknown) => {
    const { status, body: answer } = await call('POST', '/auth/setup', body);
    return { status, body: answer };
  };
  return { status, setup };
}

const firstAdmin = { username: 'Anna', displayName: 'Anna Huber', password: 'correct horse' };

describe('first-run setup', () => {
  it('says that setup is needed while there is no user', async () => {
    const { status } = await start();

    expect(await status()).toEqual({ status: 200, body: { needed: true } });
  });

  it('creates the first admin, and then says that setup is done', async () => {
    const { status, setup } = await start();

    const created = await setup(firstAdmin);

    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      user: {
        id: expect.any(String),
        username: 'anna',
        displayName: 'Anna Huber',
        roles: ['admin'],
      },
    });
    expect(JSON.stringify(created.body)).not.toContain('correct horse');
    expect(JSON.stringify(created.body)).not.toContain('argon2');
    expect(await status()).toEqual({ status: 200, body: { needed: false } });

    const user = await currentUsers().findByUsername('anna');
    expect(user).toMatchObject({ roles: ['admin'], active: true, mustChangePassword: false });
    expect(await currentUsers().checkPassword(user!, 'correct horse')).toBe(true);
  });

  it('answers with an error once a user exists, and changes nothing', async () => {
    const { setup } = await start();
    await setup(firstAdmin);

    const second = await setup({ ...firstAdmin, username: 'mallory' });

    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('auth.setupDone');
    expect(await currentUsers().count()).toBe(1);
    expect(await currentUsers().findByUsername('mallory')).toBeNull();
  });

  it('creates exactly one admin when two setups arrive at the same time', async () => {
    const { setup } = await start();

    const answers = await Promise.all([
      setup(firstAdmin),
      setup({ ...firstAdmin, username: 'bert', displayName: 'Bert' }),
    ]);

    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409]);
    expect(await currentUsers().count()).toBe(1);
  });

  it('checks the input with the rules for users, and stays open after a refusal', async () => {
    const { status, setup } = await start();

    expect((await setup({ ...firstAdmin, password: 'short' })).body.error.code).toBe(
      'auth.passwordTooShort',
    );
    expect((await setup({ ...firstAdmin, username: 'a b' })).body.error.code).toBe(
      'auth.invalidUsername',
    );
    for (const body of [null, [], 'text', { username: 'anna' }, { ...firstAdmin, password: 42 }]) {
      const answer = await setup(body);
      expect(answer.status).toBe(400);
    }
    expect(await status()).toEqual({ status: 200, body: { needed: true } });
  });

  it('only takes the fields it knows: the first user is always an admin', async () => {
    const { setup } = await start();

    const created = await setup({ ...firstAdmin, roles: ['waiter'], mustChangePassword: true });

    expect(created.body.user.roles).toEqual(['admin']);
    expect(await currentUsers().findByUsername('anna')).toMatchObject({
      mustChangePassword: false,
    });
  });
});
