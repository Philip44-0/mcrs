#!/usr/bin/env node
/**
 * Writes apps/client/src/app/modules.generated.ts from mcrs.config.json (spec 4.1 and 11.1): one
 * import per installed module with a client part, so that modules which are not installed are not
 * in the bundle at all.
 *
 * - Modules in the repository's modules/ folder are imported through the path alias
 *   `@mcrs/modules/<folder>` (apps/client/tsconfig.json maps it to modules/<folder>/client/index.ts).
 * - Other folders (`path` outside modules/) are imported with a relative path to client/index.ts.
 * - npm packages (`package`) are imported as `<package>/client`.
 * - Modules without "client" in `parts` are skipped. Modules that cannot be found are skipped with a
 *   warning (the server reports them when it starts). A module that lists "client" but has no
 *   client/index.ts stops the generator.
 * - The boot scripts of the included modules (`client/boot.js`, plain scripts that have to run before
 *   the app is drawn, spec 11.4) become one file, `boot.js`, which index.html loads in <head>.
 *
 * The client part exports its `ClientModule` as default export.
 *
 * Usage: node tools/gen-client-modules.mjs [--config <file>] [--out <file>]
 * Without --config, MCRS_CONFIG or the mcrs.config.json in the repository root is used.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Also copies the language files of every included module (`<module>/i18n/<lang>.json`) to
 * `i18nDir/<id>/<lang>.json`, which the client build serves as `i18n/<id>/<lang>.json` (spec 11.5),
 * and the public files of every included module (`<module>/public/**`, for example a web manifest
 * and icons) to `publicDir/<id>/`, which the build serves as `/<id>/...`. Writes `publicDir/boot.js`
 * (served as `/boot.js`) with the boot scripts of the included modules (`bootScripts`: their ids).
 *
 * @param {{ configFile: string, outFile: string, i18nDir?: string, publicDir?: string, repoRoot?: string, warn?: (message: string) => void }} options
 * @returns {Promise<{ written: boolean, modules: Array<{ id: string, version: string, specifier: string }>, languageFiles: string[], publicFiles: string[], bootScripts: string[] }>}
 */
export async function generate({
  configFile,
  outFile,
  i18nDir = path.join(path.dirname(outFile), '..', 'i18n.generated'),
  publicDir = path.join(path.dirname(outFile), '..', 'public.generated'),
  repoRoot = REPO_ROOT,
  warn = console.warn,
}) {
  const config = await readJson(configFile, 'the config');
  const entries = Array.isArray(config.modules) ? config.modules : [];
  const configDir = path.dirname(configFile);
  const modulesDir = path.join(repoRoot, 'modules');

  const included = [];
  const skipped = [];
  const folders = new Map(); // id -> folder, for the language files
  for (const entry of entries) {
    const id = String(entry?.id ?? '?');
    const found = locate(entry, configDir);
    if (found === null) {
      const source = entry?.package ?? entry?.path ?? '(no source)';
      warn(
        `gen-client-modules: module "${id}" (${source}) was not found and is left out of the client`,
      );
      skipped.push(`${id}: not found`);
      continue;
    }

    const manifest = await readJson(path.join(found.dir, 'module.json'), `module "${id}"`);
    const parts = Array.isArray(manifest.parts) ? manifest.parts : [];
    if (!parts.includes('client')) {
      skipped.push(`${id}: server only`);
      continue;
    }

    let specifier;
    if (found.kind === 'package') {
      specifier = `${entry.package}/client`;
    } else {
      const entryFile = path.join(found.dir, 'client', 'index.ts');
      if (!existsSync(entryFile))
        throw new Error(`module "${id}" lists "client" in parts, but ${entryFile} does not exist`);
      const relative = path.relative(modulesDir, found.dir);
      specifier =
        !relative.startsWith('..') && !path.isAbsolute(relative) && !relative.includes(path.sep)
          ? `@mcrs/modules/${relative}`
          : importPath(path.dirname(outFile), path.join(found.dir, 'client', 'index'));
    }
    included.push({
      id: String(manifest.id ?? id),
      version: String(manifest.version ?? '0.0.0'),
      specifier,
    });
    folders.set(String(manifest.id ?? id), found.dir);
  }

  // The core's own texts (start page, area home, mismatch screen) travel as the pseudo-module _core.
  const core = path.join(repoRoot, 'packages', 'core-client');
  if (existsSync(path.join(core, 'i18n'))) folders.set('_core', core);
  const languageFiles = await copyLanguages(folders, i18nDir);
  const modulePublic = new Map([...folders].filter(([id]) => id !== '_core'));
  const boot = await bootScript(modulePublic);
  const publicFiles = await copyPublic(modulePublic, publicDir, { [BOOT_FILE]: boot.text });
  const text = render(included, skipped);
  const result = { modules: included, languageFiles, publicFiles, bootScripts: boot.modules };
  const previous = existsSync(outFile) ? await readFile(outFile, 'utf8') : null;
  if (previous === text) return { written: false, ...result };
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, text);
  return { written: true, ...result };
}

