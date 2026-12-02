import type { ModuleRoutes } from '@mcrs/core-server';
import { ApiError, type SetupRequest, type SetupStatus, type StorageProvider } from '@mcrs/shared';
import type { Users } from './users';

/**
 * First-run setup: while no user exists, `POST /api/auth/setup` creates the first admin. It closes for
 * good as soon as one user exists, and is then answered with 409 `auth.setupDone`. Both routes are
 * public, because nobody can log in before the first user exists.
 */
export function addSetupRoutes(routes: ModuleRoutes, users: Users, storage: StorageProvider): void {
  routes.add({
    method: 'GET',
    path: '/setup-status',
    access: 'public',
    handler: async (_request, response) => {
      const status: SetupStatus = { needed: !(await users.exists()) };
      response.json(status);
    },
  });

  routes.add({
    method: 'POST',
    path: '/setup',
    access: 'public',
    handler: async (request, response) => {
      const input = readSetupInput(request.body);
      // Once a user exists, nothing is hashed: the route is public.
      if (await users.exists()) throw setupDone();
      const admin = await users.prepare({ ...input, roles: ['admin'], mustChangePassword: false });
      // Check again and create in one transaction: of two setups at the same moment, only one gets
      // through.
      const user = await storage.transaction(async (tx) => {
        if (await users.exists({ tx })) throw setupDone();
        return users.insert(admin, { tx });
      });
      response.status(201).json({ user: users.toAuthUser(user) });
    },
  });
}

function setupDone(): ApiError {
  return new ApiError(409, 'auth.setupDone', 'The setup is done: a user exists already.');
}

/** Only the fields the setup knows; everything else in the body is ignored. */
function readSetupInput(body: unknown): SetupRequest {
  const fields = ['username', 'displayName', 'password'] as const;
  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    !fields.every((field) => typeof (body as Record<string, unknown>)[field] === 'string')
  )
    throw new ApiError(
      400,
      'request.invalid',
      'The setup needs "username", "displayName" and "password" as text.',
    );
  const { username, displayName, password } = body as Record<(typeof fields)[number], string>;
  return { username, displayName, password };
}
