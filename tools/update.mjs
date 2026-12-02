#!/usr/bin/env node
/**
 * Updates an installation of MCRS to a newer release (docs/deployment.md, "Updates"); started by
 * update-mcrs.cmd / update-mcrs.sh.
 *
 * 1. Refuses when this folder is a Git checkout (update those with git) or when MCRS is running
 *    (something accepts connections on its port).
 * 2. Finds the release on GitHub (the newest, or `--version vX.Y.Z`, also an older one to go back).
 * 3. Backs up the database (tools/backup.mjs).
 * 4. Downloads `mcrs-vX.Y.Z.tar.gz`, checks it against `SHA256SUMS`, unpacks it.
 * 5. Copies the release over this folder. It keeps what belongs to this installation:
 *    mcrs.config.json, data/, backups/, certs/, apps/server/.env, node_modules/. Files of the old
 *    release that the new one no longer has are removed (from `.mcrs-release-files`).
 * 6. Installs the dependencies: production ones only when the installed modules are the release's
 *    default (the built app fits), otherwise everything plus `npm run build` for this config.
 *
 * Usage: node tools/update.mjs [--check] [--version vX.Y.Z] [--from <file.tar.gz>]
 *   --check    only say whether there is a newer release
 *   --version  install this release (also an older one)
 *   --from     install from a downloaded package instead of GitHub
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { backUp, databaseOf } from './backup.mjs';
import { FILE_LIST, TAR, sha256 } from './package.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** What belongs to this installation and is never replaced or removed by an update. */
export const KEEP = ['mcrs.config.json', 'apps/server/.env'];
export const KEEP_FOLDERS = ['data/', 'backups/', 'certs/', 'node_modules/', 'release/', '.git/'];

export function kept(file) {
  return KEEP.includes(file) || KEEP_FOLDERS.some((folder) => file.startsWith(folder));
}

/** [major, minor, patch] of "v1.2.3" or "1.2.3"; null for anything else. */
export function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text).trim());
  return match ? match.slice(1).map(Number) : null;
}

/** <0, 0 or >0, like a sort function. */
export function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  if (x === null || y === null) throw new Error(`not a version: ${x === null ? a : b}`);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * What to do with the files: copy every file of the new release (except kept ones, and
 * mcrs.config.json only when this installation has none yet), remove the old release's files that
 * the new one no longer has.
 */
export function planFiles({ oldFiles, newFiles, hasConfig }) {
  const fresh = new Set(newFiles);
  const copy = newFiles.filter(
    (file) => !kept(file) || (file === 'mcrs.config.json' && !hasConfig),
  );
  const remove = oldFiles.filter((file) => !fresh.has(file) && !kept(file));
  return { copy, remove };
}

/** The installed modules of a config, comparable: "id path|package", sorted. */
function moduleKeys(config) {
  return (config.modules ?? [])
    .map((entry) => `${entry.id} ${entry.path ?? entry.package ?? ''}`)
    .sort()
    .join('\n');
}

/** Whether the release's built app fits this config: the same modules as the release's default. */
export function builtAppFits(config, releaseConfig) {
  return moduleKeys(config) === moduleKeys(releaseConfig);
}

/** "owner/name" of the repository from package.json. */
export function repositoryOf(packageJson) {
  const url =
    typeof packageJson.repository === 'string'
      ? packageJson.repository
      : packageJson.repository?.url;
  const match = /github\.com[/:]([^/]+\/[^/.]+)/.exec(url ?? '');
  if (!match) throw new Error('package.json names no GitHub repository');
  return match[1];
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function github(url) {
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'mcrs-updater' },
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}`);
  return response;
}

/** The release (newest or `tag`): its tag and the download URLs of the package and checksums. */
async function findRelease(repository, tag) {
  const url = `https://api.github.com/repos/${repository}/releases/${tag ? `tags/${tag}` : 'latest'}`;
  const release = await (await github(url)).json();
  const asset = (name) => release.assets?.find((item) => item.name === name)?.browser_download_url;
  const tarball = asset(`mcrs-${release.tag_name}.tar.gz`);
  const sums = asset('SHA256SUMS');
  if (!tarball || !sums) throw new Error(`release ${release.tag_name} has no package to install`);
  return { tag: release.tag_name, tarball, sums };
}

/** The port MCRS listens on here: PORT, apps/server/.env, mcrs.config.json, 3000. */
async function configuredPort(root) {
  if (process.env.PORT) return Number(process.env.PORT);
  const env = path.join(root, 'apps/server/.env');
  if (existsSync(env)) {
    const match = /^\s*PORT\s*=\s*(\d+)/m.exec(await readFile(env, 'utf8'));
    if (match) return Number(match[1]);
  }
  const config = path.join(root, 'mcrs.config.json');
  return existsSync(config) ? ((await readJson(config)).port ?? 3000) : 3000;
}

/**
 * The port of this installation when something accepts connections there, else null. Only a
 * connection is tried: MCRS over HTTPS has its own certificate (self-signed, or made for a host
 * name), which a health check over HTTPS would refuse, so it would look stopped.
 */
export async function running(root) {
  const port = await configuredPort(root);
  return (await accepts(port)) ? port : null;
}

