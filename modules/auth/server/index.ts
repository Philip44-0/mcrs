import { collectionSection, type ServerModule } from '@mcrs/core-server';
import { ApiError, type AuthProvider, type StorageProvider } from '@mcrs/shared';
import { DEFAULT_LOGIN_LIMITS } from './login-limiter';
import { addSessionRoutes, Sessions } from './session';
import { addSetupRoutes } from './setup';
import { loadSigningKey } from './signing-key';
import { USERS, Users, type UserRecord } from './users';
import { addUserRoutes } from './users-api';

let users: Users | undefined;

/** The users of the running module. Throws before `register()`. */
export function currentUsers(): Users {
  if (users === undefined) throw new Error('the auth module has not been registered');
  return users;
}

/**
 * The default auth module: users (collection `auth_users`) with argon2id password hashes, sessions (a
 * JWT in the cookie `mcrs_session`) and the capability `auth@1`, which tells the route registry who is
 * calling. While no user exists, the first-run setup creates the first admin.
 */
const auth: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    await storage.defineCollection(USERS);
    // Its part of the export file (spec 15). Sensitive (password hashes): only when the admin asks.
    context.capabilities.provide(
      'export.section@1',
      collectionSection(context.id, storage, [USERS], {
        sensitive: true,
        // An import must leave an active admin, or nobody could log in to fix it.
        checkImport: async (tx) => {
          const active = await storage
            .collection<UserRecord>(USERS.name)
            .list({ where: { active: true } }, { tx });
          if (!active.some((user) => user.roles.includes('admin')))
            throw new ApiError(409, 'auth.lastAdmin', 'The import would leave no active admin.');
        },
      }),
    );
    users = new Users(storage, {
      minPasswordLength: Number(context.config.minPasswordLength ?? 8),
    });

    const sessions = new Sessions(users, loadSigningKey(context.dataDir), {
      lifetimeSeconds: Number(context.config.sessionHours ?? 12) * 3600,
      secureCookie: (context.config.secureCookie ?? 'auto') as 'auto' | boolean,
      loginLimits: {
        perUser: Number(context.config.loginAttemptsPerUser ?? DEFAULT_LOGIN_LIMITS.perUser),
        perIp: Number(context.config.loginAttemptsPerIp ?? DEFAULT_LOGIN_LIMITS.perIp),
        windowMinutes: Number(
          context.config.loginWindowMinutes ?? DEFAULT_LOGIN_LIMITS.windowMinutes,
        ),
        lockoutMinutes: Number(
          context.config.loginLockoutMinutes ?? DEFAULT_LOGIN_LIMITS.lockoutMinutes,
        ),
      },
    });
    context.capabilities.provide<AuthProvider>('auth@1', {
      ...sessions.provider,
      // A wrong password counts toward the user's login limit; while the user is locked, the answer
      // is false without checking (the contract has no "wait").
      checkPassword: async (userId, password) => {
        const user = await users!.get(userId);
        if (user === null || !user.active) return false;
        return sessions.recheck(user, password).catch((error: unknown) => {
          if (error instanceof ApiError && error.code === 'auth.tooManyAttempts') return false;
          throw error;
        });
      },
      findUser: async (userId) => {
        const user = await users!.get(userId, { includeDeleted: true });
        return user === null ? null : users!.toAuthUser(user);
      },
    });

    addSetupRoutes(context.routes, users, storage);
    addSessionRoutes(context.routes, users, sessions);
    addUserRoutes(context.routes, users, sessions, storage, context.events);
  },

  stop() {
    users = undefined;
  },
};

export default auth;
