import type { ModuleContext } from '@mcrs/core-server';
import type { AuthProvider, StorageProvider } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { afterEach, describe, expect, it } from 'vitest';
import auth, { currentUsers } from './index';
import { stopAll, tempDir } from './testing';

afterEach(stopAll);

/** What the module sees: only the parts of the context that it uses. */
function contextFor(config: Record<string, unknown>, storage: StorageProvider, dataDir: string) {
  const provided = new Map<string, unknown>();
  const routes: string[] = [];
  const context = {
    id: 'auth',
    config,
    dataDir,
    log: { debug() {}, info() {}, warn() {}, error() {} },
    routes: {
      add: (route: { method: string; path: string; access: unknown }) =>
        void routes.push(`${route.method} ${route.path} ${JSON.stringify(route.access)}`),
    },
    capabilities: {
      get: (name: string) => {
        if (name !== 'storage@1') throw new Error(`unexpected capability ${name}`);
        return storage;
      },
      provide: (name: string, implementation: unknown) => void provided.set(name, implementation),
    },
  } as unknown as ModuleContext;
  return { context, provided, routes };
}

describe('the auth module', () => {
  it('defines auth_users and provides auth@1', async () => {
    const storage = createMemoryStorage();
    const { context, provided, routes } = contextFor(
      { minPasswordLength: 8 },
      storage,
      await tempDir(),
    );

    await auth.register(context);
    await storage.migrate();

    const provider = provided.get('auth@1') as AuthProvider;
    expect(typeof provider.user).toBe('function');
    expect(await provider.user({ headers: {} })).toBeNull(); // no session cookie
    await expect(storage.collection('auth_users').list()).resolves.toEqual([]);
    expect(routes).toEqual([
      'GET /setup-status "public"',
      'POST /setup "public"',
      'POST /login "public"',
      'POST /logout "public"',
      'GET /me "authenticated"',
      'GET /users {"roles":["admin"]}',
      'GET /users/:id {"roles":["admin"]}',
      'POST /users {"roles":["admin"]}',
      'PATCH /users/:id {"roles":["admin"]}',
      'POST /users/:id/reset-password {"roles":["admin"]}',
      'DELETE /users/:id {"roles":["admin"]}',
      'POST /change-password "authenticated"',
    ]);
  });

  it('uses minPasswordLength from its config', async () => {
    const storage = createMemoryStorage();
    const { context } = contextFor({ minPasswordLength: 10 }, storage, await tempDir());

    await auth.register(context);
    await storage.migrate();

    await expect(
      currentUsers().create({
        username: 'anna',
        displayName: 'Anna',
        password: 'ninechars',
        roles: ['admin'],
      }),
    ).rejects.toMatchObject({ code: 'auth.passwordTooShort', details: { minLength: 10 } });
  });
});
