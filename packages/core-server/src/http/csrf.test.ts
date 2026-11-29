import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../common';
import { createHttpApp } from './app';
import { CSRF_COOKIE, CSRF_HEADER } from './csrf';

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

const silent = { debug() {}, info() {}, warn() {}, error() {} };

/** A server with one public route per method under /api/demo/thing, and the core routes. */
async function start() {
  const http = createHttpApp({ log: createLogger('http', silent), auth: () => undefined });
  const routes = http.routes.scoped('demo');
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const)
    routes.add({
      method,
      path: '/thing',
      access: 'public',
      handler: (_request, response) => void response.json({ done: method }),
    });
  http.finish();
  const server = http.app.listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { host, url: `http://${host}` };
}

/** The mcrs_csrf cookie a response sets: its value and the whole header. */
function csrfCookie(response: Response): { value: string; header: string } | null {
  const header = response.headers.getSetCookie().find((c) => c.startsWith(`${CSRF_COOKIE}=`));
  return header === undefined
    ? null
    : { value: header.slice(CSRF_COOKIE.length + 1).split(';')[0]!, header };
}

const TOKEN = 'a'.repeat(43);
const withToken = (token = TOKEN, header = token) => ({
  cookie: `${CSRF_COOKIE}=${token}`,
  [CSRF_HEADER]: header,
});

describe('CSRF protection', () => {
  it('hands out a readable token cookie with the first API answer', async () => {
    const { url } = await start();

    const response = await fetch(`${url}/api/_core/health`);

    const cookie = csrfCookie(response)!;
    expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie.header).toMatch(/; Path=\//);
    expect(cookie.header).toMatch(/; SameSite=Lax/);
    expect(cookie.header).not.toMatch(/HttpOnly/); // the client has to read it
  });

  it('keeps a token the client has, and gives every client its own', async () => {
    const { url } = await start();

    const kept = await fetch(`${url}/api/demo/thing`, { headers: { cookie: withToken().cookie } });
    expect(csrfCookie(kept)).toBeNull();

    const first = csrfCookie(await fetch(`${url}/api/demo/thing`))!.value;
    const second = csrfCookie(await fetch(`${url}/api/demo/thing`))!.value;
    expect(first).not.toBe(second);
  });

  it('lets GET through without a token', async () => {
    const { url } = await start();

    expect((await fetch(`${url}/api/demo/thing`)).status).toBe(200);
  });

  it('lets POST, PUT, PATCH and DELETE through with the matching header', async () => {
    const { url } = await start();

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await fetch(`${url}/api/demo/thing`, { method, headers: withToken() });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ done: method });
    }
  });

  it('rejects a missing or wrong token', async () => {
    const { url } = await start();
    const cases: Array<Record<string, string>> = [
      {}, // neither cookie nor header
      { cookie: withToken().cookie }, // cookie only: what another website could make a browser send
      { [CSRF_HEADER]: TOKEN }, // header only
      withToken(TOKEN, 'b'.repeat(43)), // different values
      withToken(TOKEN, TOKEN.slice(1)), // different length
      withToken('short', 'short'), // not a token
    ];

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      for (const headers of cases) {
        const response = await fetch(`${url}/api/demo/thing`, { method, headers });
        expect(response.status).toBe(403);
        expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
          'csrf.badToken',
        );
      }
  });

  it('rejects an Origin that is not the server itself', async () => {
    const { url, host } = await start();

    for (const origin of [
      'http://evil.example',
      'null',
      `http://${host}.evil.example`,
      'garbage',
    ]) {
      const response = await fetch(`${url}/api/demo/thing`, {
        method: 'POST',
        headers: { ...withToken(), origin },
      });
      expect(response.status).toBe(403);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
        'csrf.badOrigin',
      );
    }

    const same = await fetch(`${url}/api/demo/thing`, {
      method: 'POST',
      headers: { ...withToken(), origin: `http://${host}` },
    });
    expect(same.status).toBe(200);
  });

  it('checks before the body is read, and before the route is looked up', async () => {
    const { url } = await start();

    const response = await fetch(`${url}/api/nowhere`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ not json',
    });

    expect(response.status).toBe(403);
  });

  it('lets the handshake through without a token: it is the first call of a client and changes nothing', async () => {
    const { url } = await start();

    const response = await fetch(`${url}/api/_core/handshake`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });

    expect(response.status).not.toBe(403);
  });
});
