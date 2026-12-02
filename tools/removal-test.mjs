#!/usr/bin/env node
/**
 * Removal tests (spec 17): the system starts and works with each module of mcrs.config.json removed,
 * one at a time. Proves the promise of the architecture that a module can be taken out without
 * breaking the others.
 *
 * For every module X it writes a config without X and boots the real server (apps/server) on a free
 * port with a fresh data folder:
 *
 * - When another installed module requires a capability that only X provides (X is required, for
 *   example storage-sqlite, auth or catalog), the start has to fail with the loader's clear message
 *   `needs "<capability>", but no installed module provides it`.
 * - Otherwise the server has to start, and a smoke test runs against it: health, first-run setup,
 *   login, and, where the modules are there, a menu with an item, a table, sending an order, the
 *   bill and paying it.
 *
 * It also checks that no module imports another module's code (only contracts from the packages),
 * tests included: they use stand-ins, except where spec 17 allows the real thing. The core (the apps
 * and the packages) imports no module at all; only the generated client module list names them.
 *
 * The client side: for every module with a client part, the client module list is generated for the
 * config without it (into a temporary folder), and nothing of the module may be left in the client:
 * not in the list, not among the language files, the public files or the boot scripts. A type check
 * of the client without the module would add nothing: its files stay on disk, so the client can only
 * break through an import, which the import checks find.
 *
 * Usage: node tools/removal-test.mjs [--config <file>] [--only <id,id>]
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generate } from './gen-client-modules.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Capabilities the core provides itself (spec 7): no module has to. */
export const CORE_CAPABILITIES = ['live@1'];

/** What MCRS refuses to start without (REQUIRED_CAPABILITIES in core-server). */
export const REQUIRED = ['storage@1', 'auth@1', 'settings@1'];

const capabilityName = (entry) => (typeof entry === 'string' ? entry : entry.name);

/**
 * What removing each module must lead to. `manifests` are the module.json contents of the installed
 * modules. For each module: `starts`, or `refuses` with the requirements left without provider and
 * the required capabilities (`required`) nobody provides any more.
 */
export function expectations(manifests, required = REQUIRED) {
  return manifests.map((removed) => {
    const remaining = manifests.filter((manifest) => manifest !== removed);
    const provided = new Set([
      ...CORE_CAPABILITIES,
      ...remaining.flatMap((manifest) => (manifest.provides ?? []).map(capabilityName)),
    ]);
    const missing = remaining.flatMap((manifest) =>
      (manifest.requires ?? [])
        .filter((capability) => !provided.has(capability))
        .map((capability) => ({ module: manifest.id, capability })),
    );
    const requiredMissing = required.filter((capability) => !provided.has(capability));
    return {
      removed: removed.id,
      outcome: missing.length === 0 && requiredMissing.length === 0 ? 'starts' : 'refuses',
      missing,
      requiredMissing,
    };
  });
}

/**
 * The modules that have to go together with `id`: the module, and every module that (directly or
 * through others) requires a capability nobody else provides then. Removing them all must start.
 */
export function withDependents(manifests, id) {
  const gone = new Set([id]);
  for (;;) {
    const remaining = manifests.filter((manifest) => !gone.has(manifest.id));
    // Remove a module that provides nothing: what is missing then is missing because of `gone`.
    const probe = { id: '(probe)', provides: [] };
    const result = expectations([...remaining, probe], []).find(
      (expectation) => expectation.removed === probe.id,
    );
    if (result.missing.length === 0) return [...gone];
    for (const { module } of result.missing) gone.add(module);
  }
}

/**
 * Test files that may import another module, with the modules they may import (spec 17): the load
 * tests of orders run against SQLite on a real file as well.
 */
export const ALLOWED_TEST_IMPORTS = { 'orders/server/hammer.test.ts': ['storage-sqlite'] };

/**
 * Imports of one module's code from another module, or from outside the module folders. Each module
 * may only use the packages (`@mcrs/shared`, `@mcrs/core-server`, `@mcrs/core-client`) and its own
 * files. Tests (`*.spec.ts`, `*.test.ts`, `testing.ts`) too: they use stand-ins for other modules,
 * except the files in `allowed` (path below the modules folder -> module ids).
 */
