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
