import { afterEach, describe, expect, it } from 'vitest';
import { currentUsers } from './index';
import { startAuth, stopAll } from './testing';

afterEach(stopAll);

/** A server with the admin anna and the waiter bert, and helpers that call as a logged-in user. */
async function start() {
  const server = await startAuth();
  const users = currentUsers();
  const anna = await users.create({
    username: 'anna',
    displayName: 'Anna',
    password: 'correct horse',
    roles: ['admin'],
  });
  const bert = await users.create({
    username: 'bert',
    displayName: 'Bert',
    password: 'battery staple',
    roles: ['waiter'],
  });

  /** Logs in and returns a function that calls with that session. */
  async function as(username: string, password: string) {
    const login = await server.call('POST', '/auth/login', { username, password });
    expect(login.status).toBe(200);
    const cookie = login.headers
      .getSetCookie()
      .find((c) => c.startsWith('mcrs_session='))!
      .split(';')[0]!;
    return (method: string, route: string, body?: unknown) =>
      server.call(method, route, body, { cookie });
  }

  const admin = await as('anna', 'correct horse');
  return { ...server, users, anna, bert, as, admin };
}

describe('user management: only for admins', () => {
  it('refuses visitors and users without the admin role', async () => {
    const { call, as, bert } = await start();
    const waiter = await as('bert', 'battery staple');

    for (const [method, route] of [
      ['GET', '/auth/users'],
      ['POST', '/auth/users'],
      ['GET', `/auth/users/${bert.id}`],
      ['PATCH', `/auth/users/${bert.id}`],
      ['DELETE', `/auth/users/${bert.id}`],
      ['POST', `/auth/users/${bert.id}/reset-password`],
    ] as const) {
      const body = method === 'GET' ? undefined : {};
      expect((await call(method, route, body)).status).toBe(401);
      const refused = await waiter(method, route, body);
      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe('auth.forbidden');
    }
  });
});

describe('listing and reading users', () => {
  it('lists the users without secrets', async () => {
    const { admin, anna, bert } = await start();

    const answer = await admin('GET', '/auth/users');

    expect(answer.status).toBe(200);
    expect(answer.body.users.map((user: { username: string }) => user.username)).toEqual([
      'anna',
      'bert',
    ]);
    expect(answer.body.users[1]).toEqual({
      id: bert.id,
      username: 'bert',
      displayName: 'Bert',
      roles: ['waiter'],
      active: true,
      mustChangePassword: false,
      createdAt: bert.createdAt,
      updatedAt: bert.updatedAt,
    });
    const text = JSON.stringify(answer.body);
    expect(text).not.toContain('argon2');
    expect(text).not.toContain('tokenVersion');
    expect((await admin('GET', `/auth/users/${anna.id}`)).body.user.username).toBe('anna');
  });

  it('answers 404 for a user that does not exist', async () => {
    const { admin } = await start();

    const answer = await admin('GET', '/auth/users/nobody');

    expect(answer.status).toBe(404);
    expect(answer.body.error.code).toBe('auth.userNotFound');
  });
});

describe('creating users', () => {
  it('creates a waiter who has to change the password on first login', async () => {
    const { admin, call } = await start();

    const created = await admin('POST', '/auth/users', {
      username: 'Carla',
      displayName: 'Carla',
      password: 'temporary pass',
      roles: ['waiter'],
    });

    expect(created.status).toBe(201);
    expect(created.body.user).toMatchObject({
      username: 'carla',
      roles: ['waiter'],
      active: true,
      mustChangePassword: true,
    });
    const login = await call('POST', '/auth/login', {
      username: 'carla',
      password: 'temporary pass',
    });
    expect(login.body.mustChangePassword).toBe(true);
  });

  it('can create another admin, without the password change if asked', async () => {
    const { admin } = await start();

    const created = await admin('POST', '/auth/users', {
      username: 'dora',
      displayName: 'Dora',
      password: 'another admin',
      roles: ['admin', 'waiter'],
      mustChangePassword: false,
    });

    expect(created.body.user).toMatchObject({
      roles: ['admin', 'waiter'],
      mustChangePassword: false,
    });
  });

  it('uses the rules for users', async () => {
    const { admin } = await start();
    const valid = {
      username: 'carla',
      displayName: 'Carla',
      password: 'temporary pass',
      roles: ['waiter'],
    };

    expect(
      (await admin('POST', '/auth/users', { ...valid, username: 'BERT' })).body.error.code,
    ).toBe('auth.usernameTaken');
    expect(
      (await admin('POST', '/auth/users', { ...valid, password: 'short' })).body.error.code,
    ).toBe('auth.passwordTooShort');
    expect((await admin('POST', '/auth/users', { ...valid, roles: [] })).body.error.code).toBe(
      'auth.invalidRoles',
    );
    for (const body of [
      null,
      {},
      { ...valid, roles: 'waiter' },
      { ...valid, mustChangePassword: 'yes' },
    ])
      expect((await admin('POST', '/auth/users', body)).status).toBe(400);
  });
});