export async function crossModuleImports(modulesDir, allowed = ALLOWED_TEST_IMPORTS) {
  const found = [];
  for (const id of await readdir(modulesDir)) {
    for (const part of ['client', 'server']) {
      const dir = path.join(modulesDir, id, part);
      if (!existsSync(dir)) continue;
      for (const file of await readdir(dir, { recursive: true })) {
        if (!/\.ts$/.test(file)) continue;
        const name = `${id}/${part}/${file.split(path.sep).join('/')}`;
        const text = await readFile(path.join(dir, file), 'utf8');
        for (const match of text.matchAll(/from\s+'([^']+)'/g)) {
          const target = match[1];
          const other =
            /^@mcrs\/module-([a-z0-9-]+)/.exec(target)?.[1] ??
            /^@mcrs\/modules\/([a-z0-9-]+)/.exec(target)?.[1] ??
            /^(?:\.\.\/){2,}([a-z0-9-]+)\//.exec(target)?.[1];
          if (other !== undefined && other !== id && !(allowed[name] ?? []).includes(other))
            found.push(`${name} imports ${target}`);
        }
      }
    }
  }
  return found;
}

/** The module an import points to: `@mcrs/modules/<id>`, `@mcrs/module-<id>` or a path into `modulesDir`. */
function importedModule(target, fromDir, modulesDir) {
  const named =
    /^@mcrs\/module-([a-z0-9-]+)/.exec(target)?.[1] ??
    /^@mcrs\/modules\/([a-z0-9-]+)/.exec(target)?.[1];
  if (named !== undefined) return named;
  if (!target.startsWith('.')) return undefined;
  const relative = path.relative(modulesDir, path.resolve(fromDir, target));
  if (relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
  return relative.split(path.sep)[0];
}

/** The client module list that the generator writes: the only file of the core that names modules. */
const GENERATED = path.join('apps', 'client', 'src', 'app', 'modules.generated.ts');

/** The script files below a folder, without dependencies and build output. */
async function codeFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', 'dist', '.angular'].includes(entry.name))
        files.push(...(await codeFiles(full)));
    } else if (/\.(ts|mjs|js)$/.test(entry.name)) files.push(full);
  }
  return files;
}

/**
 * Imports of module code by the core: the `src` of every app and the packages. The core names no
 * module; the client gets them through the generated module list, the server through the config.
 */
export async function coreImports(repoRoot) {
  const modulesDir = path.join(repoRoot, 'modules');
  const apps = path.join(repoRoot, 'apps');
  const folders = [path.join(repoRoot, 'packages')];
  for (const app of existsSync(apps) ? await readdir(apps) : [])
    folders.push(path.join(apps, app, 'src'));
  const found = [];
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    for (const full of await codeFiles(folder)) {
      const name = path.relative(repoRoot, full);
      if (name === GENERATED) continue;
      const text = await readFile(full, 'utf8');
      for (const match of text.matchAll(/from\s+'([^']+)'/g))
        if (importedModule(match[1], path.dirname(full), modulesDir) !== undefined)
          found.push(`${name.split(path.sep).join('/')} imports ${match[1]}`);
    }
  }
  return found;
}

/**
 * The client without `removed` (spec 17): generates the client module list for the config without
 * it into `work`, and returns what of the module is left in the client (empty: nothing) and the ids
 * of the client modules there are.
 */
export async function clientWithout(removed, config, configDir, work, repoRoot = REPO_ROOT) {
  const configFile = path.join(work, 'mcrs.config.json');
  await writeFile(
    configFile,
    JSON.stringify({
      ...config,
      modules: config.modules
        .filter((entry) => entry.id !== removed)
        .map((entry) =>
          entry.path === undefined
            ? entry
            : { ...entry, path: path.resolve(configDir, entry.path) },
        ),
    }),
  );
  const outFile = path.join(work, 'app', 'modules.generated.ts');
  const result = await generate({ configFile, outFile, repoRoot, warn: () => {} });
  const text = await readFile(outFile, 'utf8');
  const boot = await readFile(path.join(work, 'public.generated', 'boot.js'), 'utf8');
  const left = [
    ...(result.modules.some((module) => module.id === removed) ? ['the module list'] : []),
    ...(text.includes(`id: '${removed}'`) ? ['the versions for the handshake'] : []),
    ...result.languageFiles.filter((file) => file.startsWith(`${removed}/`)),
    ...result.publicFiles.filter((file) => file.startsWith(`${removed}/`)),
    ...(result.bootScripts.includes(removed) || boot.includes(`// ${removed}\n`)
      ? ['the boot script']
      : []),
  ];
  return { left, modules: result.modules.map((module) => module.id) };
}

// ---------------------------------------------------------------- running the server

