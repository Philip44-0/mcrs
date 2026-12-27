import {
  collectionSection,
  checkModuleValues,
  type InstalledModule,
  type ServerModule,
} from '@mcrs/core-server';
import {
  ApiError,
  MAX_PERSONAL_BYTES,
  MAX_PERSONAL_MODULES,
  computeFingerprints,
  type ModuleOverview,
  type AuthUser,
  type BaseRecord,
  type CollectionDef,
  type FeaturesAnswer,
  type FeaturesProvider,
  type FeatureSetting,
  type GlobalSettingsAnswer,
  type LiveProvider,
  type PersonalSettingsAnswer,
  type PersonalSettingsSaved,
  type SettingsProvider,
  type StorageProvider,
} from '@mcrs/shared';

/** One record per module that an admin saved settings for. */
export const SETTINGS_VALUES: CollectionDef = {
  name: 'settings_values',
  schemaVersion: 1,
  fields: { module: 'string', values: 'json' },
  unique: [['module']],
};

/**
 * The personal settings of the users (spec 12.2, #237): one record per user and settings id (a module
 * id, or what a client keeps under its own id such as `features`). Only the owner reads or writes them.
 */
export const SETTINGS_USER: CollectionDef = {
  name: 'settings_user',
  schemaVersion: 1,
  fields: { userId: 'string', moduleId: 'string', values: 'json' },
  unique: [['userId', 'moduleId']],
  indexes: [['userId']],
};

interface UserRecord extends BaseRecord {
  userId: string;
  moduleId: string;
  values: Record<string, unknown>;
}

/** What the id of personal settings looks like; "_" cannot start it, as for `_features` and `_me`. */
const PERSONAL_ID = /^[a-z][a-z0-9-]{0,63}$/;

interface ValuesRecord extends BaseRecord {
  module: string;
  values: Record<string, unknown>;
}

/** The pseudo module id of the feature switches in `settings_values` ("_" cannot start a module id). */
const FEATURES_ID = '_features';
/** What a feature id looks like: `<module id>.<name>`. */
const FEATURE_ID = /^[a-z][a-z0-9-]*\.[A-Za-z0-9-]+$/;
const MAX_FEATURES = 200;

/** The decisions of an admin about features: an object of `{ allowed, defaultOn }` by id, or the problems. */
function checkFeatures(body: unknown): { features: Record<string, FeatureSetting> } | string[] {
  const features = (body as { features?: unknown } | null | undefined)?.features;
  if (typeof features !== 'object' || features === null || Array.isArray(features))
    return ['"features" has to be an object.'];
  const entries = Object.entries(features);
  if (entries.length > MAX_FEATURES) return [`At most ${MAX_FEATURES} features.`];
  const problems: string[] = [];
  const checked: Record<string, FeatureSetting> = {};
  for (const [id, setting] of entries) {
    const { allowed, defaultOn, ...other } = (setting ?? {}) as Record<string, unknown>;
    if (!FEATURE_ID.test(id)) problems.push(`"${id}" is not a feature id like "orders.move".`);
    else if (
      typeof allowed !== 'boolean' ||
      typeof defaultOn !== 'boolean' ||
      Object.keys(other).length > 0
    )
      problems.push(`"${id}" needs exactly "allowed" and "defaultOn", both true or false.`);
    else checked[id] = { allowed, defaultOn };
  }
  return problems.length > 0 ? problems : { features: checked };
}

/**
 * The server part of the settings module (spec 12.2): global settings of the modules, stored through
 * `storage@1`, admin only, validated against each module's configSchema.
 *
 * - `GET /api/settings/:moduleId`: what an admin saved, or the config block from mcrs.config.json while
 *   nothing was saved.
 * - `PUT /api/settings/:moduleId` with `{ values }`: checked against the configSchema (defaults filled
 *   in, unknown fields refused), then saved.
 * - `DELETE /api/settings/:moduleId` and `DELETE /api/settings/_features`: back to the default.
 * - `GET /api/settings/_modules`: the module overview (installed modules and both fingerprints), read-only.
 * - `GET /api/settings/_features` (every logged-in user) and `PUT` (admin): the feature switches (spec
 *   12.2), and `features@1` for modules that must refuse what an admin switched off.
 * - `settings@1` gives the same values to other modules on the server.
 *
 * The config a module gets in `ctx.config` stays the one from mcrs.config.json; a module that lets
 * admins change its settings while running reads them through `settings@1`.
 */