/** A module's boot script, relative to its folder, and the file the page loads (spec 11.4). */
const MODULE_BOOT_SCRIPT = path.join('client', 'boot.js');
const BOOT_FILE = 'boot.js';

/**
 * Joins the boot scripts (`client/boot.js`) of the included modules, in config order, into the text
 * of `boot.js`, which index.html loads in <head> before the app is drawn (for example the theme
 * chosen on this device). Each runs in a function of its own, so one that fails neither stops the
 * others nor leaves names behind. Without any, the file only has its comment, so the page never asks
 * for a file that is missing. A boot script that is not a valid script stops the generator.
 */
async function bootScript(folders) {
  const lines = [
    '// Generated by tools/gen-client-modules.mjs from mcrs.config.json. Do not edit: the boot',
    '// scripts (client/boot.js) of the installed modules, run in <head> before the app is drawn.',
  ];
  const modules = [];
  for (const [id, dir] of folders) {
    const file = path.join(dir, MODULE_BOOT_SCRIPT);
    if (!existsSync(file)) continue;
    const source = await readFile(file, 'utf8');
    try {
      new Script(source, { filename: file }); // compiles it without running it
    } catch (error) {
      throw new Error(`module "${id}": ${file} is not a valid script (${error.message})`);
    }
    modules.push(id);
    lines.push(
      '',
      `// ${id}`,
      'try {',
      '  (function () {',
      source.trimEnd(),
      '  })();',
      '} catch (error) {',
      `  console.error(${quote(`MCRS: the boot script of module "${id}" failed`)}, error);`,
      '}',
    );
  }
  return { text: `${lines.join('\n')}\n`, modules };
}

/**
 * Copies `<folder>/i18n/*.json` of every module to `<target>/<id>/`, and removes what belongs to no
 * module any more. Unchanged files are not written again (so a running dev server does not reload).
 */
async function copyLanguages(folders, target) {
  const wanted = new Map();
  for (const [id, dir] of folders) {
    const source = path.join(dir, 'i18n');
    if (!existsSync(source)) continue;
    for (const name of await readdir(source)) {
      if (!/^[a-z]{2,3}(-[A-Za-z0-9]+)?\.json$/.test(name)) continue;
      wanted.set(path.join(target, id, name), await readFile(path.join(source, name), 'utf8'));
    }
  }
  if (existsSync(target)) {
    for (const id of await readdir(target)) {
      const dir = path.join(target, id);
      for (const name of existsSync(dir) ? await readdir(dir) : []) {
        const file = path.join(dir, name);
        if (!wanted.has(file)) await rm(file, { force: true });
      }
    }
  }
  for (const [file, text] of wanted) {
    const previous = existsSync(file) ? await readFile(file, 'utf8') : null;
    if (previous === text) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  return [...wanted.keys()]
    .map((file) => path.relative(target, file).split(path.sep).join('/'))
    .sort();
}

/**
 * Copies `<folder>/public/**` of every module to `<target>/<id>/`, writes the files of `own` (name ->
 * text) into `<target>` itself, and removes every other file there. Unchanged files are not written
 * again. Files are copied as bytes (icons). Returns the copied files of the modules.
 */
async function copyPublic(folders, target, own = {}) {
  await mkdir(target, { recursive: true }); // the client build expects the folder, even empty
  const wanted = new Map();
  for (const [id, dir] of folders) {
    const source = path.join(dir, 'public');
    if (!existsSync(source)) continue;
    for (const file of await filesIn(source))
      wanted.set(path.join(target, id, path.relative(source, file)), await readFile(file));
  }
  const copied = [...wanted.keys()];
  // Module ids have no ".", so a file such as boot.js never meets the folder of a module.
  for (const [name, text] of Object.entries(own))
    wanted.set(path.join(target, name), Buffer.from(text, 'utf8'));
  for (const file of await filesIn(target)) if (!wanted.has(file)) await rm(file, { force: true });
  await removeEmptyFolders(target);
  for (const [file, bytes] of wanted) {
    const previous = existsSync(file) ? await readFile(file) : null;
    if (previous !== null && previous.equals(bytes)) continue;
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  return copied.map((file) => path.relative(target, file).split(path.sep).join('/')).sort();
}

/** Removes the empty folders below `dir` (not `dir` itself). */
async function removeEmptyFolders(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    await removeEmptyFolders(full);
    if ((await readdir(full)).length === 0) await rm(full, { recursive: true, force: true });
  }
}

/** Every file below a folder (recursively). */
async function filesIn(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await filesIn(full)));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

