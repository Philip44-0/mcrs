/**
 * The contract of the `settings@1` capability (spec 12.2): global settings of the modules, stored on
 * the server, admin only, validated against each module's configSchema.
 */
export interface SettingsProvider {
  /**
   * The global settings of a module: what an admin saved, or, while nothing was saved, the module's
   * config block from mcrs.config.json (with defaults). Null for a module without configSchema.
   */
  get(moduleId: string): Promise<Record<string, unknown> | null>;
}

/** `GET` and `PUT /api/settings/:moduleId` answer with this. */
export interface GlobalSettingsAnswer {
  moduleId: string;
  values: Record<string, unknown>;
  /** `stored`: saved by an admin; `config`: taken from mcrs.config.json because nothing was saved. */
  source: 'stored' | 'config';
}

/** A module in the module overview (`GET /api/settings/_modules`). */
export interface ModuleOverviewEntry {
  id: string;
  name: string;
  version: string;
  parts: string[];
  /** Capability names, for example `storage@1`. */
  provides: string[];
  requires: string[];
  optional: string[];
}

/** `GET /api/settings/_modules` (admin): what is installed, with both full fingerprints. */
export interface ModuleOverview {
  fingerprint: string;
  clientFingerprint: string;
  modules: ModuleOverviewEntry[];
}
