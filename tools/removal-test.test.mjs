import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { crossModuleImports, expectations, withDependents } from './removal-test.mjs';

const folders = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const manifest = (id, provides = [], requires = []) => ({ id, provides, requires });

describe('removal-test', () => {
  it('expects a start unless another module loses a capability only the removed one provides', () => {
    const result = expectations(
      [
        manifest('storage-sqlite', ['storage@1']),
        manifest('catalog', ['catalog@1'], ['storage@1', 'live@1']),
        manifest('orders', [], ['storage@1', 'catalog@1']),
        manifest('kitchen', [{ name: 'output.target@1', multi: true }], ['storage@1']),
        manifest('printer', [{ name: 'output.target@1', multi: true }]),
        manifest('output', [], ['output.target@1']),
        manifest('theme'),
      ],
      ['storage@1'],
    );
    const by = Object.fromEntries(result.map((r) => [r.removed, r]));

    assert.deepEqual(by['storage-sqlite'].missing, [
      { module: 'catalog', capability: 'storage@1' },
      { module: 'orders', capability: 'storage@1' },
      { module: 'kitchen', capability: 'storage@1' },
    ]);
    assert.equal(by['catalog'].outcome, 'refuses');
    assert.equal(by['orders'].outcome, 'starts');
    assert.equal(by['kitchen'].outcome, 'starts'); // the printer still provides output.target@1
    assert.equal(by['theme'].outcome, 'starts');
    assert.deepEqual(by['storage-sqlite'].requiredMissing, ['storage@1']);
    assert.deepEqual(by['orders'].requiredMissing, []);
    // live@1 comes from the core, so nobody "loses" it
    assert.ok(result.every((r) => r.missing.every((m) => m.capability !== 'live@1')));
  });

  it('finds modules that import another module, tests included, but not their own files', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'mcrs-removal-'));
    folders.push(root);
    const files = {
      'reports/server/index.ts':
        "import { x } from '../../orders/server/pay';\nimport { y } from './own';",
      'reports/server/report.test.ts': "import orders from '../../orders/server/index';",
      'stock/client/index.ts': "import { z } from '@mcrs/modules/catalog';",
      'stock/server/testing.ts': "import orders from '@mcrs/module-orders/server/index';",
      'theme/client/theme.spec.ts':
        "import boot from '../../../apps/client/public/boot.js' with { loader: 'text' };",
      'catalog/client/index.ts': "import { TranslatePipe } from '@mcrs/core-client';",
      'catalog/client/catalog.spec.ts': "import { Catalog } from './catalog';",
    };
    for (const [name, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await writeFile(path.join(root, name), text);
    }

    assert.deepEqual((await crossModuleImports(root)).sort(), [
      'reports/server/index.ts imports ../../orders/server/pay',
      'reports/server/report.test.ts imports ../../orders/server/index',
      'stock/client/index.ts imports @mcrs/modules/catalog',
      'stock/server/testing.ts imports @mcrs/module-orders/server/index',
      'theme/client/theme.spec.ts imports ../../../apps/client/public/boot.js',
    ]);
  });

  it('lets only the tests that spec 17 names import another module', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'mcrs-removal-'));
    folders.push(root);
    const files = {
      'orders/server/hammer.test.ts':
        "import { openDatabase } from '@mcrs/module-storage-sqlite/server/open-database';\n" +
        "import catalog from '@mcrs/module-catalog/server/index';",
      'orders/server/send.test.ts':
        "import { openDatabase } from '@mcrs/module-storage-sqlite/server/open-database';",
    };
    for (const [name, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await writeFile(path.join(root, name), text);
    }

    assert.deepEqual((await crossModuleImports(root)).sort(), [
      'orders/server/hammer.test.ts imports @mcrs/module-catalog/server/index',
      'orders/server/send.test.ts imports @mcrs/module-storage-sqlite/server/open-database',
    ]);
  });

  it('names what has to go together with a module that others need', () => {
    const manifests = [
      manifest('storage', ['storage@1']),
      manifest('catalog', ['catalog@1'], ['storage@1']),
      manifest('orders', ['orders@1'], ['catalog@1']),
      manifest('reports', [], ['orders@1']),
      manifest('theme'),
    ];
    assert.deepEqual(withDependents(manifests, 'catalog'), ['catalog', 'orders', 'reports']);
    assert.deepEqual(withDependents(manifests, 'theme'), ['theme']);
  });

  it('refuses the removal of a required module, also when nothing else needs it', () => {
    const result = expectations(
      [manifest('storage', ['storage@1']), manifest('settings', ['settings@1']), manifest('theme')],
      ['storage@1', 'settings@1'],
    );
    const by = Object.fromEntries(result.map((r) => [r.removed, r]));
    assert.equal(by['settings'].outcome, 'refuses');
    assert.deepEqual(by['settings'].requiredMissing, ['settings@1']);
    assert.deepEqual(by['settings'].missing, []);
    assert.equal(by['theme'].outcome, 'starts');
  });
});