const TOKEN = 't'.repeat(43);

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Starts apps/server with the config; resolves once it listens or has exited. */
function boot(configFile, port) {
  const child = spawn(
    process.execPath,
    [path.join(REPO_ROOT, 'node_modules/tsx/dist/cli.mjs'), 'apps/server/src/main.ts'],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, MCRS_CONFIG: configFile, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let output = '';
  const collect = (chunk) => (output += chunk.toString());
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve({ state: 'timeout', output: () => output, child });
    }, 60_000);
    child.stdout.on('data', () => {
      if (output.includes('listening on')) {
        clearTimeout(timer);
        resolve({ state: 'listening', output: () => output, child });
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ state: 'exited', code, output: () => output, child });
    });
  });
}

function stop(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill();
  });
}

/** A small HTTP client with the session cookie and the CSRF token. */
function client(base) {
  let cookies = `mcrs_csrf=${TOKEN}`;
  return async (method, url, body) => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: {
        cookie: cookies,
        'x-csrf-token': TOKEN,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const line of response.headers.getSetCookie?.() ?? []) {
      const pair = line.split(';')[0];
      const name = pair.split('=')[0];
      cookies = [...cookies.split('; ').filter((c) => !c.startsWith(`${name}=`)), pair].join('; ');
    }
    const text = await response.text();
    let json = null;
    try {
      json = text === '' ? null : JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: response.status, body: json };
  };
}

function expectStatus(step, answer, ...wanted) {
  if (!wanted.includes(answer.status))
    throw new Error(
      `${step}: expected ${wanted.join(' or ')}, got ${answer.status} ${JSON.stringify(answer.body)}`,
    );
  return answer.body;
}

/** Health, setup, login, and the waiter's way through menu, table, order, bill and payment. */
async function smoke(base, installed) {
  const call = client(base);
  const has = (id) => installed.includes(id);
  const steps = [];
  expectStatus('health', await call('GET', '/api/_core/health'), 200);
  steps.push('health');
  if (!has('auth')) return steps;
  expectStatus(
    'setup',
    await call('POST', '/api/auth/setup', {
      username: 'admin',
      displayName: 'Removal Test',
      password: 'removal-test-password',
    }),
    201,
  );
  expectStatus(
    'login',
    await call('POST', '/api/auth/login', { username: 'admin', password: 'removal-test-password' }),
    200,
  );
  steps.push('login');
  if (!has('catalog')) return steps;
  const top = expectStatus(
    'category',
    await call('POST', '/api/catalog/categories', { name: 'Drinks' }),
    201,
  );
  const sub = expectStatus(
    'sub-category',
    await call('POST', '/api/catalog/categories', { name: 'Soft', parentId: top.category.id }),
    201,
  );
  const item = expectStatus(
    'item',
    await call('POST', '/api/catalog/items', {
      categoryId: sub.category.id,
      name: 'Cola',
      priceCents: 350,
    }),
    201,
  );
  const orderables = expectStatus(
    'menu',
    await call('GET', `/api/catalog/categories/${sub.category.id}/orderables`),
    200,
  );
  if (!JSON.stringify(orderables).includes('Cola')) throw new Error('menu: Cola is missing');
  steps.push('catalog');
  if (!has('tables') || !has('orders')) return steps;
  const table = expectStatus('table', await call('POST', '/api/tables', { label: 'B1' }), 201);
  const tableId = table.table.id;
  const orderId = crypto.randomUUID();
  expectStatus(
    'send',
    await call('POST', `/api/orders/bills/${tableId}/orders`, {
      id: orderId,
      lines: [{ itemId: item.item.id, qty: 2 }],
    }),
    201,
  );
  const bill = expectStatus('bill', await call('GET', `/api/orders/bills/${tableId}`), 200);
  if (bill.bill?.lines?.[0]?.qty !== 2) throw new Error('bill: the sent line is missing');
  expectStatus('pay', await call('POST', `/api/orders/bills/${bill.bill.id}/pay`, {}), 200);
  steps.push('order');
  return steps;
}

