import { StorageError, ownerOfCollection, type StorageProvider } from '@mcrs/shared';

/**
 * The view of `storage@1` that one module gets (spec 7.1): `defineCollection()` and `collection()`
 * only take the module's own collections (`<moduleId>_<name>`); the name of another owner throws
 * `StorageError('invalid-collection')`. Everything else (`transaction()`, `migrate()`, members a
 * storage module adds) is the provider's own, so a transaction that one module starts can carry the
 * work of every module (the import runs all sections in one).
 *
 * Like the scoped views of routes, events and hooks, it keeps modules apart by contract. It is not a
 * security boundary: the server part of a module runs with the rights of the process (spec 4.1).
 *
 * A value that is not an object (only tests provide such a storage) is given as it is.
 */
export function storageViewFor<T>(moduleId: string, storage: T): T {
  if (typeof storage !== 'object' || storage === null) return storage;
  const provider = storage as unknown as StorageProvider;

  const ownOnly = (name: unknown): void => {
    if (typeof name === 'string' && ownerOfCollection(name) === moduleId) return;
    throw new StorageError(
      'invalid-collection',
      `module "${moduleId}" may only define and use its own collections ("${moduleId}_<name>"), not "${String(name)}"`,
      { collection: name, module: moduleId },
    );
  };

  const guarded: Pick<StorageProvider, 'defineCollection' | 'collection'> = {
    defineCollection: async (definition) => {
      // A definition without a name is the provider's to refuse, with its own message.
      const name: unknown = (definition as { name?: unknown } | null)?.name;
      if (typeof name === 'string') ownOnly(name);
      return provider.defineCollection(definition);
    },
    collection: (name) => {
      ownOnly(name);
      return provider.collection(name);
    },
  };

  // The provider's own methods run on the provider, not on the view (one bound copy each).
  const bound = new WeakMap<(...args: never[]) => unknown, unknown>();
  const source = storage as unknown as object;
  // The target is an empty object of its own, so that the view may differ from a provider whose
  // members cannot change (a frozen object): a proxy has to give the target's fixed members as they
  // are. Everything is read from the provider.
  return new Proxy(
    {},
    {
      get(_, property) {
        if (property === 'defineCollection' || property === 'collection') return guarded[property];
        const value: unknown = Reflect.get(source, property, source);
        if (typeof value !== 'function') return value;
        const method = value as (...args: never[]) => unknown;
        if (!bound.has(method)) bound.set(method, method.bind(source));
        return bound.get(method);
      },
      set: (_, property, value) => Reflect.set(source, property, value, source),
      has: (_, property) => Reflect.has(source, property),
      ownKeys: () => Reflect.ownKeys(source),
      getOwnPropertyDescriptor(_, property) {
        const descriptor = Reflect.getOwnPropertyDescriptor(source, property);
        // Reported as configurable: the empty target does not have it (a rule of proxies).
        return descriptor === undefined ? undefined : { ...descriptor, configurable: true };
      },
      getPrototypeOf: () => Reflect.getPrototypeOf(source),
    },
  ) as T;
}
