import { existsSync, readFileSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import path from 'node:path';
import {
  createHttpApp,
  createLogger,
  formatProblem,
  handleShutdownSignals,
  LiveHub,
  loadBlueprint,
  ModuleHost,
  ModuleRegistry,
  REQUIRED_CAPABILITIES,
  shortFingerprint,
  type AuthProvider,
  type StorageProvider,
} from '@mcrs/core-server';

/** MCRS_CONFIG if set, otherwise the first mcrs.config.json found in this or a parent folder. */
function findConfigFile(): string {
  if (process.env.MCRS_CONFIG) return path.resolve(process.env.MCRS_CONFIG);

  let dir = process.cwd();
  for (;;) {
    const candidate = path.join(dir, 'mcrs.config.json');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve('mcrs.config.json'); // not found: the loader reports it
    dir = parent;
  }
}

const log = createLogger('mcrs');

const { blueprint, errors, warnings } = await loadBlueprint(findConfigFile(), {
  required: REQUIRED_CAPABILITIES,
});

for (const warning of warnings) console.warn(`warning: ${formatProblem(warning)}`);

if (blueprint === null) {
  console.error('MCRS cannot start:');
  for (const error of errors) console.error(`  x ${formatProblem(error)}`);
  process.exit(1);
}

// From here on the list of modules cannot change (changing modules means a restart).
const registry = ModuleRegistry.fromBlueprint(blueprint);

for (const loaded of registry.modules) {
  const from =
    loaded.source.kind === 'package'
      ? `package ${loaded.source.specifier}`
      : `folder ${loaded.source.specifier}`;
  log.info(`module ${loaded.id}@${loaded.manifest.version} (${from})`);
}
log.info(
  `fingerprint ${shortFingerprint(registry.fingerprint)}, client ${shortFingerprint(registry.clientFingerprint)}`,
);

// Paths in mcrs.config.json are relative to the file itself.
const configDir = path.dirname(blueprint.configFile);
const fromConfig = (file: string) => path.resolve(configDir, file);

// The built client (`npm run build`), served next to the API. Without it: the API only (development
// uses `ng serve` with its proxy instead).
const clientDir = fromConfig(blueprint.config.clientDir);
const hasClient = existsSync(path.join(clientDir, 'index.html'));
if (!hasClient) log.info(`no built client in ${clientDir}: serving the API only`);

// HTTPS (docs/https.md): certificate and key as PEM files. Read now, so a wrong path stops the start.
let tls: { cert: Buffer; key: Buffer } | null = null;
if (blueprint.config.https) {
  try {
    tls = {
      cert: readFileSync(fromConfig(blueprint.config.https.cert)),
      key: readFileSync(fromConfig(blueprint.config.https.key)),
    };
  } catch (error) {
    console.error('MCRS cannot start:');
    console.error(`  x https: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

// The push channel of the core (live@1): Server-Sent Events at /api/_core/events.
const live = new LiveHub({ log: createLogger('live') });

// The HTTP side. Routes that are not public ask the auth module (capability auth@1) who is calling;
// until there is one, only public routes can be reached.
const http = createHttpApp({
  log: createLogger('http'),
  auth: () => host.findCapability<AuthProvider>('auth@1'),
  core: { registry, mismatchPolicy: blueprint.config.mismatchPolicy },
  live,
  ...(hasClient ? { clientDir } : {}),
});

// Load, register and start the modules. The storage migrations will run between register and start.
const host = new ModuleHost(registry, {
  dataDir: fromConfig(blueprint.config.dataDir),
  routes: http.routes,
  // The storage module (storage@1) creates its collections and runs their migrations here:
  // after every module registered, before the first one starts.
  migrate: async () => {
    await host.findCapability<StorageProvider>('storage@1')?.migrate();
  },
  core: { 'live@1': live },
});
try {
  await host.start();
} catch (error) {
  console.error('MCRS cannot start:');
  console.error(`  x ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
http.finish(); // locks the routes, adds the "not found" and error handlers

// The environment variable PORT overrides the port from mcrs.config.json.
const raw = process.env.PORT ?? String(blueprint.config.port);
const port = Number.parseInt(raw, 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`Invalid PORT: "${raw}"`);
  await host.stop();
  process.exit(1);
}

const server = (tls === null ? http.app : createHttpsServer(tls, http.app)).listen(
  port,
  (error?: Error) => {
    if (error) {
      console.error(`Cannot listen on port ${port}:`, error.message);
      void host.stop().finally(() => process.exit(1));
      return;
    }
    log.info(`listening on ${tls === null ? 'http' : 'https'}://localhost:${port}`);
  },
);

// Ctrl+C or a stop signal: stop accepting requests, then stop the modules in reverse order.
// The open event streams are ended first: server.close() waits for every open connection.
handleShutdownSignals(async () => {
  live.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await host.stop();
});
