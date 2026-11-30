import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../common';
import { createHttpApp } from './app';

const servers: Server[] = [];
const folders: string[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
  await Promise.all(folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const silent = { debug() {}, info() {}, warn() {}, error() {} };

async function start(clientRateLimit?: number) {
  const dir = await mkdtemp(path.join(tmpdir(), 'mcrs-client-'));
  folders.push(dir);
  await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>MCRS</title>');
  await writeFile(path.join(dir, 'main-AB12CD34.js'), 'console.log(1)');
  await writeFile(path.join(dir, 'ngsw.json'), '{}');
  const http = createHttpApp({
    log: createLogger('http', silent),
    auth: () => undefined,
    clientDir: dir,
    ...(clientRateLimit === undefined ? {} : { clientRateLimit }),
  });
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('serving the built client', () => {
  it('serves the files of the client build, hashed ones for a year, the rest always fresh', async () => {
    const url = await start();

    const script = await fetch(`${url}/main-AB12CD34.js`);
    expect(script.status).toBe(200);
    expect(await script.text()).toBe('console.log(1)');
    expect(script.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    const manifest = await fetch(`${url}/ngsw.json`);
    expect(manifest.headers.get('cache-control')).toBe('no-cache');
  });

  it('answers app pages with index.html, so a reload on /waiter/tables works', async () => {
    const url = await start();
    for (const page of ['/', '/waiter/tables', '/admin/reports?x=1']) {
      const answer = await fetch(`${url}${page}`, { headers: { accept: 'text/html' } });
      expect(answer.status).toBe(200);
      expect(await answer.text()).toContain('<title>MCRS</title>');
      expect(answer.headers.get('cache-control')).toBe('no-cache');
    }
  });

  it('keeps the API answers JSON, also for unknown API paths, and does not invent missing files', async () => {
    const url = await start();
    const api = await fetch(`${url}/api/nothing`, { headers: { accept: 'text/html' } });
    expect(api.status).toBe(404);
    expect((await api.json()).error.code).toBe('api.notFound');

    const image = await fetch(`${url}/missing.png`, { headers: { accept: 'image/png' } });
    expect(image.status).toBe(404);
  });

  it('limits how often one address may ask for files, and leaves the API out of it', async () => {
    const url = await start(3);
    const page = () => fetch(`${url}/`, { headers: { accept: 'text/html' } });

    expect((await page()).status).toBe(200);
    expect((await fetch(`${url}/main-AB12CD34.js`)).status).toBe(200);
    expect((await page()).status).toBe(200);
    const fourth = await page();
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get('retry-after')).not.toBeNull();

    // The API has its own rules: the file limit does not count or block it.
    expect((await fetch(`${url}/api/nothing`)).status).toBe(404);
  });
});