/** The folder of a module, or null when it cannot be found. */
function locate(entry, configDir) {
  if (typeof entry?.path === 'string') {
    const dir = path.resolve(configDir, entry.path);
    return existsSync(path.join(dir, 'module.json')) ? { kind: 'path', dir } : null;
  }
  if (typeof entry?.package === 'string') {
    try {
      const require = createRequire(path.join(configDir, 'noop.js'));
      return {
        kind: 'package',
        dir: path.dirname(require.resolve(`${entry.package}/module.json`)),
      };
    } catch {
      return null;
    }
  }
  return null;
}

/** A relative import path with forward slashes, starting with ./ or ../ */
function importPath(fromDir, file) {
  const relative = path.relative(fromDir, file).split(path.sep).join('/');
  return relative.startsWith('.') ? relative : `./${relative}`;
}

async function readJson(file, what) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new Error(`cannot read ${what}: ${file} (${error.code ?? error.message})`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${what} is not valid JSON: ${file} (${error.message})`);
  }
}

const quote = (text) => `'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

function render(included, skipped) {
  const lines = [
    '// Generated by tools/gen-client-modules.mjs from mcrs.config.json. Do not edit: run',
    '// `npm run gen:modules` (it also runs before start, build, test and lint of the client).',
    "import type { ClientModule } from '@mcrs/core-client';",
    "import type { ModuleVersion } from '@mcrs/shared';",
    ...included.map((module, index) => `import module${index} from ${quote(module.specifier)};`),
    '',
    '/** The client parts of the installed modules, in the order of mcrs.config.json. */',
    `export const clientModules: ClientModule[] = [${included.map((_, index) => `module${index}`).join(', ')}];`,
    '',
    '/** Id and version of every installed module with a client part (for the handshake). */',
    included.length === 0
      ? 'export const clientModuleVersions: ModuleVersion[] = [];'
      : [
          'export const clientModuleVersions: ModuleVersion[] = [',
          ...included.map(
            (module) => `  { id: ${quote(module.id)}, version: ${quote(module.version)} },`,
          ),
          '];',
        ].join('\n'),
  ];
  if (skipped.length > 0)
    lines.push('', '// Not in the client:', ...skipped.map((note) => `// - ${note}`));
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------- command line

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argument = (name) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? undefined : process.argv[index + 1];
  };
  const configFile = path.resolve(
    argument('--config') ?? process.env.MCRS_CONFIG ?? path.join(REPO_ROOT, 'mcrs.config.json'),
  );
  const outFile = path.resolve(
    argument('--out') ?? path.join(REPO_ROOT, 'apps/client/src/app/modules.generated.ts'),
  );
  try {
    const { written, modules } = await generate({ configFile, outFile });
    console.log(
      `gen-client-modules: ${modules.length} client module(s)${written ? `, wrote ${path.relative(process.cwd(), outFile)}` : ', unchanged'}`,
    );
  } catch (error) {
    console.error(`gen-client-modules: ${error.message}`);
    process.exit(1);
  }
}
