import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadBlueprint } from './blueprint';

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

/** Writes the given files (objects become JSON) into a temporary folder; returns the config path. */
async function project(
  files: Record<string, unknown>,
  configName = 'mcrs.config.json',
): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'mcrs-test-'));
  folders.push(root);
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  return path.join(root, configName);
}

const manifest = (overrides: Record<string, unknown> = {}) => ({
  id: 'demo',
  name: 'Demo',
  version: '1.0.0',
  mcrs: '^1.0.0',
  parts: ['server'],
  ...overrides,
});

const demoEntry = (extra: Record<string, unknown> = {}) => ({
  id: 'demo',
  path: 'modules/demo',
  ...extra,
});

describe('loadBlueprint', () => {
  it('loads a valid blueprint and fills in defaults', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [demoEntry({ config: {} })] },
      'modules/demo/module.json': manifest({
        configSchema: { type: 'object', properties: { retries: { type: 'integer', default: 3 } } },
      }),
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toEqual([]);
    expect(result.blueprint?.config.port).toBe(3000);
    expect(result.blueprint?.config.mismatchPolicy).toBe('block');
    expect(result.blueprint?.config.clientDir).toBe('apps/client/dist/client/browser');
    expect(result.blueprint?.config.https).toBeUndefined();
    expect(result.blueprint?.modules[0]?.config).toEqual({ retries: 3 });
  });

  it('accepts HTTPS with a certificate and key file, and refuses half of it', async () => {
    const files = { 'modules/demo/module.json': manifest() };
    const good = await loadBlueprint(
      await project({
        ...files,
        'mcrs.config.json': {
          https: { cert: 'certs/mcrs.pem', key: 'certs/mcrs-key.pem' },
          modules: [demoEntry()],
        },
      }),
    );
    expect(good.errors).toEqual([]);
    expect(good.blueprint?.config.https).toEqual({
      cert: 'certs/mcrs.pem',
      key: 'certs/mcrs-key.pem',
    });

    const half = await loadBlueprint(
      await project({
        ...files,
        'mcrs.config.json': { https: { cert: 'certs/mcrs.pem' }, modules: [demoEntry()] },
      }),
    );
    expect(half.blueprint).toBeNull();
    expect(JSON.stringify(half.errors)).toContain('key');
  });

  it('refuses to start without a provider of a required capability, naming it', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [demoEntry()] },
      'modules/demo/module.json': manifest({ provides: ['storage@1'] }),
    });

    const result = await loadBlueprint(config, { required: ['storage@1', 'auth@1', 'settings@1'] });

    expect(result.blueprint).toBeNull();
    expect(result.errors.map((error) => error.message)).toEqual([
      'MCRS needs a module that provides "auth@1" (a required module), but none is installed',
      'MCRS needs a module that provides "settings@1" (a required module), but none is installed',
    ]);
    expect((await loadBlueprint(config)).blueprint).not.toBeNull(); // nothing required by default
  });

  it('reports a missing config file', async () => {
    const result = await loadBlueprint(
      path.join(tmpdir(), 'mcrs-does-not-exist', 'mcrs.config.json'),
    );

    expect(result.blueprint).toBeNull();
    expect(result.errors[0]?.message).toContain('file not found');
  });

  it('reports invalid JSON with the file name', async () => {
    const config = await project({ 'mcrs.config.json': '{ "modules": [ }' });

    const result = await loadBlueprint(config);

    expect(result.blueprint).toBeNull();
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.file).toBe(config);
    expect(result.errors[0]?.message).toContain('invalid JSON');
  });

  it('names the property path of a missing required property', async () => {
    const config = await project({ 'mcrs.config.json': { port: 4000 } });

    const result = await loadBlueprint(config);

    expect(result.errors).toContainEqual(
      expect.objectContaining({ file: config, path: 'modules', message: 'is required' }),
    );
  });

  it('names the property path of a wrong value', async () => {
    const config = await project({
      'mcrs.config.json': { port: 'abc', modules: [{ id: 'Not Valid', path: 'x' }] },
    });

    const result = await loadBlueprint(config);
    const paths = result.errors.map((error) => error.path);

    expect(paths).toContain('port');
    expect(paths).toContain('modules[0].id');
  });

  it('warns about unknown properties instead of failing', async () => {
    const config = await project({ 'mcrs.config.json': { modules: [], colour: 'red' } });

    const result = await loadBlueprint(config);

    expect(result.errors).toEqual([]);
    expect(result.blueprint).not.toBeNull();
    expect(result.warnings).toContainEqual(expect.objectContaining({ path: 'colour' }));
  });

  it('requires exactly one of path and package', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [{ id: 'demo', path: 'x', package: 'y' }] },
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toContainEqual(expect.objectContaining({ path: 'modules[0]' }));
    expect(result.errors[0]?.message).toContain('exactly one');
  });

  it('reports structure errors and rule violations in one run', async () => {
    const config = await project({
      'mcrs.config.json': {
        port: 'abc',
        modules: [
          { id: 'demo', path: 'modules/a' },
          { id: 'demo', path: 'modules/b' },
        ],
      },
    });

    const result = await loadBlueprint(config);

    expect(result.errors.map((error) => error.path)).toEqual(
      expect.arrayContaining(['port', 'modules[1].id']),
    );
  });

  it('rejects duplicate module ids', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [demoEntry(), { id: 'demo', path: 'modules/other' }] },
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toContainEqual(expect.objectContaining({ path: 'modules[1].id' }));
  });

  it('reports a missing module.json with the module it belongs to', async () => {
    const config = await project({ 'mcrs.config.json': { modules: [demoEntry()] } });

    const result = await loadBlueprint(config);

    expect(result.errors[0]?.file).toContain('module.json');
    expect(result.errors[0]?.message).toContain('file not found');
    expect(result.errors[0]?.message).toContain('modules[0]');
  });

  it('names file and path of an invalid manifest', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [demoEntry()] },
      'modules/demo/module.json': manifest({ id: 'Demo Module', version: '1' }),
    });

    const result = await loadBlueprint(config);

    expect(result.blueprint).toBeNull();
    expect(result.errors.map((error) => error.path)).toEqual(
      expect.arrayContaining(['id', 'version']),
    );
    expect(result.errors.every((error) => error.file.endsWith('module.json'))).toBe(true);
  });

  it('rejects a manifest id that differs from the config', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [demoEntry()] },
      'modules/demo/module.json': manifest({ id: 'other' }),
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toContainEqual(expect.objectContaining({ path: 'id' }));
    expect(result.errors[0]?.message).toContain('other');
  });

  it('rejects a module that needs a different skeleton API', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [demoEntry()] },
      'modules/demo/module.json': manifest({ mcrs: '^2.0.0' }),
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toContainEqual(expect.objectContaining({ path: 'mcrs' }));
    expect(result.errors[0]?.message).toContain('skeleton API');
  });

  it('checks the config block against the module configSchema', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [demoEntry({ config: { retries: 'many' } })] },
      'modules/demo/module.json': manifest({
        configSchema: { type: 'object', properties: { retries: { type: 'integer' } } },
      }),
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toContainEqual(
      expect.objectContaining({ file: config, path: 'modules[0].config.retries' }),
    );
  });

  it('accepts provides in both forms and rejects bad capabilities', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [demoEntry()] },
      'modules/demo/module.json': manifest({
        provides: ['stock@1', { name: 'output.target@1', multi: true }, 'nonsense'],
      }),
    });

    const result = await loadBlueprint(config);

    expect(result.errors.map((error) => error.path)).toEqual(['provides[2]']);
  });

  it('loads a module from a folder outside the config folder', async () => {
    const config = await project(
      {
        'app/mcrs.config.json': { modules: [{ id: 'demo', path: '../elsewhere/demo' }] },
        'elsewhere/demo/module.json': manifest(),
      },
      'app/mcrs.config.json',
    );

    const result = await loadBlueprint(config);

    expect(result.errors).toEqual([]);
    expect(result.blueprint?.modules[0]?.source).toEqual({
      kind: 'path',
      specifier: '../elsewhere/demo',
    });
  });

  it('loads a module from an npm package in node_modules', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [{ id: 'demo', package: 'mcrs-demo' }] },
      'node_modules/mcrs-demo/package.json': { name: 'mcrs-demo', version: '1.0.0' },
      'node_modules/mcrs-demo/module.json': manifest(),
    });

    const result = await loadBlueprint(config);
    const loaded = result.blueprint?.modules[0];

    expect(result.errors).toEqual([]);
    expect(loaded?.source).toEqual({ kind: 'package', specifier: 'mcrs-demo' });
    expect(loaded?.dir.endsWith(path.join('node_modules', 'mcrs-demo'))).toBe(true);
  });

  it('loads a module from a scoped npm package', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [{ id: 'printer', package: '@acme/mcrs-printer' }] },
      'node_modules/@acme/mcrs-printer/package.json': {
        name: '@acme/mcrs-printer',
        version: '1.0.0',
      },
      'node_modules/@acme/mcrs-printer/module.json': manifest({ id: 'printer' }),
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toEqual([]);
    expect(result.blueprint?.modules[0]?.id).toBe('printer');
  });

  it('finds a package in the node_modules of a parent folder', async () => {
    const config = await project(
      {
        'deploy/mcrs.config.json': { modules: [{ id: 'demo', package: 'mcrs-demo' }] },
        'node_modules/mcrs-demo/package.json': { name: 'mcrs-demo', version: '1.0.0' },
        'node_modules/mcrs-demo/module.json': manifest(),
      },
      'deploy/mcrs.config.json',
    );

    const result = await loadBlueprint(config);

    expect(result.errors).toEqual([]);
    expect(result.blueprint?.modules).toHaveLength(1);
  });

  it('tells how to install a package that is missing', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [{ id: 'demo', package: 'mcrs-demo' }] },
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toContainEqual(
      expect.objectContaining({ file: config, path: 'modules[0].package' }),
    );
    expect(result.errors[0]?.message).toContain('npm install mcrs-demo');
  });

  it('rejects an invalid package name', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [{ id: 'demo', package: 'Not A Package' }] },
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toContainEqual(expect.objectContaining({ path: 'modules[0].package' }));
  });

  it('treats a module the same whether it comes from a folder or a package', async () => {
    const viaPath = await loadBlueprint(
      await project({
        'mcrs.config.json': { modules: [demoEntry()] },
        'modules/demo/module.json': manifest(),
      }),
    );
    const viaPackage = await loadBlueprint(
      await project({
        'mcrs.config.json': { modules: [{ id: 'demo', package: 'mcrs-demo' }] },
        'node_modules/mcrs-demo/package.json': { name: 'mcrs-demo', version: '1.0.0' },
        'node_modules/mcrs-demo/module.json': manifest(),
      }),
    );

    expect(viaPath.errors).toEqual([]);
    expect(viaPackage.errors).toEqual([]);
    expect(viaPath.blueprint?.modules[0]?.id).toBe(viaPackage.blueprint?.modules[0]?.id);
    expect(viaPath.blueprint?.modules[0]?.manifest).toEqual(
      viaPackage.blueprint?.modules[0]?.manifest,
    );
  });

  it('warns when package.json and module.json disagree about the version', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [{ id: 'demo', package: 'mcrs-demo' }] },
      'node_modules/mcrs-demo/package.json': { name: 'mcrs-demo', version: '2.0.0' },
      'node_modules/mcrs-demo/module.json': manifest({ version: '1.0.0' }),
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toEqual([]);
    expect(result.blueprint).not.toBeNull();
    expect(result.warnings).toContainEqual(expect.objectContaining({ path: 'version' }));
    expect(result.warnings[0]?.file.endsWith('package.json')).toBe(true);
  });

  it('orders the modules so that providers start first', async () => {
    const config = await project({
      'mcrs.config.json': {
        modules: [
          { id: 'stock', path: 'modules/stock' },
          { id: 'catalog', path: 'modules/catalog' },
        ],
      },
      'modules/stock/module.json': manifest({ id: 'stock', requires: ['catalog@1'] }),
      'modules/catalog/module.json': manifest({ id: 'catalog', provides: ['catalog@1'] }),
    });

    const result = await loadBlueprint(config);

    expect(result.errors).toEqual([]);
    expect(result.blueprint?.modules.map((module) => module.id)).toEqual(['stock', 'catalog']);
    expect(result.blueprint?.loadOrder.map((module) => module.id)).toEqual(['catalog', 'stock']);
    expect(result.blueprint?.capabilities.get('catalog@1')).toEqual(['catalog']);
  });

  it('reports a requirement that no installed module provides', async () => {
    const config = await project({
      'mcrs.config.json': { modules: [{ id: 'stock', path: 'modules/stock' }] },
      'modules/stock/module.json': manifest({ id: 'stock', requires: ['catalog@1'] }),
    });

    const result = await loadBlueprint(config);

    expect(result.blueprint).toBeNull();
    expect(result.errors).toContainEqual(expect.objectContaining({ path: 'requires[0]' }));
    expect(result.errors[0]?.file.endsWith('module.json')).toBe(true);
    expect(result.errors[0]?.message).toContain('"catalog@1"');
  });
});
