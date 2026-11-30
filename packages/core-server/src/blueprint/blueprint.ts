import path from 'node:path';
import type { McrsConfig, ModuleManifest } from '@mcrs/shared';
import type { Problem } from '../common';
import { planModules } from '../plan';
import { readJsonFile } from './read-json';
import { resolveModuleDir, type ModuleSource } from './resolve-module';
import { validateConfig, validateManifest, validateModuleConfig } from './validate';

export interface LoadedModule {
  id: string;
  /** Absolute path of the module folder. */
  dir: string;
  /** Absolute path of the module's module.json. */
  manifestFile: string;
  manifest: ModuleManifest;
  /** The module's config block, validated, with defaults applied. */
  config: Record<string, unknown>;
  /** Where the module came from. For messages only; the module's identity is its id and version. */
  source: ModuleSource;
}

/** Everything that was read from mcrs.config.json and the module.json files. */
export interface Blueprint {
  configFile: string;
  config: McrsConfig;
  /** The modules in the order of mcrs.config.json. */
  modules: LoadedModule[];
  /** The modules in the order they have to be started: providers before the modules that need them. */
  loadOrder: LoadedModule[];
  /** Every provided capability with the ids of the modules that provide it. */
  capabilities: Map<string, string[]>;
}

export interface BlueprintResult {
  /** The blueprint, or null when there are errors. */
  blueprint: Blueprint | null;
  errors: Problem[];
  warnings: Problem[];
}

/** What a running MCRS cannot do without (spec 2, "Required module"): storage, auth and settings. */
export const REQUIRED_CAPABILITIES: readonly string[] = ['storage@1', 'auth@1', 'settings@1'];

/**
 * Reads mcrs.config.json and the module.json of every listed module and validates them.
 * Modules can come from a folder (`path`) or from an npm package (`package`).
 * Then it checks that every capability a module needs is provided and works out the start order.
 * All problems are collected, so the caller can report them in one go.
 *
 * `required`: capabilities that some installed module has to provide (the server passes
 * `REQUIRED_CAPABILITIES`: a storage module, auth and settings, spec 2).
 */
export async function loadBlueprint(
  configFile: string,
  options: { required?: readonly string[] } = {},
): Promise<BlueprintResult> {
  const file = path.resolve(configFile);
  const errors: Problem[] = [];
  const warnings: Problem[] = [];

  const read = await readJsonFile(file);
  if (!read.ok) return { blueprint: null, errors: [read.problem], warnings };

  const validated = validateConfig(file, read.value);
  errors.push(...validated.errors);
  warnings.push(...validated.warnings);
  if (validated.value === null) return { blueprint: null, errors, warnings };

  const config = validated.value;
  const baseDir = path.dirname(file);
  const modules: LoadedModule[] = [];

  for (const [index, entry] of config.modules.entries()) {
    const where = `modules[${index}]`;

    const resolved = await resolveModuleDir(entry, baseDir);
    if (!resolved.ok) {
      errors.push({ file, path: `${where}.${resolved.path}`, message: resolved.message });
      continue;
    }
    const { dir, source } = resolved.value;
    const manifestFile = path.join(dir, 'module.json');

    const manifestRead = await readJsonFile(manifestFile);
    if (!manifestRead.ok) {
      const { problem } = manifestRead;
      errors.push({
        ...problem,
        message: `${problem.message} (module "${entry.id}", listed at ${where} in ${path.basename(file)})`,
      });
      continue;
    }

    const manifest = validateManifest(manifestFile, manifestRead.value);
    errors.push(...manifest.errors);
    warnings.push(...manifest.warnings);
    if (manifest.value === null) continue;

    if (manifest.value.id !== entry.id) {
      errors.push({
        file: manifestFile,
        path: 'id',
        message: `is "${manifest.value.id}", but ${path.basename(file)} lists this module as "${entry.id}"`,
      });
      continue;
    }

    if (source.kind === 'package') {
      const packageFile = path.join(dir, 'package.json');
      const packageRead = await readJsonFile(packageFile);
      const packageVersion = packageRead.ok
        ? (packageRead.value as { version?: unknown } | null)?.version
        : undefined;
      if (typeof packageVersion === 'string' && packageVersion !== manifest.value.version) {
        warnings.push({
          file: packageFile,
          path: 'version',
          message: `is "${packageVersion}", but module.json says "${manifest.value.version}" (the version in module.json is the one that counts)`,
        });
      }
    }

    const moduleConfig = validateModuleConfig(
      file,
      manifest.value,
      entry.config,
      `${where}.config`,
    );
    errors.push(...moduleConfig.errors);
    warnings.push(...moduleConfig.warnings);
    if (moduleConfig.value === null) continue;

    modules.push({
      id: entry.id,
      dir,
      manifestFile,
      manifest: manifest.value,
      config: moduleConfig.value,
      source,
    });
  }

  // Dependencies are only checked when every module was read, otherwise one broken module would
  // also show up as "missing" for everything that needs it.
  if (errors.length > 0) return { blueprint: null, errors, warnings };

  const plan = planModules(modules);
  for (const capability of options.required ?? [])
    if (!plan.capabilities.has(capability))
      errors.push({
        file,
        path: 'modules',
        message: `MCRS needs a module that provides "${capability}" (a required module), but none is installed`,
      });
  errors.push(...plan.errors);
  warnings.push(...plan.warnings);
  if (errors.length > 0) return { blueprint: null, errors, warnings };

  return {
    blueprint: {
      configFile: file,
      config,
      modules,
      loadOrder: plan.order,
      capabilities: plan.capabilities,
    },
    errors,
    warnings,
  };
}
