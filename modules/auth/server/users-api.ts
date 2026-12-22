import type { ApiRequest, ApiResponse, ModuleEvents, ModuleRoutes } from '@mcrs/core-server';
import {
  ApiError,
  type AuthUser,
  type CreateUserRequest,
  type Options,
  type Session,
  type StorageProvider,
} from '@mcrs/shared';
import { withRetryAfter, type Sessions } from './session';
import type { UserRecord, Users } from './users';

/**
 * User management for admins (`/api/auth/users`), and `POST /api/auth/change-password` for everybody
 * who is logged in.
 *
 * - Destructive actions (deactivating, resetting a password, deleting) need `adminPassword`: the
 *   password of the admin who asks. Missing or wrong: 403 `auth.passwordRequired`. Wrong ones count
 *   toward the admin's login limit (`Sessions.recheck`): once it is reached, 429
 *   `auth.tooManyAttempts` until the lockout expired.
 * - Passwords are hashed before a transaction starts, so other changes do not wait for a hash.
 * - Deactivating, resetting a password and deleting raise the user's tokenVersion, which ends every
 *   session of that user.
 * - The last active admin cannot be deleted, deactivated or lose the role `admin` (409
 *   `auth.lastAdmin`). The check and the change run in one transaction, so two admins who remove
 *   each other at the same moment cannot both succeed.
 */
export function addUserRoutes(
  routes: ModuleRoutes,
  users: Users,
  sessions: Sessions,
  storage: StorageProvider,
  events: ModuleEvents,
): void {
  const admin = { roles: ['admin'] };

  routes.add({
    method: 'GET',
    path: '/users',
    access: admin,
    handler: async (_request, response) => {
      response.json({ users: (await users.list()).map((user) => users.toSummary(user)) });
    },
  });

  routes.add({
    method: 'GET',
    path: '/users/:id',
    access: admin,
    handler: async (request, response) => {
      response.json({ user: users.toSummary(await existing(users, param(request))) });
    },
  });

  routes.add({
    method: 'POST',
    path: '/users',
    access: admin,
    handler: async (request, response) => {
      const input = readCreate(request.body);
      const prepared = await users.prepare({
        ...input,
        mustChangePassword: input.mustChangePassword ?? true,
      });
      const user = await storage.transaction((tx) => users.insert(prepared, { tx }));
      response.status(201).json({ user: users.toSummary(user) });
    },
  });

  routes.add({
    method: 'PATCH',
    path: '/users/:id',
    access: admin,
    handler: async (request, response) => {
      const id = param(request);
      const change = readUpdate(request.body);
      const target = await existing(users, id);
      if (change.active === false && target.active)
        await confirm(sessions, users, response, change.adminPassword);

      const user = await storage.transaction(async (tx) => {
        const current = await existing(users, id, { tx });
        const after = {
          active: change.active ?? current.active,
          roles: change.roles ?? current.roles,
        };
        await keepAnAdmin(users, current, after.active && after.roles.includes('admin'), { tx });
        const deactivated = current.active && !after.active;
        return users.update(
          id,
          {
            displayName: change.displayName,
            roles: change.roles,
            active: change.active,
            mustChangePassword: change.mustChangePassword,
            ...(deactivated ? { tokenVersion: current.tokenVersion + 1 } : {}),
          },
          { tx },
        );
      });
      response.json({ user: users.toSummary(user) });
    },
  });

  routes.add({
    method: 'POST',
    path: '/users/:id/reset-password',
    access: admin,
    handler: async (request, response) => {
      const id = param(request);
      const body = object(request.body);
      if (typeof body.password !== 'string')
        throw invalid('The reset needs the new "password" as text.');
      await existing(users, id);
      await confirm(sessions, users, response, body.adminPassword);
      const passwordHash = await users.hashNewPassword(body.password);
      const user = await storage.transaction(async (tx) =>
        users.setPasswordHash(await existing(users, id, { tx }), passwordHash, true, { tx }),
      );
      response.json({ user: users.toSummary(user) });
    },
  });

  routes.add({
    method: 'DELETE',
    path: '/users/:id',
    access: admin,
    handler: async (request, response) => {
      const id = param(request);
      await existing(users, id);
      await confirm(sessions, users, response, object(request.body ?? {}).adminPassword);
      const outbox = events.outbox();
      try {
        await storage.transaction(async (tx) => {
          const current = await existing(users, id, { tx });
          await keepAnAdmin(users, current, false, { tx });
          await users.remove(current, { tx });
          outbox.emit('auth.user.deleted', { userId: current.id });
        });
        outbox.flush();
      } catch (error) {
        outbox.discard();
        throw error;
      }
      response.status(204).end();
    },
  });

  routes.add({
    method: 'POST',
    path: '/change-password',
    access: 'authenticated',
    handler: async (request, response) => {
      const body = object(request.body);
      if (typeof body.currentPassword !== 'string' || typeof body.newPassword !== 'string')
        throw invalid('Changing the password needs "currentPassword" and "newPassword" as text.');
      const me = await existing(users, (response.locals.user as AuthUser).id);
      const current = body.currentPassword;
      if (!(await withRetryAfter(response, () => sessions.recheck(me, current))))
        throw passwordRequired();
      const passwordHash = await users.hashNewPassword(body.newPassword);
      const user = await storage.transaction(async (tx) =>
        users.setPasswordHash(await existing(users, me.id, { tx }), passwordHash, false, { tx }),
      );
      // The other devices are logged out (new tokenVersion); this one gets a fresh cookie.
      sessions.issue(request, response, user);
      const answer: Session = { user: users.toAuthUser(user), mustChangePassword: false };
      response.json(answer);
    },
  });
}

