#!/usr/bin/env node
/**
 * Smoke test of a release package (docs/releasing.md), as a restaurant PC would use it: unpack it
 * into an empty folder, install the production dependencies only (`npm ci --omit=dev`), start MCRS
 * on a free port and check that the API answers and the built app is served. The release workflow
 * runs it before publishing.
 *
 * Usage: node tools/smoke-release.mjs <mcrs-vX.Y.Z.tar.gz>
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TAR } from './package.mjs';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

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

async function waitFor(url, child, seconds = 60) {
  for (let i = 0; i < seconds * 4; i++) {
    if (child.exitCode !== null) throw new Error(`MCRS exited with code ${child.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`no answer from ${url} within ${seconds} s`);
}

export async function smoke(tarball) {
  const work = await mkdtemp(path.join(tmpdir(), 'mcrs-smoke-'));
  let child;
  try {
    execFileSync(TAR, ['-xzf', path.resolve(tarball)], { cwd: work });
    const [folder] = await readdir(work);
    const dir = path.join(work, folder);
    execFileSync(npm, ['ci', '--omit=dev', '--no-audit', '--no-fund'], {
      cwd: dir,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    const port = await freePort();
    let output = '';
    child = spawn(npm, ['start'], {
      cwd: dir,
      env: { ...process.env, PORT: String(port) },
      shell: process.platform === 'win32',
      // Its own process group outside Windows, so the server that npm starts (tsx, a child of npm)
      // can be ended with it. Otherwise the server outlives npm and keeps this script running.
      detached: process.platform !== 'win32',
    });
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const base = `http://127.0.0.1:${port}`;
    try {
      const health = await (await waitFor(`${base}/api/_core/health`, child)).json();
      if (health.status !== 'ok') throw new Error(`health: ${JSON.stringify(health)}`);
      const page = await fetch(`${base}/waiter/tables`, { headers: { accept: 'text/html' } });
      const html = await page.text();
      if (!page.ok || !html.includes('<script src="main-'))
        throw new Error(`the app is not served (${page.status})`);
    } catch (error) {
      throw new Error(`${error.message}\n--- MCRS output ---\n${output}`);
    }
    return { folder, port };
  } finally {
    if (child && child.exitCode === null) {
      // npm start runs tsx in a child process: end the whole tree (Windows) or group (elsewhere).
      if (process.platform === 'win32')
        execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
      else process.kill(-child.pid, 'SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tarball = process.argv[2];
  if (!tarball) {
    console.error('usage: node tools/smoke-release.mjs <mcrs-vX.Y.Z.tar.gz>');
    process.exit(1);
  }
  try {
    const { folder } = await smoke(tarball);
    console.log(`smoke-release: ${folder} installs, starts and serves the app and the API`);
    process.exit(0); // nothing left to wait for, even if a stray process still holds a pipe
  } catch (error) {
    console.error(`smoke-release: ${error.message}`);
    process.exit(1);
  }
}
