import { sha256Hex } from './sha256';
import type { Tx } from './storage';

/**
 * Import and export (spec 15): the contract `export.section@1` and the export file.
 *
 * Every module with `"exportable": true` provides `export.section@1` (a multi capability). The
 * import-export module collects them and writes one file with a section per module.
 */

/** How an import treats the data that is already there: `replace` it, or `merge` the file into it. */
export type ImportMode = 'replace' | 'merge';

/** The contract `export.section@1`: one module's part of the export file. */
export interface ExportSection {
  /** The id of the module the section belongs to. */
  readonly moduleId: string;
  /**
   * True when the data is sensitive (users with their password hashes, for example). Such a section is
   * only exported when the admin asks for it.
   */
  readonly sensitive?: boolean;
  /** The module's data as plain JSON, in the format of the module's current `schemaVersion`. */
  exportData(): Promise<unknown>;
  /**
   * Writes `data` (already in the current format, see `migrate`) inside `tx`. `replace` removes the
   * module's data first; `merge` inserts what is new and overwrites what has the same id. Throws when
   * the data does not fit: the whole import is then undone.
   */
  importData(data: unknown, mode: ImportMode, tx: Tx): Promise<void>;
  /** Brings `data` from an older `fromSchema` to the current format. */
  migrate(data: unknown, fromSchema: number): unknown;
}

/** One module's section of the file. */
export interface ExportModuleSection {
  /** The module's version that wrote it. */
  version: string;
  /** The module's `schemaVersion` (1 when the manifest has none). */
  schema: number;
  /** `sha256:` and the hex SHA-256 of the canonical JSON of `data` (see `checksumOf`). */
  checksum: string;
  data: unknown;
}

/** The export file. */
export interface ExportContainer {
  format: 'mcrs-export';
  version: 1;
  /** When it was written (ISO 8601, UTC). */
  created: string;
  /** The fingerprint of the installation that wrote it (spec 9), first 12 characters. */
  fingerprint: string;
  modules: Record<string, ExportModuleSection>;
}

export const EXPORT_FORMAT = 'mcrs-export';
export const EXPORT_FORMAT_VERSION = 1;

/**
 * JSON with the keys of every object sorted (code unit order) and no spaces, so the same data always
 * gives the same text. `undefined` in objects is left out, as `JSON.stringify` does.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) sorted[key] = sortKeys(source[key]);
    return sorted;
  }
  return value;
}

/** The checksum of a section's data: `sha256:` and the hex SHA-256 of its canonical JSON. */
export function checksumOf(data: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(data))}`;
}