/** Refuses a change that would leave no active admin. `staysAdmin`: the user is one afterwards. */
async function keepAnAdmin(
  users: Users,
  user: UserRecord,
  staysAdmin: boolean,
  options: Options,
): Promise<void> {
  const isAdmin = user.active && user.roles.includes('admin');
  if (isAdmin && !staysAdmin && (await users.activeAdmins(options)) <= 1)
    throw new ApiError(
      409,
      'auth.lastAdmin',
      'This is the last active admin. Make another user an admin first.',
    );
}

/** Checks the password of the admin who asks; a wrong one counts toward the admin's login limit. */
async function confirm(
  sessions: Sessions,
  users: Users,
  response: ApiResponse,
  password: unknown,
): Promise<void> {
  const admin = await users.get((response.locals.user as AuthUser).id);
  if (
    admin === null ||
    typeof password !== 'string' ||
    !(await withRetryAfter(response, () => sessions.recheck(admin, password)))
  )
    throw passwordRequired();
}

function passwordRequired(): ApiError {
  return new ApiError(
    403,
    'auth.passwordRequired',
    'Please enter your password correctly to confirm this.',
  );
}

async function existing(users: Users, id: string, options?: Options): Promise<UserRecord> {
  const user = await users.get(id, options);
  if (user === null) throw new ApiError(404, 'auth.userNotFound', 'There is no such user.', { id });
  return user;
}

function param(request: ApiRequest): string {
  return String(request.params.id);
}

function invalid(message: string): ApiError {
  return new ApiError(400, 'request.invalid', message);
}

function object(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw invalid('The body has to be a JSON object.');
  return body as Record<string, unknown>;
}

function readCreate(body: unknown): CreateUserRequest {
  const value = object(body);
  for (const field of ['username', 'displayName', 'password'] as const)
    if (typeof value[field] !== 'string') throw invalid(`"${field}" has to be text.`);
  if (!Array.isArray(value.roles)) throw invalid('"roles" has to be a list.');
  if (value.mustChangePassword !== undefined && typeof value.mustChangePassword !== 'boolean')
    throw invalid('"mustChangePassword" has to be true or false.');
  return {
    username: value.username as string,
    displayName: value.displayName as string,
    password: value.password as string,
    roles: value.roles as string[],
    mustChangePassword: value.mustChangePassword as boolean | undefined,
  };
}

const UPDATABLE = new Set([
  'displayName',
  'roles',
  'active',
  'mustChangePassword',
  'adminPassword',
]);

function readUpdate(body: unknown): {
  displayName?: string;
  roles?: string[];
  active?: boolean;
  mustChangePassword?: boolean;
  adminPassword?: unknown;
} {
  const value = object(body);
  for (const key of Object.keys(value))
    if (!UPDATABLE.has(key)) throw invalid(`"${key}" cannot be changed here.`);
  if (value.displayName !== undefined && typeof value.displayName !== 'string')
    throw invalid('"displayName" has to be text.');
  if (value.roles !== undefined && !Array.isArray(value.roles))
    throw invalid('"roles" has to be a list.');
  for (const key of ['active', 'mustChangePassword'])
    if (value[key] !== undefined && typeof value[key] !== 'boolean')
      throw invalid(`"${key}" has to be true or false.`);
  return value as ReturnType<typeof readUpdate>;
}
