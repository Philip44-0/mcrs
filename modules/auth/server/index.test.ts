import type { ModuleContext } from '@mcrs/core-server';
import type { AuthProvider, StorageProvider } from '@mcrs/shared';
import { createMemoryStorage } from '@mcrs/shared/conformance';
import { describe, expect, it } from 'vitest';
import auth, { currentUsers } from './index';

/** What the module sees: only the parts of the context that it uses. */
function contextFor(config: Record<string, unknown>, storage: StorageProvider) {
  const provided = new Map<string, unknown>();
  const routes: string[] = [];
  const context = {
    id: 'auth',
    config,
    dataDir: '/data',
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
    const { context, provided, routes } = contextFor({ minPasswordLength: 8 }, storage);

    await auth.register(context);
    await storage.migrate();

    const provider = provided.get('auth@1') as AuthProvider;
    expect(typeof provider.user).toBe('function');
    expect(await provider.user({})).toBeNull(); // nobody can log in yet (sessions come with #24)
    await expect(storage.collection('auth_users').list()).resolves.toEqual([]);
    expect(routes).toEqual(['GET /setup-status "public"', 'POST /setup "public"']);
  });

  it('uses minPasswordLength from its config', async () => {
    const storage = createMemoryStorage();
    const { context } = contextFor({ minPasswordLength: 10 }, storage);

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
