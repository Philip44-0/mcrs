import {
  collectionSection,
  checkModuleValues,
  type InstalledModule,
  type ServerModule,
} from '@mcrs/core-server';
import {
  ApiError,
  computeFingerprints,
  type ModuleOverview,
  type BaseRecord,
  type CollectionDef,
  type GlobalSettingsAnswer,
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

interface ValuesRecord extends BaseRecord {
  module: string;
  values: Record<string, unknown>;
}

/**
 * The server part of the settings module (spec 12.2): global settings of the modules, stored through
 * `storage@1`, admin only, validated against each module's configSchema.
 *
 * - `GET /api/settings/:moduleId`: what an admin saved, or the config block from mcrs.config.json while
 *   nothing was saved.
 * - `PUT /api/settings/:moduleId` with `{ values }`: checked against the configSchema (defaults filled
 *   in, unknown fields refused), then saved.
 * - `GET /api/settings/_modules`: the module overview (installed modules and both fingerprints), read-only.
 * - `settings@1` gives the same values to other modules on the server.
 *
 * The config a module gets in `ctx.config` stays the one from mcrs.config.json; a module that lets
 * admins change its settings while running reads them through `settings@1`.
 */
const settings: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    await storage.defineCollection(SETTINGS_VALUES);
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
    context.routes.add({
      method: 'GET',
      path: '/_modules',
      access: { roles: ['admin'] },
      handler: (_request, response) => void response.json(overview),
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
          const record = (await values.list({ where: { module: module.id }, limit: 1 }, { tx }))[0];
          if (record === undefined)
            await values.insert({ module: module.id, values: value }, { tx });
          else await values.update(record.id, { values: value }, { tx });
        });
        const answer: GlobalSettingsAnswer = {
          moduleId: module.id,
          values: value,
          source: 'stored',
        };
        response.json(answer);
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