const settings: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    await storage.defineCollection(SETTINGS_VALUES);
    await storage.defineCollection(SETTINGS_USER);
    // Its part of the export file (spec 15).
    context.capabilities.provide(
      'export.section@1',
      collectionSection(context.id, storage, [SETTINGS_VALUES]),
    );
    const values = storage.collection<ValuesRecord>(SETTINGS_VALUES.name);
    const byId = new Map(context.modules.map((module) => [module.id, module]));

    /** The installed module, or 404. */
    const configurable = (moduleId: string): InstalledModule => {
      const module = byId.get(moduleId);
      if (module === undefined)
        throw new ApiError(404, 'settings.unknownModule', `There is no module "${moduleId}".`);
      if (module.manifest.configSchema === undefined)
        throw new ApiError(
          404,
          'settings.notConfigurable',
          `The module "${moduleId}" has no settings.`,
        );
      return module;
    };

    /** Removes what was saved under this id, so the default counts again. */
    const forget = (moduleId: string) =>
      storage.transaction(async (tx) => {
        for (const record of await values.list({ where: { module: moduleId } }, { tx }))
          await values.purge(record.id, { tx });
      });

    const stored = async (moduleId: string) =>
      (await values.list({ where: { module: moduleId }, limit: 1 }))[0] ?? null;

    const read = async (module: InstalledModule): Promise<GlobalSettingsAnswer> => {
      const record = await stored(module.id);
      return record === null
        ? { moduleId: module.id, values: structuredClone(module.config), source: 'config' }
        : { moduleId: module.id, values: record.values, source: 'stored' };
    };

    // The module overview (spec 12.2), read-only. "_" cannot start a module id, so it never collides with
    // /:moduleId, and it is added first so that it wins.
    const overview: ModuleOverview = {
      ...computeFingerprints(
        context.modules.map((module) => ({
          id: module.id,
          version: module.manifest.version,
          parts: module.manifest.parts,
        })),
      ),
      modules: context.modules.map(({ manifest }) => ({
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        parts: [...manifest.parts],
        provides: (manifest.provides ?? []).map((item) =>
          typeof item === 'string' ? item : item.name,
        ),
        requires: [...(manifest.requires ?? [])],
        optional: [...(manifest.optional ?? [])],
      })),
    };
    // What phones need before anybody logs in (spec 12.2): the settings of the modules whose
    // configSchema says "x-public". Such a module must keep nothing secret in its settings.
    context.routes.add({
      method: 'GET',
      path: '/_public',
      access: 'public',
      handler: async (_request, response) => {
        const modules: Record<string, Record<string, unknown>> = {};
        for (const module of context.modules) {
          const schema = module.manifest.configSchema as Record<string, unknown> | undefined;
          if (schema?.['x-public'] === true) modules[module.id] = (await read(module)).values;
        }
        response.json({ modules });
      },
    });

    context.routes.add({
      method: 'GET',
      path: '/_modules',
      access: { roles: ['admin'] },
      handler: (_request, response) => void response.json(overview),
    });

    // The feature switches (spec 12.2): every phone reads them, only admins write them.
    const live = context.capabilities.tryGet<LiveProvider>('live@1');
    const readFeatures = async (): Promise<Record<string, FeatureSetting>> =>
      ((await stored(FEATURES_ID))?.values as unknown as FeaturesAnswer | undefined)?.features ??
      {};
    context.routes.add({
      method: 'GET',
      path: '/_features',
      access: 'authenticated',
      handler: async (_request, response) => {
        const answer: FeaturesAnswer = { features: await readFeatures() };
        response.json(answer);
      },
    });
    context.routes.add({
      method: 'PUT',
      path: '/_features',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const checked = checkFeatures(request.body);
        if (Array.isArray(checked))
          throw new ApiError(400, 'settings.invalid', 'The feature settings are not valid.', {
            problems: checked,
          });
        await storage.transaction(async (tx) => {
          const record = (
            await values.list({ where: { module: FEATURES_ID }, limit: 1 }, { tx })
          )[0];
          if (record === undefined)
            await values.insert({ module: FEATURES_ID, values: checked }, { tx });
          else await values.update(record.id, { values: checked }, { tx });
        });
        live?.publish('features.changed'); // every phone follows at once
        response.json(checked satisfies FeaturesAnswer);
      },
    });
    context.routes.add({
      method: 'DELETE',
      path: '/_features',
      access: { roles: ['admin'] },
      handler: async (_request, response) => {
        await forget(FEATURES_ID);
        live?.publish('features.changed');
        response.json({ features: {} } satisfies FeaturesAnswer);
      },
    });
    context.capabilities.provide<FeaturesProvider>('features@1', {
      allowed: async (featureId) => (await readFeatures())[featureId]?.allowed !== false,
      async require(featureId) {
        if ((await readFeatures())[featureId]?.allowed === false)
          throw new ApiError(403, 'features.off', 'This function is switched off.', {
            feature: featureId,
          });
      },
    });

    // The personal settings of the logged-in user (spec 12.2, #237): saved on the server so they follow
    // the person to another phone. The routes know only the caller, nobody reads another user's.
    const mine = storage.collection<UserRecord>(SETTINGS_USER.name);
    const owner = (response: { locals: Record<string, unknown> }) =>
      (response.locals.user as AuthUser).id;
    const personalId = (request: { params: Record<string, unknown> }): string => {
      const id = String(request.params.moduleId);
      if (!PERSONAL_ID.test(id))
        throw new ApiError(400, 'settings.invalid', 'The id of the settings is not valid.');
      return id;
    };
    context.routes.add({
      method: 'GET',
      path: '/_me',
      access: 'authenticated',
      handler: async (_request, response) => {
        const records = await mine.list({ where: { userId: owner(response) } });
        const answer: PersonalSettingsAnswer = { modules: {} };
        for (const record of records)
          answer.modules[record.moduleId] = { values: record.values, rev: record.rev };
        response.json(answer);
      },
    });
    context.routes.add({
      method: 'PUT',
      path: '/_me/:moduleId',
      access: 'authenticated',
      handler: async (request, response) => {
        const moduleId = personalId(request);
        const userId = owner(response);
        const body = request.body as { values?: unknown; ifRev?: unknown } | null;
        const values = body?.values;
        if (typeof values !== 'object' || values === null || Array.isArray(values))
          throw new ApiError(400, 'settings.invalid', 'The body needs "values", an object.');
        if (body?.ifRev !== undefined && !Number.isInteger(body.ifRev))
          throw new ApiError(400, 'settings.invalid', '"ifRev" has to be a whole number.');
        if (Buffer.byteLength(JSON.stringify(values)) > MAX_PERSONAL_BYTES)
          throw new ApiError(
            400,
            'settings.invalid',
            `Personal settings can have at most ${MAX_PERSONAL_BYTES} bytes per module.`,
          );
        const saved = await storage.transaction(async (tx) => {
          const own = await mine.list({ where: { userId } }, { tx });
          const record = own.find((entry) => entry.moduleId === moduleId);
          if (body?.ifRev !== undefined && record?.rev !== body.ifRev)
            throw new ApiError(
              409,
              'settings.conflict',
              'These settings were changed on another phone.',
            );
          if (record !== undefined)
            return mine.update(record.id, { values: values as Record<string, unknown> }, { tx });
          if (own.length >= MAX_PERSONAL_MODULES)
            throw new ApiError(
              400,
              'settings.invalid',
              `At most ${MAX_PERSONAL_MODULES} modules can have personal settings.`,
            );
          return mine.insert(
            { userId, moduleId, values: values as Record<string, unknown> },
            { tx },
          );
        });
        live?.publish('settings.me.changed', { moduleId }, { userIds: [userId] });
        const answer: PersonalSettingsSaved = { moduleId, values: saved.values, rev: saved.rev };
        response.json(answer);
      },
    });
    context.routes.add({
      method: 'DELETE',
      path: '/_me/:moduleId',
      access: 'authenticated',
      handler: async (request, response) => {
        const moduleId = personalId(request);
        const userId = owner(response);
        const removed = await storage.transaction(async (tx) => {
          const own = await mine.list({ where: { userId, moduleId } }, { tx });
          for (const record of own) await mine.purge(record.id, { tx });
          return own.length > 0;
        });
        if (removed) live?.publish('settings.me.changed', { moduleId }, { userIds: [userId] });
        response.status(204).end();
      },
    });
    // A deleted user takes their settings with them.
    context.events.on('auth.user.deleted', async ({ userId }: { userId: string }) => {
      await storage.transaction(async (tx) => {
        for (const record of await mine.list({ where: { userId } }, { tx }))
          await mine.purge(record.id, { tx });
      });
    });

    context.routes.add({
      method: 'GET',
      path: '/:moduleId',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        response.json(await read(configurable(String(request.params.moduleId))));
      },
    });

    context.routes.add({
      method: 'PUT',
      path: '/:moduleId',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const module = configurable(String(request.params.moduleId));
        const body = request.body as { values?: unknown } | null;
        if (typeof body !== 'object' || body === null || Array.isArray(body) || !('values' in body))
          throw new ApiError(400, 'request.invalid', 'The body needs "values", an object.');

        const { value, problems } = checkModuleValues(module.manifest, body.values);
        if (value === null)
          throw new ApiError(
            400,
            'settings.invalid',
            `The settings of "${module.id}" are not valid.`,
            { problems },
          );

        await storage.transaction(async (tx) => {
          // What the schema cannot say, a module checks (#229): a Reject refuses the save.
          await context.hooks.runGuards(
            'settings.values.saving',
            { moduleId: module.id, values: value },
            tx,
          );
          const record = (await values.list({ where: { module: module.id }, limit: 1 }, { tx }))[0];
          if (record === undefined)
            await values.insert({ module: module.id, values: value }, { tx });
          else await values.update(record.id, { values: value }, { tx });
        });
        // A phone that shows something made of the settings (quick notes) loads them again.
        live?.publish('settings.changed', { moduleId: module.id });
        const answer: GlobalSettingsAnswer = {
          moduleId: module.id,
          values: value,
          source: 'stored',
        };
        response.json(answer);
      },
    });

    // Back to the default: the config block of mcrs.config.json, else what the module builds in.
    context.routes.add({
      method: 'DELETE',
      path: '/:moduleId',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const module = configurable(String(request.params.moduleId));
        await forget(module.id);
        live?.publish('settings.changed', { moduleId: module.id });
        response.json(await read(module));
      },
    });

    const provider: SettingsProvider = {
      async get(moduleId) {
        const module = byId.get(moduleId);
        if (module === undefined || module.manifest.configSchema === undefined) return null;
        return (await read(module)).values;
      },
    };
    context.capabilities.provide<SettingsProvider>('settings@1', provider);
  },
};

export default settings;
