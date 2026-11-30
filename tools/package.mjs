#!/usr/bin/env node
/**
 * Builds the release package (docs/releasing.md): everything needed to run MCRS without Git and
 * without building the app. Run it after `npm run build`.
 *
 * It contains the tracked files of the repository (without `.github`), the built app
 * (`apps/client/dist/client/browser`) and `.mcrs-release-files`, the list of all files in the
 * package, which the updater (tools/update.mjs) uses to remove files a newer release no longer has.
 *
 * Output in `release/`: `mcrs-v<version>.tar.gz` (used by the updater), `mcrs-v<version>.zip` (for
 * unpacking by hand on Windows) and `SHA256SUMS`.
 *
 * Usage: node tools/package.mjs [--out <folder>]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The built app, relative to the repository (the default `clientDir` of mcrs.config.json). */
export const CLIENT_BUILD = 'apps/client/dist/client/browser';

/** tar: on Windows the system's bsdtar (it also writes zip); Git's GNU tar reads "C:" as a host. */
export const TAR =
  process.platform === 'win32' &&
  existsSync(path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'tar.exe'))
    ? path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32', 'tar.exe')
    : 'tar';

/** The file that lists every file of a release package. */
export const FILE_LIST = '.mcrs-release-files';

/** Tracked files that do not belong in a package. */
export function inPackage(file) {
  return !file.startsWith('.github/') && !file.startsWith('.claude/');
}

/** Every file below a folder, relative to `base`, with forward slashes. */
export async function filesBelow(dir, base = dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await filesBelow(full, base)));
    else if (entry.isFile()) files.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return files;
}

export async function sha256(file) {
  return createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
}

/** Builds the package from `root` into `out`; returns the archive paths. */
export async function buildPackage(root, out) {
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const name = `mcrs-v${version}`;
  if (!existsSync(path.join(root, CLIENT_BUILD, 'index.html')))
    throw new Error(`no built app in ${CLIENT_BUILD}: run "npm run build" first`);

  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file !== '' && inPackage(file) && existsSync(path.join(root, file)));
  const built = (await filesBelow(path.join(root, CLIENT_BUILD))).map(
    (file) => `${CLIENT_BUILD}/${file}`,
  );
  const files = [...new Set([...tracked, ...built])].sort();

  await rm(out, { recursive: true, force: true });
  const stage = path.join(out, name);
  for (const file of files) {
    const target = path.join(stage, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(root, file), target);
  }
  await writeFile(path.join(stage, FILE_LIST), [...files, FILE_LIST].join('\n') + '\n');

  const tarball = path.join(out, `${name}.tar.gz`);
  const zip = path.join(out, `${name}.zip`);
  // Relative names (cwd: out), so no tar mistakes a drive letter for a host.
  execFileSync(TAR, ['-czf', path.basename(tarball), name], { cwd: out });
  if (TAR === 'tar') execFileSync('zip', ['-qr', path.basename(zip), name], { cwd: out });
  else execFileSync(TAR, ['-a', '-cf', path.basename(zip), name], { cwd: out });
  await rm(stage, { recursive: true, force: true });

  const sums = [];
  for (const file of [tarball, zip]) sums.push(`${await sha256(file)}  ${path.basename(file)}`);
  await writeFile(path.join(out, 'SHA256SUMS'), sums.join('\n') + '\n');
  return { name, tarball, zip, files: files.length + 1 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf('--out');
  const out = path.resolve(
    index === -1 ? path.join(REPO_ROOT, 'release') : process.argv[index + 1],
  );
  try {
    const result = await buildPackage(REPO_ROOT, out);
    console.log(`package: ${result.name} (${result.files} files)`);
    console.log(`  ${result.tarball}\n  ${result.zip}\n  ${path.join(out, 'SHA256SUMS')}`);
  } catch (error) {
    console.error(`package: ${error.message}`);
    process.exit(1);
  }
}
