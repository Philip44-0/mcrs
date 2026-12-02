import type { LoadedModule } from '../blueprint';
import type { CapabilityAccess } from '../module-api';
import { storageViewFor } from './storage-view';

interface Entry {
  moduleId: string;
  implementation: unknown;
}

/** Makes the view of a capability that one module gets. */
type ViewMaker = (moduleId: string, implementation: unknown) => unknown;

/**
 * Capabilities that every module gets its own view of, so that the core can keep it to its own part
 * (spec 7.1): `storage@1` only takes the module's own collections. The core itself (`find()`) and
 * the provider see the implementation as it is.
 */
export const MODULE_VIEWS: Readonly<Record<string, ViewMaker>> = { 'storage@1': storageViewFor };

/** The capabilities that modules offered while they registered, and the rules for using them. */
export class CapabilityStore {
  private readonly provided = new Map<string, Entry[]>();
  private readonly views: Readonly<Record<string, ViewMaker>>;
  private registering: string | null = null;

  /** `views`: the capabilities that each module gets its own view of. Default `MODULE_VIEWS`. */
  constructor(views: Readonly<Record<string, ViewMaker>> = MODULE_VIEWS) {
    this.views = views;
  }

  /** Names the module that is allowed to provide capabilities right now (null: nobody). */
  setRegistering(moduleId: string | null): void {
    this.registering = moduleId;
  }

  /** Offers a capability of the core itself (for example `live@1`), before any module registers. */
  provideCore(name: string, implementation: unknown): void {
    this.provided.set(name, [{ moduleId: '_core', implementation }]);
  }

  /** The capabilities a module has provided so far. */
  providedBy(moduleId: string): string[] {
    return [...this.provided]
      .filter(([, entries]) => entries.some((entry) => entry.moduleId === moduleId))
      .map(([name]) => name);
  }

  /** For the core: the (first) implementation of a capability, whoever provided it. */
  find<T>(name: string): T | undefined {
    return this.provided.get(name)?.[0]?.implementation as T | undefined;
  }

  /**
   * The view of the store that one module gets. It only allows what the module declared, and gives
   * the module its own view of the capabilities in `MODULE_VIEWS` (storage@1: its own collections).
   */
  accessFor(module: LoadedModule): CapabilityAccess {
    const id = module.id;
    const declared = new Set(
      (module.manifest.provides ?? []).map((item) => (typeof item === 'string' ? item : item.name)),
    );
    const required = new Set(module.manifest.requires ?? []);
    const optional = new Set(module.manifest.optional ?? []);
    const entriesOf = (name: string): Entry[] => this.provided.get(name) ?? [];

    // This module's views (MODULE_VIEWS), made once: every call gives the same object.
    const made = new Map<string, Map<unknown, unknown>>();
    const viewOf = (name: string, entry: Entry): unknown => {
      const make = this.views[name];
      if (make === undefined) return entry.implementation;
      let views = made.get(name);
      if (views === undefined) made.set(name, (views = new Map()));
      if (!views.has(entry.implementation))
        views.set(entry.implementation, make(id, entry.implementation));
      return views.get(entry.implementation);
    };

    const mustBeListed = (name: string, lists: Array<Set<string>>, where: string): void => {
      if (!lists.some((list) => list.has(name))) {
        throw new Error(`module "${id}" asks for "${name}" but does not list it in ${where}`);
      }
    };

    return {
      provide: (name, implementation) => {
        if (!declared.has(name)) {
          throw new Error(
            `module "${id}" provides "${name}" but does not declare it in "provides" of its module.json`,
          );
        }
        if (this.registering !== id) {
          throw new Error(
            `module "${id}" can only provide capabilities while it registers (inside register())`,
          );
        }
        if (entriesOf(name).some((entry) => entry.moduleId === id)) {
          throw new Error(`module "${id}" already provided "${name}"`);
        }
        this.provided.set(name, [...entriesOf(name), { moduleId: id, implementation }]);
      },

      get: <T>(name: string): T => {
        mustBeListed(name, [required], '"requires" (use tryGet() for optional capabilities)');
        const entries = entriesOf(name);
        if (entries.length === 0)
          throw new Error(`nothing provided "${name}" (module "${id}" requires it)`);
        if (entries.length > 1) {
          throw new Error(
            `"${name}" has several providers (${entries.map((entry) => entry.moduleId).join(', ')}); use getAll()`,
          );
        }
        return viewOf(name, entries[0] as Entry) as T;
      },

      tryGet: <T>(name: string): T | undefined => {
        mustBeListed(name, [required, optional], '"requires" or "optional"');
        const entries = entriesOf(name);
        if (entries.length > 1) {
          throw new Error(
            `"${name}" has several providers (${entries.map((entry) => entry.moduleId).join(', ')}); use getAll()`,
          );
        }
        const entry = entries[0];
        return entry === undefined ? undefined : (viewOf(name, entry) as T);
      },

      getAll: <T>(name: string): T[] => {
        mustBeListed(name, [required, optional], '"requires" or "optional"');
        return entriesOf(name).map((entry) => viewOf(name, entry) as T);
      },
    };
  }
}
