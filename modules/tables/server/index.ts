import { collectionSection, type ApiRequest, type ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  StorageError,
  type BaseRecord,
  type CollectionDef,
  type LiveProvider,
  type Options,
  type StorageProvider,
  type TableInfo,
  type TablesProvider,
} from '@mcrs/shared';

/**
 * The tables (spec 13.2). `labelKey` is the label in lowercase: it keeps labels unique among the
 * tables that are not deleted, in any case ("b1" and "B1" are the same table).
 */
export const TABLES: CollectionDef = {
  name: 'tables_tables',
  schemaVersion: 1,
  fields: { label: 'string', labelKey: 'string', active: 'boolean', sortOrder: 'number' },
  unique: [['labelKey']],
};

interface TableRecord extends BaseRecord {
  label: string;
  labelKey: string;
  active: boolean;
  sortOrder: number;
}

const MAX_LABEL = 20;
const admin = { roles: ['admin'] };

const view = (record: TableRecord): TableInfo => ({
  id: record.id,
  label: record.label,
  active: record.active,
  sortOrder: record.sortOrder,
  rev: record.rev,
});

function checkLabel(value: unknown): string {
  const label = typeof value === 'string' ? value.trim() : '';
  if (label === '' || [...label].length > MAX_LABEL)
    throw new ApiError(400, 'tables.invalidLabel', `A label has 1 to ${MAX_LABEL} characters.`);
  return label;
}

function body(request: ApiRequest): Record<string, unknown> {
  const value = request.body as unknown;
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new ApiError(400, 'request.invalid', 'The body has to be a JSON object.');
  return value as Record<string, unknown>;
}

/** Storage errors that mean something to the admin: a taken label, a change made meanwhile. */
async function translated<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof StorageError && error.code === 'unique-violation')
      throw new ApiError(409, 'tables.labelTaken', 'Another table has this label.');
    if (error instanceof StorageError && error.code === 'conflict')
      throw new ApiError(
        409,
        'tables.conflict',
        'Somebody else changed this table meanwhile.',
        error.details,
      );
    throw error;
  }
}

/**
 * The tables module: which tables exist (free-form labels such as B1 or 7), at /api/tables and
 * /api/tables/:id, and
 * the capability `tables@1`. Logged-in users read; only admins write.
 */
const tables: ServerModule = {
  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    await storage.defineCollection(TABLES);
    // Its part of the export file (spec 15).
    context.capabilities.provide(
      'export.section@1',
      collectionSection(context.id, storage, [TABLES]),
    );
    const collection = () => storage.collection<TableRecord>(TABLES.name);
    const live = context.capabilities.tryGet<LiveProvider>('live@1');
    /** A change: the event for other modules, and `tables.changed` for the open screens (spec 10). */
    const changed = (tableId: string | null) => {
      if (tableId !== null) context.events.emit('tables.table.changed', { tableId });
      live?.publish('tables.changed', { tableId });
    };

    const list = async (options?: Options) =>
      (await collection().list({ orderBy: [['sortOrder', 'asc']] }, options)).map(view);
    const existing = async (id: string, options?: Options) => {
      const record = await collection().get(id, options);
      if (record === null)
        throw new ApiError(404, 'tables.notFound', 'There is no such table.', { id });
      return record;
    };

    const routes = context.routes;
    routes.add({
      method: 'GET',
      path: '/',
      access: 'authenticated',
      handler: async (_request, response) => void response.json({ tables: await list() }),
    });
    routes.add({
      method: 'GET',
      path: '/:id',
      access: 'authenticated',
      handler: async (request, response) =>
        void response.json({ table: view(await existing(String(request.params.id))) }),
    });
    routes.add({
      method: 'POST',
      path: '/',
      access: admin,
      handler: async (request, response) => {
        const label = checkLabel(body(request).label);
        const created = await storage.transaction(async (tx) => {
          const all = await collection().list({}, { tx });
          const sortOrder = all.reduce((max, t) => Math.max(max, t.sortOrder + 1), 0);
          return translated(() =>
            collection().insert(
              { label, labelKey: label.toLowerCase(), active: true, sortOrder },
              { tx },
            ),
          );
        });
        changed(created.id);
        response.status(201).json({ table: view(created) });
      },
    });
    routes.add({
      method: 'PATCH',
      path: '/:id',
      access: admin,
      handler: async (request, response) => {
        const id = String(request.params.id);
        const input = body(request);
        for (const key of Object.keys(input))
          if (!['label', 'active', 'ifRev'].includes(key))
            throw new ApiError(400, 'request.invalid', `"${key}" cannot be changed here.`);
        const patch: Partial<TableRecord> = {};
        if (input.label !== undefined) {
          patch.label = checkLabel(input.label);
          patch.labelKey = patch.label.toLowerCase();
        }
        if (input.active !== undefined) {
          if (typeof input.active !== 'boolean')
            throw new ApiError(400, 'request.invalid', '"active" has to be true or false.');
          patch.active = input.active;
        }
        const ifRev = input.ifRev;
        if (ifRev !== undefined && (typeof ifRev !== 'number' || !Number.isInteger(ifRev)))
          throw new ApiError(400, 'request.invalid', '"ifRev" has to be a whole number.');
        await existing(id);
        const updated = await translated(() =>
          collection().update(id, patch, { ifRev: ifRev as number | undefined }),
        );
        changed(id);
        response.json({ table: view(updated) });
      },
    });
    routes.add({
      method: 'DELETE',
      path: '/:id',
      access: admin,
      handler: async (request, response) => {
        const id = String(request.params.id);
        await existing(id);
        await collection().remove(id); // soft delete: the label is free again
        changed(id);
        response.status(204).end();
      },
    });
    routes.add({
      method: 'POST',
      path: '/reorder',
      access: admin,
      handler: async (request, response) => {
        const ids = body(request).orderedIds;
        await storage.transaction(async (tx) => {
          const all = await collection().list({}, { tx });
          const known = new Set(all.map((t) => t.id));
          if (
            !Array.isArray(ids) ||
            ids.length !== known.size ||
            new Set(ids).size !== ids.length ||
            !ids.every((id) => typeof id === 'string' && known.has(id))
          )
            throw new ApiError(
              400,
              'tables.invalidOrder',
              'The new order has to list every table exactly once.',
            );
          for (const [index, id] of (ids as string[]).entries())
            await collection().update(id, { sortOrder: index }, { tx });
        });
        changed(null);
        response.status(204).end();
      },
    });

    const provider: TablesProvider = {
      listTables: () => list(),
      getTable: async (id, tx) => {
        const record = await collection().get(id, { tx });
        return record === null ? null : view(record);
      },
    };
    context.capabilities.provide<TablesProvider>('tables@1', provider);
  },
};

export default tables;
