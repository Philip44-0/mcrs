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

/** The most a module's personal settings can hold, in bytes of JSON (spec 12.2, #237). */
export const MAX_PERSONAL_BYTES = 16 * 1024;

/** How many modules' personal settings one user can have saved on the server. */
export const MAX_PERSONAL_MODULES = 50;

/** One module's personal settings of the logged-in user, as `GET /api/settings/_me` shows them. */
export interface PersonalSettingsEntry {
  values: Record<string, unknown>;
  /** Goes up with every change; send it back as `ifRev` to notice a change made on another phone. */
  rev: number;
}

/** `GET /api/settings/_me` answers with this: by settings id (a module id, or for example `features`). */
export interface PersonalSettingsAnswer {
  modules: Record<string, PersonalSettingsEntry>;
}

/** `PUT /api/settings/_me/:moduleId` answers with this. */
export interface PersonalSettingsSaved extends PersonalSettingsEntry {
  moduleId: string;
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

/** What an admin decided about one feature (spec 11.7): see `FeatureFlags` in `@mcrs/core-client`. */
export interface FeatureSetting {
  /** False: nobody can use it, waiters cannot turn it on, and the server refuses it. */
  allowed: boolean;
  /** What a phone that did not choose uses. */
  defaultOn: boolean;
}

/** `GET` and `PUT /api/settings/_features` (spec 12.2): the settings of the features by id. */
export interface FeaturesAnswer {
  features: Record<string, FeatureSetting>;
}

/**
 * The capability `features@1` (spec 12.2), provided by the settings module and optional for other
 * modules: they ask it before they do something a feature switch can turn off, because hiding a
 * button is never the only protection. Without it every feature is allowed.
 */
export interface FeaturesProvider {
  /** Whether the admin allows the feature; true for one nobody has decided about. */
  allowed(featureId: string): Promise<boolean>;
  /** Throws 403 `features.off` (`details.feature`) when the feature is not allowed. */
  require(featureId: string): Promise<void>;
}
