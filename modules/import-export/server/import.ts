import { randomUUID } from 'node:crypto';
import type { InstalledModule } from '@mcrs/core-server';
import {
  ApiError,
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  checksumOf,
  fingerprintOf,
  shortFingerprint,
  type ExportContainer,
  type ExportModuleSection,
  type ExportSection,
  type ImportMode,
  type ImportReport,
  type ImportSectionReport,
  type StorageProvider,
} from '@mcrs/shared';

const invalidFile = (message: string) => new ApiError(400, 'import.invalidFile', message);

/** Reads the uploaded text as an export file, or throws 400 `import.invalidFile`. */
export function parseContainer(text: string): ExportContainer {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalidFile('The file is not JSON.');
  }
  const file = value as Partial<ExportContainer> | null;
  if (typeof file !== 'object' || file === null || file.format !== EXPORT_FORMAT)
    throw invalidFile('The file is not an MCRS export.');
  if (file.version !== EXPORT_FORMAT_VERSION)
    throw invalidFile(`Export format version ${String(file.version)} is not supported.`);
  if (typeof file.modules !== 'object' || file.modules === null || Array.isArray(file.modules))
    throw invalidFile('The file has no "modules".');
  for (const [moduleId, section] of Object.entries(file.modules)) {
    const s = section as Partial<ExportModuleSection> | null;
    if (
      typeof s !== 'object' ||
      s === null ||
      typeof s.version !== 'string' ||
      typeof s.schema !== 'number' ||
      typeof s.checksum !== 'string' ||
      !('data' in s)
    )
      throw invalidFile(`The section "${moduleId}" is incomplete.`);
  }
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_FORMAT_VERSION,
    created: String(file.created ?? ''),
    fingerprint: String(file.fingerprint ?? ''),
    modules: file.modules,
  };
}

/** What the dry run found out, and the data ready to be written (migrated where needed). */
export interface Plan {
  report: Omit<ImportReport, 'token'>;
  /** The sections that would be imported, with their data in the current schema. */
  ready: Array<{ section: ExportSection; data: unknown; sensitive: boolean }>;
}

/**
 * The dry run (spec 15): checks every section of the file against the installed modules. Nothing is
 * written. A section's data is migrated here already, so a migration that fails shows up as
 * `incompatible` before anything changes.
 */
export function planImport(
  file: ExportContainer,
  modules: readonly InstalledModule[],
  sections: readonly ExportSection[],
): Plan {
  const installed = new Map(
    modules
      .filter((module) => module.manifest.exportable === true)
      .flatMap((module) => {
        const section = sections.find((candidate) => candidate.moduleId === module.id);
        return section === undefined ? [] : [[module.id, { module, section }] as const];
      }),
  );
  const reports: ImportSectionReport[] = [];
  const ready: Plan['ready'] = [];

  for (const [moduleId, entry] of Object.entries(file.modules)) {
    const target = installed.get(moduleId);
    const report: ImportSectionReport = {
      moduleId,
      status: 'compatible',
      sensitive: target?.section.sensitive === true,
      fileVersion: entry.version,
      fileSchema: entry.schema,
    };
    reports.push(report);
    if (target === undefined) {
      report.status = 'notInstalled';
      continue;
    }
    const schema = target.module.manifest.schemaVersion ?? 1;
    report.installedVersion = target.module.manifest.version;
    report.installedSchema = schema;
    if (checksumOf(entry.data) !== entry.checksum) {
      report.status = 'checksumFailed';
      continue;
    }
    if (entry.schema > schema) {
      report.status = 'incompatible';
      continue;
    }
    let data = entry.data;
    if (entry.schema < schema) {
      try {
        data = target.section.migrate(entry.data, entry.schema);
        report.status = 'needsMigration';
      } catch {
        report.status = 'incompatible';
        continue;
      }
    }
    ready.push({ section: target.section, data, sensitive: report.sensitive });
  }

  for (const [moduleId, { module, section }] of installed)
    if (!(moduleId in file.modules))
      reports.push({
        moduleId,
        status: 'missingInFile',
        sensitive: section.sensitive === true,
        installedVersion: module.manifest.version,
        installedSchema: module.manifest.schemaVersion ?? 1,
      });

  const here = shortFingerprint(
    fingerprintOf(modules.map((module) => ({ id: module.id, version: module.manifest.version }))),
  );
  return {
    report: {
      created: file.created,
      fingerprint: file.fingerprint,
      sameInstallation: file.fingerprint === here,
      sections: reports,
      importable: !reports.some(
        (report) => report.status === 'incompatible' || report.status === 'checksumFailed',
      ),
    },
    ready,
  };
}

/**
 * Writes a plan in one transaction: `importData` of every section (sensitive ones only with
 * `includeSensitive`), then every section's `checkImport`. Anything that throws undoes all of it. Then
 * `afterImport` of the written sections. Returns the ids of the written modules.
 */
export async function runImport(
  storage: StorageProvider,
  plan: Plan,
  mode: ImportMode,
  includeSensitive: boolean,
): Promise<string[]> {
  if (!plan.report.importable)
    throw new ApiError(
      409,
      'import.notImportable',
      'The file has sections that cannot be imported (damaged or incompatible).',
    );
  const chosen = plan.ready.filter((entry) => includeSensitive || !entry.sensitive);
  await storage.transaction(async (tx) => {
    for (const { section, data } of chosen) await section.importData(data, mode, tx);
    for (const { section } of chosen) await section.checkImport?.(tx);
  });
  for (const { section } of chosen) await section.afterImport?.();
  return chosen.map(({ section }) => section.moduleId);
}

/** Dry runs waiting for their confirmation: one per admin, for a limited time. */
export class PendingImports {
  private readonly byToken = new Map<string, { userId: string; plan: Plan; expires: number }>();

  constructor(
    private readonly lifetimeMs = 30 * 60 * 1000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Keeps the plan for this user (replacing an earlier one) and returns its token. */
  add(userId: string, plan: Plan): string {
    this.prune();
    for (const [token, entry] of this.byToken)
      if (entry.userId === userId) this.byToken.delete(token);
    const token = randomUUID();
    this.byToken.set(token, { userId, plan, expires: this.now() + this.lifetimeMs });
    return token;
  }

  /** The plan of this token if it belongs to this user and has not expired; it is used up. */
  take(token: string, userId: string): Plan {
    this.prune();
    const entry = this.byToken.get(token);
    if (entry === undefined || entry.userId !== userId)
      throw new ApiError(
        410,
        'import.expired',
        'This dry run is no longer available. Please choose the file again.',
      );
    this.byToken.delete(token);
    return entry.plan;
  }

  private prune(): void {
    const now = this.now();
    for (const [token, entry] of this.byToken) if (entry.expires <= now) this.byToken.delete(token);
  }
}
