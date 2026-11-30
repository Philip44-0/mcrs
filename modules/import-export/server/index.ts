import type { ApiRequest, InstalledModule, ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  EXPORT_FILE_EXTENSION,
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  EXPORT_MEDIA_TYPE,
  checksumOf,
  fingerprintOf,
  shortFingerprint,
  type AuthProvider,
  type AuthUser,
  type ExportContainer,
  type ExportSection,
  type ImportReport,
  type ImportRequest,
  type ImportResult,
  type LiveProvider,
  type StorageProvider,
} from '@mcrs/shared';
import { PendingImports, parseContainer, planImport, runImport } from './import';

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
 * The uploaded file as text. The client sends it as `application/octet-stream`, so the JSON parser of
 * the core (with its small limit) leaves it alone and this reads it with the module's own limit.
 */
async function readFile(request: ApiRequest, maxBytes: number): Promise<string> {
  if (request.body !== undefined) return JSON.stringify(request.body); // sent as small JSON after all
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes)
      throw new ApiError(413, 'import.tooLarge', `The file is larger than ${maxBytes} bytes.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The import-export module (spec 15), admins only:
 *
 * - `GET /export`: the export file as a download. Sensitive sections (users) only with `?sensitive=true`.
 * - `POST /dry-run` with the file as the body: the compatibility report and a token. Nothing changes.
 * - `POST /import` with `{ token, mode, includeSensitive?, password }`: imports exactly that file in one
 *   transaction, after checking the admin's password again. Then every open screen reloads
 *   (`live.reset`).
 */
const importExport: ServerModule = {
  register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const auth = context.capabilities.get<AuthProvider>('auth@1');
    const live = context.capabilities.tryGet<LiveProvider>('live@1');
    const maxBytes = Number(context.config.maxFileMb ?? 20) * 1024 * 1024;
    const pending = new PendingImports();
    const sections = () => context.capabilities.getAll<ExportSection>('export.section@1');
    const userOf = (response: { locals: Record<string, unknown> }) =>
      response.locals.user as AuthUser;

    context.routes.add({
      method: 'GET',
      path: '/export',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const includeSensitive = request.query.sensitive === 'true';
        const container = await buildExport(context.modules, sections(), context.log, {
          includeSensitive,
        });
        const day = container.created.slice(0, 10);
        response
          // attachment() sets a type from the extension, so the media type comes after it
          .attachment(`mcrs-export-${day}${EXPORT_FILE_EXTENSION}`)
          .type(EXPORT_MEDIA_TYPE)
          .send(JSON.stringify(container, null, 2));
      },
    });

    context.routes.add({
      method: 'POST',
      path: '/dry-run',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const file = parseContainer(await readFile(request, maxBytes));
        const plan = planImport(file, context.modules, sections());
        const answer: ImportReport = {
          token: pending.add(userOf(response).id, plan),
          ...plan.report,
        };
        response.json(answer);
      },
    });

    context.routes.add({
      method: 'POST',
      path: '/import',
      access: { roles: ['admin'] },
      handler: async (request, response) => {
        const body = (request.body ?? {}) as Partial<ImportRequest>;
        if (typeof body.token !== 'string' || (body.mode !== 'replace' && body.mode !== 'merge'))
          throw new ApiError(400, 'request.invalid', 'The import needs "token" and "mode".');
        const user = userOf(response);
        const confirmed =
          typeof body.password === 'string' &&
          auth.checkPassword !== undefined &&
          (await auth.checkPassword(user.id, body.password));
        if (!confirmed)
          throw new ApiError(
            403,
            'import.passwordRequired',
            'Please enter your password correctly to confirm the import.',
          );
        const plan = pending.take(body.token, user.id);
        const imported = await runImport(storage, plan, body.mode, body.includeSensitive === true);
        context.log.info(
          `import (${body.mode}) by ${user.username}: ${imported.join(', ') || 'nothing'}`,
        );
        live?.publish('live.reset'); // every open screen loads its data again
        const answer: ImportResult = { imported };
        response.json(answer);
      },
    });
  },
};

export default importExport;
