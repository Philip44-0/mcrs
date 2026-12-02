import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { FILE_LIST, TAR, sha256 } from './package.mjs';
import {
  builtAppFits,
  compareVersions,
  installFiles,
  parseVersion,
  planFiles,
  repositoryOf,
  running,
  safeFileName,
  update,
} from './update.mjs';

const folders = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function folder() {
  const dir = await mkdtemp(path.join(tmpdir(), 'mcrs-update-test-'));
  folders.push(dir);
  return dir;
}
async function write(root, files) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
}

// Port 9 (discard): nothing answers there, so the "is MCRS running?" check never hits a real server.
const config = (modules) => ({ port: 9, modules });

describe('update', () => {
  it('reads and compares versions', () => {
    assert.deepEqual(parseVersion('v1.2.3'), [1, 2, 3]);
    assert.equal(parseVersion('1.2'), null);
    assert.ok(compareVersions('v1.10.0', '1.9.9') > 0);
    assert.ok(compareVersions('v1.0.0', 'v1.0.1') < 0);
    assert.equal(compareVersions('1.0.0', 'v1.0.0'), 0);
  });

  it('copies the release, keeps what belongs to the installation, removes what the release dropped', () => {
    const plan = planFiles({
      oldFiles: ['a.txt', 'gone.txt', 'mcrs.config.json', FILE_LIST],
      newFiles: ['a.txt', 'b.txt', 'mcrs.config.json', 'apps/server/.env', 'data/x', FILE_LIST],
      hasConfig: true,
    });
    assert.deepEqual(plan.copy, ['a.txt', 'b.txt', FILE_LIST]);
    assert.deepEqual(plan.remove, ['gone.txt']);

    const fresh = planFiles({ oldFiles: [], newFiles: ['mcrs.config.json'], hasConfig: false });
    assert.deepEqual(fresh.copy, ['mcrs.config.json']); // a first install gets the default config
  });

  it('knows when the built app fits the config', () => {
    const release = config([
      { id: 'auth', path: 'modules/auth' },
      { id: 'pwa', path: 'modules/pwa' },
    ]);
    assert.ok(builtAppFits(config([...release.modules].reverse()), release));
    assert.ok(!builtAppFits(config([{ id: 'auth', path: 'modules/auth' }]), release));
    assert.ok(
      !builtAppFits(
        config([...release.modules, { id: 'daily-special', path: 'modules/daily-special' }]),
        release,
      ),
    );
  });

  it('finds the GitHub repository in package.json', () => {
    assert.equal(
      repositoryOf({ repository: { url: 'https://github.com/Philip44-0/mcrs.git' } }),
      'Philip44-0/mcrs',
    );
    assert.throws(() => repositoryOf({}), /no GitHub repository/);
  });

  it('installs a release over an older one, keeping config, data and .env', async () => {
    const root = await folder();
    await write(root, {
      'package.json': JSON.stringify({ version: '1.0.0' }),
      'mcrs.config.json': JSON.stringify(config([{ id: 'own', path: 'modules/own' }])),
      'apps/server/.env': 'PORT=4000\n',
      'data/keep.txt': 'mine',
      'old-only.txt': 'from 1.0.0',
      [FILE_LIST]: ['package.json', 'mcrs.config.json', 'old-only.txt', FILE_LIST].join('\n'),
    });
    const source = await folder();
    await write(source, {
      'package.json': JSON.stringify({ version: '1.1.0' }),
      'mcrs.config.json': JSON.stringify(config([])),
      'new.txt': 'from 1.1.0',
      [FILE_LIST]: ['package.json', 'mcrs.config.json', 'new.txt', FILE_LIST].join('\n'),
    });

    await installFiles(source, root);

    assert.equal(
      JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
      '1.1.0',
    );
    assert.equal(await readFile(path.join(root, 'new.txt'), 'utf8'), 'from 1.1.0');
    assert.ok(!existsSync(path.join(root, 'old-only.txt')));
    assert.match(await readFile(path.join(root, 'mcrs.config.json'), 'utf8'), /"own"/);
    assert.equal(await readFile(path.join(root, 'apps/server/.env'), 'utf8'), 'PORT=4000\n');
    assert.equal(await readFile(path.join(root, 'data/keep.txt'), 'utf8'), 'mine');
  });

  it('installs from a package file, checks its checksum and refuses a damaged one', async () => {
    const root = await folder();
    await write(root, {
      'package.json': JSON.stringify({ version: '1.0.0' }),
      'mcrs.config.json': JSON.stringify(config([])),
    });
    const out = await folder();
    const stage = path.join(out, 'mcrs-v1.1.0');
    await write(stage, {
      'package.json': JSON.stringify({ version: '1.1.0' }),
      'mcrs.config.json': JSON.stringify(config([])),
      [FILE_LIST]: ['package.json', 'mcrs.config.json', FILE_LIST].join('\n'),
    });
    execFileSync(TAR, ['-czf', 'mcrs-v1.1.0.tar.gz', 'mcrs-v1.1.0'], { cwd: out });
    const tarball = path.join(out, 'mcrs-v1.1.0.tar.gz');
    const quiet = console.log;
    console.log = () => {};
    try {
      await writeFile(path.join(out, 'SHA256SUMS'), `${'0'.repeat(64)}  mcrs-v1.1.0.tar.gz\n`);
      await assert.rejects(update({ root, from: tarball, skipDependencies: true }), /damaged/);

      await writeFile(
        path.join(out, 'SHA256SUMS'),
        `${await sha256(tarball)}  mcrs-v1.1.0.tar.gz\n`,
      );
      await update({ root, from: tarball, skipDependencies: true });
    } finally {
      console.log = quiet;
    }
    assert.equal(
      JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
      '1.1.0',
    );
  });

  it('refuses to touch a Git checkout', async () => {
    const root = await folder();
    await write(root, { 'package.json': JSON.stringify({ version: '1.0.0' }), '.git/HEAD': 'x' });
    await assert.rejects(update({ root, from: 'mcrs-v1.1.0.tar.gz' }), /Git checkout/);
  });

  it('accepts the names a release lists', () => {
    for (const name of [
      'package.json',
      'apps/server/dist/main.js',
      FILE_LIST,
      'modules/a-b/x_y.ts',
    ])
      assert.ok(safeFileName(name), name);
  });

  it('refuses lists that name files outside the installation, before changing anything', async () => {
    const outside = await folder();
    const root = path.join(outside, 'mcrs');
    await write(outside, { 'victim.txt': 'not MCRS', 'mcrs/mcrs.config.json': '{"port":9}' });
    await write(root, {
      'package.json': JSON.stringify({ version: '1.0.0' }),
      [FILE_LIST]: ['package.json', FILE_LIST].join('\n'),
    });
    const source = await folder();
    await write(source, {
      'package.json': JSON.stringify({ version: '1.1.0' }),
      'data/x': '',
      'mcrs.config.json': '{"port":1}',
    });

    for (const bad of [
      '../escaped.txt',
      'data/../mcrs.config.json',
      '/escaped.txt',
      'C:/escaped.txt',
      'a\\..\\..\\escaped.txt',
      './package.json',
      'apps//x',
    ]) {
      await writeFile(path.join(source, FILE_LIST), ['package.json', bad, FILE_LIST].join('\n'));
      await assert.rejects(installFiles(source, root), /outside of the installation/, bad);
    }
    // The installation's own list is checked too: the files it names that the release no longer
    // has are removed.
    await writeFile(path.join(source, FILE_LIST), ['package.json', FILE_LIST].join('\n'));
    await writeFile(path.join(root, FILE_LIST), ['../victim.txt', FILE_LIST].join('\n'));
    await assert.rejects(installFiles(source, root), /outside of the installation/);

    assert.equal(
      JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version,
      '1.0.0',
    );
    assert.equal(await readFile(path.join(root, 'mcrs.config.json'), 'utf8'), '{"port":9}');
    assert.equal(await readFile(path.join(outside, 'victim.txt'), 'utf8'), 'not MCRS');
  });

  it('refuses while something accepts connections on the port, as MCRS over HTTPS does', async () => {
    // Only a connection is tried, so the kind of server (and its certificate) does not matter.
    const server = createServer((socket) => socket.end());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const saved = process.env.PORT;
    delete process.env.PORT;
    try {
      const root = await folder();
      await write(root, {
        'package.json': JSON.stringify({ version: '1.0.0' }),
        'mcrs.config.json': JSON.stringify(config([])).replace('"port":9', `"port":${port}`),
      });

      await assert.rejects(
        update({ root, from: 'mcrs-v1.1.0.tar.gz' }),
        new RegExp(`MCRS is running \\(port ${port} is in use\\)`),
      );
      await new Promise((resolve) => server.close(resolve));
      assert.equal(await running(root), null);
    } finally {
      if (saved !== undefined) process.env.PORT = saved;
      server.close();
    }
  });
});
