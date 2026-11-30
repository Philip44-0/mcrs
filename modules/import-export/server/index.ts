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
  includeSensitive = false,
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
    if (section.sensitive === true && !includeSensitive) continue; // only when the admin asks
    chosen.push([module, section]);
  }
  for (const moduleId of byModule.keys())
    log.warn(`an export section names "${moduleId}", which is not installed; left out`);
  return chosen;
}

/**
 * The export file (spec 15): every section with the module's version, schema and checksum. Sensitive
 * sections only with `includeSensitive`.
 */
export async function buildExport(
  modules: readonly InstalledModule[],
  sections: readonly ExportSection[],
  log: Log,
  { includeSensitive = false, now = new Date() }: { includeSensitive?: boolean; now?: Date } = {},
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
  for (const [module, section] of exportSections(modules, sections, log, includeSensitive)) {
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
 * with the export file as a download. Sensitive sections (users) only with `?sensitive=true`.
 */
const importExport: ServerModule = {
  register(context) {
    context.routes.add({
      method: 'GET',
      path: '/export',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const sections = context.capabilities.getAll<ExportSection>('export.section@1');
        const includeSensitive = request.query.sensitive === 'true';
        const container = await buildExport(context.modules, sections, context.log, {
          includeSensitive,
        });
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
