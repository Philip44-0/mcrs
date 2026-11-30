import type { InstalledModule, ServerModule } from '@mcrs/core-server';
import {
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  checksumOf,
  fingerprintOf,
  shortFingerprint,
  type ExportContainer,
  type ExportSection,
} from '@mcrs/shared';

interface Log {
  warn(message: string): void;
}

/**
 * The sections that go into the file: one per installed module with `"exportable": true` that
 * provides `export.section@1`. A section of a module that is not exportable is left out, and so is an
 * exportable module without a section; both are logged.
 */
export function exportSections(
  modules: readonly InstalledModule[],
  sections: readonly ExportSection[],
  log: Log,
): Array<[InstalledModule, ExportSection]> {
  const byModule = new Map(sections.map((section) => [section.moduleId, section]));
  const chosen: Array<[InstalledModule, ExportSection]> = [];
  for (const module of modules) {
    const section = byModule.get(module.id);
    byModule.delete(module.id);
    if (module.manifest.exportable !== true) {
      if (section !== undefined)
        log.warn(`"${module.id}" provides an export section but is not "exportable"; left out`);
      continue;
    }
    if (section === undefined) {
      log.warn(`"${module.id}" is "exportable" but provides no export.section@1; left out`);
      continue;
    }
    chosen.push([module, section]);
  }
  for (const moduleId of byModule.keys())
    log.warn(`an export section names "${moduleId}", which is not installed; left out`);
  return chosen;
}

/** The export file (spec 15): every section with the module's version, schema and checksum. */
export async function buildExport(
  modules: readonly InstalledModule[],
  sections: readonly ExportSection[],
  log: Log,
  now: Date = new Date(),
): Promise<ExportContainer> {
  const container: ExportContainer = {
    format: EXPORT_FORMAT,
    version: EXPORT_FORMAT_VERSION,
    created: now.toISOString(),
    fingerprint: shortFingerprint(
      fingerprintOf(modules.map((module) => ({ id: module.id, version: module.manifest.version }))),
    ),
    modules: {},
  };
  for (const [module, section] of exportSections(modules, sections, log)) {
    const data = await section.exportData();
    container.modules[module.id] = {
      version: module.manifest.version,
      schema: module.manifest.schemaVersion ?? 1,
      checksum: checksumOf(data),
      data,
    };
  }
  return container;
}

/**
 * The import-export module (spec 15). This part: `GET /api/import-export/export` (admins only) answers
 * with the export file as a download.
 */
const importExport: ServerModule = {
  register(context) {
    context.routes.add({
      method: 'GET',
      path: '/export',
      access: { roles: ['admin'] },
      handler: async (_request, response) => {
        const sections = context.capabilities.getAll<ExportSection>('export.section@1');
        const container = await buildExport(context.modules, sections, context.log);
        const day = container.created.slice(0, 10);
        response
          .type('application/json')
          .attachment(`mcrs-export-${day}.json`)
          .send(JSON.stringify(container, null, 2));
      },
    });
  },
};

export default importExport;
