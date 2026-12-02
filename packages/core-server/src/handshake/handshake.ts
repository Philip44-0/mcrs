import {
  SERVICE_WORKER_CAPABILITY,
  fingerprintOf,
  type HandshakeRequest,
  type HandshakeResponse,
  type ModuleVersion,
} from '@mcrs/shared';
import { CORE_API_MAJOR } from '../common';
import type { ModuleRegistry } from '../registry';
import { compareModules, isSame } from './compare';

type RegistryView = Pick<ModuleRegistry, 'modules' | 'fingerprint' | 'clientFingerprint'>;

/** Whether a module provides a capability (in the short or the long form of `provides`). */
const provides = (module: RegistryView['modules'][number], capability: string): boolean =>
  (module.manifest.provides ?? []).some(
    (item) => (typeof item === 'string' ? item : item.name) === capability,
  );

/** The modules that have a client part: the ones a client build has to contain. */
export function clientModulesOf(registry: Pick<ModuleRegistry, 'modules'>): ModuleVersion[] {
  return registry.modules
    .filter((module) => module.manifest.parts.includes('client'))
    .map((module) => ({ id: module.id, version: module.manifest.version }));
}

/**
 * Compares what a client says it contains with what the server expects.
 * Server-only modules never show up in the answer (only a fingerprint over all modules does).
 */
export function performHandshake(
  registry: RegistryView,
  policy: HandshakeResponse['policy'],
  request: HandshakeRequest,
): HandshakeResponse {
  const diff = compareModules(clientModulesOf(registry), request.modules);
  const clientFingerprint = fingerprintOf(request.modules);
  const apiMatches = request.clientApi === CORE_API_MAJOR;

  return {
    compatible: apiMatches && clientFingerprint === registry.clientFingerprint && isSame(diff),
    policy,
    api: { server: CORE_API_MAJOR, client: request.clientApi },
    server: { fingerprint: registry.fingerprint, clientFingerprint: registry.clientFingerprint },
    client: { clientFingerprint },
    diff,
    // A capability, not a module id (spec 5): any client module may register the service worker.
    serviceWorker: registry.modules.some(
      (module) =>
        module.manifest.parts.includes('client') && provides(module, SERVICE_WORKER_CAPABILITY),
    ),
  };
}
