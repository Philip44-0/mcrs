import type { ServerModule } from '@mcrs/core-server';
import type { AuthProvider, StorageProvider } from '@mcrs/shared';
import { addSetupRoutes } from './setup';
import { USERS, Users } from './users';

let users: Users | undefined;

/** The users of the running module. Throws before `register()`. */
export function currentUsers(): Users {
  if (users === undefined) throw new Error('the auth module has not been registered');
  return users;
}

/**
 * The default auth module: users (collection `auth_users`) with argon2id password hashes, and the
 * capability `auth@1`. Sessions (login, the cookie) come later; until then nobody is logged in, so only
 * public routes can be reached. While no user exists, the first-run setup creates the first admin.
 */
const auth: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    await storage.defineCollection(USERS);
    users = new Users(storage, {
      minPasswordLength: Number(context.config.minPasswordLength ?? 8),
    });

    const provider: AuthProvider = { user: () => null };
    context.capabilities.provide<AuthProvider>('auth@1', provider);

    addSetupRoutes(context.routes, users, storage);
  },

  stop() {
    users = undefined;
  },
};

export default auth;