/** Whether something on this computer accepts connections on the port (within 2 seconds). */
function accepts(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    const end = (answer) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(2000, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}

/**
 * Whether a name from a list of release files stays inside the folder: relative, parts separated
 * by "/", no empty, "." or ".." parts. Others would let a damaged list copy or remove files outside
 * the installation, or reach a kept file by another spelling ("data/../mcrs.config.json").
 */
export function safeFileName(file) {
  return (
    !file.includes('\\') &&
    !/^[A-Za-z]:/.test(file) &&
    file.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

/** The names of a list of release files; throws when one is not a safe name (`safeFileName`). */
async function readFileList(file) {
  const names = (await readFile(file, 'utf8')).split('\n').filter(Boolean);
  const bad = names.find((name) => !safeFileName(name));
  if (bad !== undefined)
    throw new Error(`${file} names a file outside of the installation, nothing changed: ${bad}`);
  return names;
}

/**
 * Copies the unpacked release from `source` into `root`; returns what was copied and removed. Both
 * lists of files are checked before anything changes.
 */
export async function installFiles(source, root) {
  const newFiles = await readFileList(path.join(source, FILE_LIST));
  const listFile = path.join(root, FILE_LIST);
  const oldFiles = existsSync(listFile) ? await readFileList(listFile) : [];
  const plan = planFiles({
    oldFiles,
    newFiles,
    hasConfig: existsSync(path.join(root, 'mcrs.config.json')),
  });
  for (const file of plan.copy) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(source, file), target);
  }
  for (const file of plan.remove) await rm(path.join(root, file), { force: true });
  return plan;
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
}

async function update(options) {
  const root = options.root ?? ROOT;
  const log = (line) => console.log(`update: ${line}`);
  const current = (await readJson(path.join(root, 'package.json'))).version;

  if (existsSync(path.join(root, '.git')))
    throw new Error(
      'this folder is a Git checkout: update it with git (docs/deployment.md), or install MCRS from the release package',
    );

  let tag;
  let tarballSource;
  let sumsSource = null;
  if (options.from) {
    tarballSource = path.resolve(options.from);
    tag = /mcrs-(v\d+\.\d+\.\d+)\.tar\.gz$/.exec(tarballSource)?.[1];
    if (!tag) throw new Error('--from needs a file named mcrs-vX.Y.Z.tar.gz');
    const sums = path.join(path.dirname(tarballSource), 'SHA256SUMS');
    if (existsSync(sums)) sumsSource = sums;
  } else {
    const repository = repositoryOf(await readJson(path.join(root, 'package.json')));
    const wanted = options.version && `v${String(options.version).replace(/^v/, '')}`;
    if (wanted && parseVersion(wanted) === null)
      throw new Error(`not a version: ${options.version}`);
    const release = await findRelease(repository, wanted);
    tag = release.tag;
    tarballSource = release.tarball;
    sumsSource = release.sums;
  }

  const comparison = compareVersions(tag, current);
  if (options.check) {
    log(
      comparison > 0
        ? `version ${tag} is available (installed: v${current})`
        : `v${current} is up to date`,
    );
    return;
  }
  if (comparison === 0 && !options.version && !options.from) {
    log(`v${current} is up to date`);
    return;
  }

  const port = await running(root);
  if (port !== null)
    throw new Error(
      `MCRS is running (port ${port} is in use): stop it first (close its window), then update`,
    );

  log(`installing ${tag} (installed: v${current})`);
  const work = await mkdtemp(path.join(tmpdir(), 'mcrs-update-'));
  try {
    const configFile = path.join(root, 'mcrs.config.json');
    if (existsSync(configFile)) {
      try {
        const database = await databaseOf(configFile);
        if (existsSync(database))
          log(`backup: ${await backUp(database, path.join(root, 'backups'))}`);
      } catch (error) {
        log(`no backup (${error.message})`);
      }
    }

    const tarball = path.join(work, `mcrs-${tag}.tar.gz`);
    if (/^https?:/.test(tarballSource)) {
      log(`downloading ${tarballSource}`);
      await writeFile(tarball, Buffer.from(await (await github(tarballSource)).arrayBuffer()));
    } else await copyFile(tarballSource, tarball);

    if (sumsSource) {
      const sums = /^https?:/.test(sumsSource)
        ? await (await github(sumsSource)).text()
        : await readFile(sumsSource, 'utf8');
      const expected = sums
        .split('\n')
        .map((line) => line.trim().split(/\s+/))
        .find(([, name]) => name === path.basename(tarball))?.[0];
      if (!expected) throw new Error(`SHA256SUMS has no line for ${path.basename(tarball)}`);
      if ((await sha256(tarball)) !== expected)
        throw new Error('the download is damaged (checksum differs)');
      log('checksum ok');
    } else log('no SHA256SUMS next to the package: checksum not checked');

    execFileSync(TAR, ['-xzf', path.basename(tarball)], { cwd: work });
    const source = path.join(work, `mcrs-${tag}`);
    const releaseConfig = await readJson(path.join(source, 'mcrs.config.json'));
    const plan = await installFiles(source, root);
    log(`${plan.copy.length} files installed, ${plan.remove.length} old files removed`);

    if (options.skipDependencies) return;
    const config = await readJson(configFile);
    if (builtAppFits(config, releaseConfig)) {
      log('installing dependencies (production only: the built app fits this config)');
      run(npm, ['ci', '--omit=dev', '--no-audit', '--no-fund'], root);
    } else {
      log(
        'this config installs other modules than the release: installing everything and building the app',
      );
      run(npm, ['ci', '--no-audit', '--no-fund'], root);
      run(npm, ['run', 'build'], root);
    }
    log(`done: MCRS ${tag} is installed`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export { update };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argument = (name) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? undefined : process.argv[index + 1];
  };
  try {
    await update({
      check: process.argv.includes('--check'),
      version: argument('--version'),
      from: argument('--from'),
    });
  } catch (error) {
    console.error(`update: ${error.message}`);
    process.exit(1);
  }
}