describe('changing users', () => {
  it('changes the display name and the roles; the new roles count at once', async () => {
    const { admin, as, bert } = await start();
    const waiter = await as('bert', 'battery staple');

    const changed = await admin('PATCH', `/auth/users/${bert.id}`, {
      displayName: 'Bert B.',
      roles: ['waiter', 'admin'],
    });

    expect(changed.status).toBe(200);
    expect(changed.body.user).toMatchObject({ displayName: 'Bert B.', roles: ['waiter', 'admin'] });
    expect((await waiter('GET', '/auth/users')).status).toBe(200); // same session, new role
  });

  it('needs the admin password to deactivate, and then logs the user out everywhere', async () => {
    const { admin, as, bert, users, call } = await start();
    const waiter = await as('bert', 'battery staple');

    const unconfirmed = await admin('PATCH', `/auth/users/${bert.id}`, { active: false });
    expect(unconfirmed.status).toBe(403);
    expect(unconfirmed.body.error.code).toBe('auth.passwordRequired');
    const wrong = await admin('PATCH', `/auth/users/${bert.id}`, {
      active: false,
      adminPassword: 'wrong horse',
    });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('auth.passwordRequired');
    expect((await users.get(bert.id))?.active).toBe(true);

    const done = await admin('PATCH', `/auth/users/${bert.id}`, {
      active: false,
      adminPassword: 'correct horse',
    });

    expect(done.status).toBe(200);
    expect(done.body.user.active).toBe(false);
    expect((await users.get(bert.id))?.tokenVersion).toBe(1);
    expect((await waiter('GET', '/auth/me')).status).toBe(401);
    expect(
      (await call('POST', '/auth/login', { username: 'bert', password: 'battery staple' })).status,
    ).toBe(401);
  });

  it('can activate a user again (no password needed: it destroys nothing)', async () => {
    const { admin, bert, call } = await start();
    await admin('PATCH', `/auth/users/${bert.id}`, {
      active: false,
      adminPassword: 'correct horse',
    });

    expect((await admin('PATCH', `/auth/users/${bert.id}`, { active: true })).status).toBe(200);
    expect(
      (await call('POST', '/auth/login', { username: 'bert', password: 'battery staple' })).status,
    ).toBe(200);
  });

  it('refuses fields it does not know or cannot change', async () => {
    const { admin, bert } = await start();

    for (const body of [
      { username: 'robert' },
      { tokenVersion: 5 },
      { passwordHash: 'x' },
      { roles: [] },
      { active: 'no' },
      { displayName: '' },
      null,
    ])
      expect((await admin('PATCH', `/auth/users/${bert.id}`, body)).status).toBe(400);
  });
});

describe('resetting passwords', () => {
  it('sets a new password that has to be changed, and logs the user out everywhere', async () => {
    const { admin, as, bert, users, call } = await start();
    const waiter = await as('bert', 'battery staple');

    expect(
      (await admin('POST', `/auth/users/${bert.id}/reset-password`, { password: 'new temporary' }))
        .body.error.code,
    ).toBe('auth.passwordRequired');

    const reset = await admin('POST', `/auth/users/${bert.id}/reset-password`, {
      password: 'new temporary',
      adminPassword: 'correct horse',
    });

    expect(reset.status).toBe(200);
    expect(reset.body.user.mustChangePassword).toBe(true);
    expect((await users.get(bert.id))?.tokenVersion).toBe(1);
    expect((await waiter('GET', '/auth/me')).status).toBe(401);
    expect(
      (await call('POST', '/auth/login', { username: 'bert', password: 'battery staple' })).status,
    ).toBe(401);
    expect(
      (await call('POST', '/auth/login', { username: 'bert', password: 'new temporary' })).status,
    ).toBe(200);
  });

  it('uses the password rules', async () => {
    const { admin, bert } = await start();

    const answer = await admin('POST', `/auth/users/${bert.id}/reset-password`, {
      password: 'short',
      adminPassword: 'correct horse',
    });

    expect(answer.body.error.code).toBe('auth.passwordTooShort');
  });
});

describe('deleting users announces it (#237)', () => {
  it('announces auth.user.deleted after the commit, with the id', async () => {
    const { admin, bert, events } = await start();
    const seen: unknown[] = [];
    events.on('auth.user.deleted', (payload) => void seen.push(payload));

    await admin('DELETE', `/auth/users/${bert.id}`, { adminPassword: 'correct horse' });
    await events.idle();

    expect(seen).toEqual([{ userId: bert.id }]);
  });

  it('announces nothing when the deletion was refused', async () => {
    const { admin, anna, bert, events } = await start();
    const seen: unknown[] = [];
    events.on('auth.user.deleted', (payload) => void seen.push(payload));

    await admin('DELETE', `/auth/users/${bert.id}`, { adminPassword: 'wrong' }); // wrong password
    await admin('DELETE', `/auth/users/${anna.id}`, { adminPassword: 'correct horse' }); // last admin
    await admin('DELETE', '/auth/users/nobody', { adminPassword: 'correct horse' }); // no such user
    await events.idle();

    expect(seen).toEqual([]);
  });
});