/** Runs one removal: boots without the modules and checks what the expectation says. */
async function runOne(expectation, config, configDir, removed = [expectation.removed]) {
  const work = await mkdtemp(path.join(tmpdir(), 'mcrs-removal-'));
  try {
    const modules = config.modules
      .filter((entry) => !removed.includes(entry.id))
      .map((entry) =>
        entry.path === undefined ? entry : { ...entry, path: path.resolve(configDir, entry.path) },
      );
    const configFile = path.join(work, 'mcrs.config.json');
    await writeFile(
      configFile,
      JSON.stringify({
        ...config,
        dataDir: path.join(work, 'data'),
        clientDir: path.join(work, 'no-client'), // the API only: the client is checked elsewhere
        modules,
      }),
    );
    const port = await freePort();
    const started = await boot(configFile, port);
    try {
      if (expectation.outcome === 'refuses') {
        if (started.state !== 'exited' || started.code === 0)
          throw new Error(`should not start (it ${started.state})`);
        for (const capability of expectation.requiredMissing)
          if (!started.output().includes(`MCRS needs a module that provides "${capability}"`))
            throw new Error(`the error does not name the required "${capability}":
${started.output()}`);
        for (const { capability } of expectation.missing)
          if (
            !started.output().includes(`needs "${capability}", but no installed module provides it`)
          )
            throw new Error(`the error does not name "${capability}":\n${started.output()}`);
        const named = [
          ...expectation.requiredMissing.map((capability) => `${capability} (required)`),
          ...expectation.missing.map((m) => m.capability),
        ];
        return `refuses: ${[...new Set(named)].join(', ')}`;
      }
      if (started.state !== 'listening') throw new Error(`did not start:\n${started.output()}`);
      const steps = await smoke(
        `http://127.0.0.1:${port}`,
        modules.map((entry) => entry.id),
      );
      return `starts: ${steps.join(', ')}`;
    } finally {
      await stop(started.child);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- command line

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argument = (name) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? undefined : process.argv[index + 1];
  };
  const configFile = path.resolve(argument('--config') ?? path.join(REPO_ROOT, 'mcrs.config.json'));
  const only = argument('--only')?.split(',');
  const configDir = path.dirname(configFile);
  const config = JSON.parse(await readFile(configFile, 'utf8'));
  const manifests = [];
  for (const entry of config.modules)
    manifests.push(
      JSON.parse(
        await readFile(path.join(path.resolve(configDir, entry.path), 'module.json'), 'utf8'),
      ),
    );

  let failed = 0;
  const imports = await crossModuleImports(path.join(REPO_ROOT, 'modules'));
  if (imports.length > 0) {
    failed++;
    console.error('x modules import each other:');
    for (const line of imports) console.error(`    ${line}`);
  } else console.log('ok no module imports another module');
  const core = await coreImports(REPO_ROOT);
  if (core.length > 0) {
    failed++;
    console.error('x the core imports modules:');
    for (const line of core) console.error(`    ${line}`);
  } else console.log('ok the core imports no module');

  // The client without each module that has one (quick: only the generator runs).
  const clientModules = manifests.filter((manifest) => manifest.parts?.includes('client'));
  for (const manifest of clientModules) {
    if (only && !only.includes(manifest.id)) continue;
    const work = await mkdtemp(path.join(tmpdir(), 'mcrs-removal-client-'));
    try {
      const { left, modules } = await clientWithout(manifest.id, config, configDir, work);
      const expected = clientModules.filter((m) => m.id !== manifest.id).map((m) => m.id);
      if (left.length > 0) throw new Error(`still in the client: ${left.join(', ')}`);
      if (modules.join() !== expected.join())
        throw new Error(`the client has ${modules.join(', ')} instead of ${expected.join(', ')}`);
      console.log(`ok client without ${manifest.id}: ${modules.length} client module(s)`);
    } catch (error) {
      failed++;
      console.error(`x  client without ${manifest.id}: ${error.message}`);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  for (const expectation of expectations(manifests)) {
    if (only && !only.includes(expectation.removed)) continue;
    const started = Date.now();
    try {
      const result = await runOne(expectation, config, configDir);
      console.log(`ok without ${expectation.removed}: ${result} (${Date.now() - started} ms)`);
    } catch (error) {
      failed++;
      console.error(`x  without ${expectation.removed}: ${error.message}`);
    }
    // A required module cannot go, not even with everything that needs it.
    if (expectation.outcome !== 'refuses' || expectation.requiredMissing.length > 0) continue;
    // Removed together with what depends on it, the rest has to start and work, unless that takes a
    // required module with it (dialogs: auth needs dialog@1); then the start has to name it.
    const group = withDependents(manifests, expectation.removed);
    const label = `${expectation.removed} and what needs it (${group.slice(1).join(', ')})`;
    const left = manifests.filter((manifest) => !group.includes(manifest.id));
    const groupExpectation = expectations([...left, { id: '(group)', provides: [] }]).find(
      (item) => item.removed === '(group)',
    );
    try {
      const result = await runOne(
        { ...groupExpectation, removed: expectation.removed },
        config,
        configDir,
        group,
      );
      console.log(`ok without ${label}: ${result}`);
    } catch (error) {
      failed++;
      console.error(`x  without ${label}: ${error.message}`);
    }
  }
  if (failed > 0) {
    console.error(`removal-test: ${failed} failed`);
    process.exit(1);
  }
  console.log('removal-test: every module can be removed as expected');
}
