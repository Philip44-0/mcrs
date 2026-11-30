import {
  ApiError,
  type BaseRecord,
  type CollectionDef,
  type ExportSection,
  type ImportMode,
  type StorageProvider,
  type Tx,
} from '@mcrs/shared';

/** What a collection looks like in the export file: its active records, with the id and their fields. */
export type CollectionRows = Record<string, Array<Record<string, unknown>>>;

export interface CollectionSectionOptions {
  /**
   * Brings data from an older schema to the current one (spec 15). Without it, only data of the current
   * schema can be imported.
   */
  migrate?(data: unknown, fromSchema: number): unknown;
  /** The current schema of the section, as in the manifest's `schemaVersion`. Default 1. */
  schema?: number;
  /** The data is sensitive: exported only when the admin asks for it (see `ExportSection.sensitive`). */
  sensitive?: boolean;
  /** See `ExportSection.checkImport`: a last check inside the import's transaction. */
  checkImport?(tx: Tx): Promise<void>;
  /** See `ExportSection.afterImport`: runs once the import is kept. */
  afterImport?(): Promise<void>;
}

const invalid = (message: string) => new ApiError(400, 'import.invalidData', message);

/**
 * The usual `export.section@1` of a module that keeps its data in collections: the section is
 * `{ <collection name>: [records] }` with the active records of every collection (the id and the
 * declared fields; the storage's own fields `createdAt`, `updatedAt`, `rev` start fresh on import).
 *
 * - `replace` deletes every record of the collections (removed ones too) and inserts the file's.
 * - `merge` inserts records with a new id and overwrites the fields of records with a known id (a
 *   removed one is brought back).
 *
 * A collection that is missing in the data is left alone; one the module does not have, or a record
 * without an id, throws `ApiError(400, 'import.invalidData')`. Unique fields are checked by the storage
 * as usual: a clash throws, and the whole import is undone.
 */
export function collectionSection(
  moduleId: string,
  storage: StorageProvider,
  collections: readonly CollectionDef[],
  options: CollectionSectionOptions = {},
): ExportSection {
  const byName = new Map(collections.map((definition) => [definition.name, definition]));
  const current = options.schema ?? 1;

  const fieldsOf = (definition: CollectionDef, record: Record<string, unknown>) => {
    const fields: Record<string, unknown> = {};
    for (const name of Object.keys(definition.fields))
      if (record[name] !== undefined) fields[name] = record[name];
    return fields;
  };

  const rowsOf = (data: unknown): Array<[CollectionDef, Array<Record<string, unknown>>]> => {
    if (typeof data !== 'object' || data === null || Array.isArray(data))
      throw invalid(`The section of "${moduleId}" has to be an object of collections.`);
    return Object.entries(data as Record<string, unknown>).map(([name, rows]) => {
      const definition = byName.get(name);
      if (definition === undefined) throw invalid(`"${moduleId}" has no collection "${name}".`);
      if (!Array.isArray(rows)) throw invalid(`"${name}" has to be a list of records.`);
      for (const row of rows)
        if (
          typeof row !== 'object' ||
          row === null ||
          typeof (row as Record<string, unknown>).id !== 'string'
        )
          throw invalid(`Every record of "${name}" needs an "id".`);
      return [definition, rows as Array<Record<string, unknown>>];
    });
  };

  return {
    moduleId,
    sensitive: options.sensitive === true,
    checkImport: options.checkImport,
    afterImport: options.afterImport,

    async exportData() {
      const data: CollectionRows = {};
      for (const definition of collections) {
        const records = await storage.collection(definition.name).list();
        data[definition.name] = records.map((record) => ({
          id: record.id,
          ...fieldsOf(definition, record as unknown as Record<string, unknown>),
        }));
      }
      return data;
    },

    async importData(data: unknown, mode: ImportMode, tx: Tx) {
      for (const [definition, rows] of rowsOf(data)) {
        const collection = storage.collection<BaseRecord>(definition.name);
        if (mode === 'replace') {
          for (const record of await collection.list({ includeDeleted: true }, { tx }))
            await collection.purge(record.id, { tx });
        }
        for (const row of rows) {
          const id = row.id as string;
          const fields = fieldsOf(definition, row);
          const existing =
            mode === 'merge' ? await collection.get(id, { tx, includeDeleted: true }) : null;
          if (existing === null) {
            await collection.insert({ id, ...fields } as never, { tx });
            continue;
          }
          if (existing.deletedAt !== null) await collection.restore(id, { tx });
          await collection.update(id, fields as never, { tx });
        }
      }
    },

    migrate(data: unknown, fromSchema: number) {
      if (fromSchema === current) return data;
      if (options.migrate !== undefined && fromSchema < current)
        return options.migrate(data, fromSchema);
      throw invalid(`"${moduleId}" cannot read data of schema ${fromSchema} (it has ${current}).`);
    },
  };
}
