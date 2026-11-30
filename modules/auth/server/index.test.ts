import type { ModuleContext } from '@mcrs/core-server';
import type { AuthProvider, ExportSection, StorageProvider } from '@mcrs/shared';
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

  it('checks a password for other modules, and keeps an active admin through an import', async () => {
    const storage = createMemoryStorage();
    const { context, provided } = contextFor({}, storage, await tempDir());
    await auth.register(context);
    await storage.migrate();
    const anna = await currentUsers().create({
      username: 'anna',
      displayName: 'Anna',
      password: 'correct horse',
      roles: ['admin'],
    });

    const provider = provided.get('auth@1') as AuthProvider;
    expect(await provider.checkPassword!(anna.id, 'correct horse')).toBe(true);
    expect(await provider.checkPassword!(anna.id, 'wrong horse')).toBe(false);
    expect(await provider.checkPassword!('nobody', 'correct horse')).toBe(false);
    expect(await provider.findUser!(anna.id)).toMatchObject({
      username: 'anna',
      displayName: 'Anna',
    });
    expect(await provider.findUser!('nobody')).toBeNull();
    const bert = await currentUsers().create({
      username: 'bert',
      displayName: 'Bert',
      password: 'correct horse',
      roles: ['waiter'],
    });
    await currentUsers().remove(bert);
    expect((await provider.findUser!(bert.id))!.displayName).toBe('Bert'); // for old reports

    const section = provided.get('export.section@1') as ExportSection;
    expect(section.sensitive).toBe(true);
    const waiters = {
      auth_users: [{ ...((await section.exportData()) as any).auth_users[0], roles: ['waiter'] }],
    }; // eslint-disable-line @typescript-eslint/no-explicit-any
    await expect(
      storage.transaction(async (tx) => {
        await section.importData(waiters, 'replace', tx);
        await section.checkImport!(tx);
      }),
    ).rejects.toMatchObject({ code: 'auth.lastAdmin' });
    expect((await currentUsers().get(anna.id))!.roles).toEqual(['admin']);
  });
});