describe('deleting users', () => {
  it('needs the admin password, removes the user and frees the username', async () => {
    const { admin, as, bert, users } = await start();
    const waiter = await as('bert', 'battery staple');

    expect((await admin('DELETE', `/auth/users/${bert.id}`, {})).body.error.code).toBe(
      'auth.passwordRequired',
    );

    const deleted = await admin('DELETE', `/auth/users/${bert.id}`, {
      adminPassword: 'correct horse',
    });

    expect(deleted.status).toBe(204);
    expect(await users.get(bert.id)).toBeNull();
    expect((await waiter('GET', '/auth/me')).status).toBe(401);
    expect((await admin('GET', '/auth/users')).body.users).toHaveLength(1);
    expect(
      (
        await admin('POST', '/auth/users', {
          username: 'bert',
          displayName: 'New Bert',
          password: 'a new password',
          roles: ['waiter'],
        })
      ).status,
    ).toBe(201);
    expect(
      (await admin('DELETE', `/auth/users/${bert.id}`, { adminPassword: 'correct horse' })).status,
    ).toBe(404);
  });
});

describe('the last active admin', () => {
  it('cannot be deleted, deactivated or lose the admin role', async () => {
    const { admin, anna, bert } = await start();

    for (const [method, route, body] of [
      ['DELETE', `/auth/users/${anna.id}`, { adminPassword: 'correct horse' }],
      ['PATCH', `/auth/users/${anna.id}`, { active: false, adminPassword: 'correct horse' }],
      ['PATCH', `/auth/users/${anna.id}`, { roles: ['waiter'] }],
    ] as const) {
      const answer = await admin(method, route, body);
      expect(answer.status).toBe(409);
      expect(answer.body.error.code).toBe('auth.lastAdmin');
    }
    // Other users are fine.
    expect(
      (await admin('PATCH', `/auth/users/${bert.id}`, { roles: ['waiter', 'admin'] })).status,
    ).toBe(200);
  });

  it('can step down once there is another active admin', async () => {
    const { admin, anna, bert } = await start();
    await admin('PATCH', `/auth/users/${bert.id}`, { roles: ['admin'] });

    expect((await admin('PATCH', `/auth/users/${anna.id}`, { roles: ['waiter'] })).status).toBe(
      200,
    );
  });

  it('does not count an inactive admin', async () => {
    const { admin, anna, bert } = await start();
    await admin('PATCH', `/auth/users/${bert.id}`, { roles: ['admin'] });
    await admin('PATCH', `/auth/users/${bert.id}`, {
      active: false,
      adminPassword: 'correct horse',
    });

    expect((await admin('PATCH', `/auth/users/${anna.id}`, { roles: ['waiter'] })).status).toBe(
      409,
    );
  });

  it('survives two admins removing each other at the same moment', async () => {
    const { admin, as, anna, bert, users } = await start();
    await admin('PATCH', `/auth/users/${bert.id}`, { roles: ['admin'] });
    const other = await as('bert', 'battery staple');

    const answers = await Promise.all([
      admin('PATCH', `/auth/users/${bert.id}`, { roles: ['waiter'] }),
      other('PATCH', `/auth/users/${anna.id}`, { roles: ['waiter'] }),
    ]);

    // Exactly one wins. The other gets 409, or 403 when its own admin role is already gone.
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1);
    expect(answers.every((answer) => [200, 403, 409].includes(answer.status))).toBe(true);
    expect(await users.activeAdmins()).toBe(1);
  });
});

describe('changing the own password', () => {
  it('needs the current password, clears mustChangePassword and logs out the other devices', async () => {
    const { as, admin, bert, users, call } = await start();
    await admin('POST', `/auth/users/${bert.id}/reset-password`, {
      password: 'temporary pass',
      adminPassword: 'correct horse',
    });
    const phone = await as('bert', 'temporary pass');
    const tablet = await as('bert', 'temporary pass');

    const wrong = await phone('POST', '/auth/change-password', {
      currentPassword: 'nope',
      newPassword: 'my own password',
    });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('auth.passwordRequired');

    const changed = await phone('POST', '/auth/change-password', {
      currentPassword: 'temporary pass',
      newPassword: 'my own password',
    });

    expect(changed.status).toBe(200);
    expect(changed.body.mustChangePassword).toBe(false);
    const fresh = changed.headers.getSetCookie().find((c) => c.startsWith('mcrs_session='));
    expect(fresh).toBeDefined(); // the device that changed it stays logged in
    expect((await tablet('GET', '/auth/me')).status).toBe(401);
    expect((await users.get(bert.id))?.mustChangePassword).toBe(false);
    expect(
      (await call('POST', '/auth/login', { username: 'bert', password: 'my own password' })).status,
    ).toBe(200);
  });

  it('needs a session and uses the password rules', async () => {
    const { call, as } = await start();
    const waiter = await as('bert', 'battery staple');

    expect(
      (await call('POST', '/auth/change-password', { currentPassword: 'a', newPassword: 'b' }))
        .status,
    ).toBe(401);
    expect(
      (
        await waiter('POST', '/auth/change-password', {
          currentPassword: 'battery staple',
          newPassword: 'short',
        })
      ).body.error.code,
    ).toBe('auth.passwordTooShort');
  });
});
