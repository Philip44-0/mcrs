import { createServer, type Server } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import type { AuthProvider, AuthUser, OutputJob, OutputTarget } from '@mcrs/shared';
import escposPrinter, { NO_ADDRESS } from './index';
import { sendRaw } from './send';

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});
const closing = (server: Server | HttpServer) =>
  closers.push(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** A stand-in printer on a free port: it keeps every job it gets. */
async function fakePrinter() {
  const jobs: Buffer[] = [];
  const server = createServer((socket) => {
    const parts: Buffer[] = [];
    socket.on('data', (part) => parts.push(part));
    socket.on('end', () => {
      jobs.push(Buffer.concat(parts));
      socket.end();
    });
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  closing(server);
  const received = async (count: number) => {
    for (let i = 0; i < 100 && jobs.length < count; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    return jobs;
  };
  return { port: (server.address() as AddressInfo).port, received };
}

/** A port nobody listens on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const users: Record<string, AuthUser> = {
  admin: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
};
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};
const TOKEN = 't'.repeat(43);

async function start(values: Record<string, unknown>) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  let target: OutputTarget | undefined;
  const context = {
    id: 'escpos-printer',
    config: {},
    dataDir: '/data',
    log: silent,
    routes: http.routes.scoped('escpos-printer'),
    modules: [],
    capabilities: {
      get: () => ({ get: async () => values }),
      tryGet: () => undefined,
      provide: (_name: string, value: OutputTarget) => void (target = value),
    },
  } as unknown as ModuleContext;
  await escposPrinter.register(context);
  http.finish();
  const server = http.app.listen(0);
  closing(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/escpos-printer`;
  const call = async (method: string, path: string, as = 'admin') => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'x-test-user': as, cookie: `mcrs_csrf=${TOKEN}`, 'x-csrf-token': TOKEN },
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  };
  return { target: target!, call };
}

const job: OutputJob = {
  id: 'j1',
  type: 'order-ticket',
  createdAt: '2026-11-30T12:05:00.000Z',
  table: { id: 't1', label: 'B1' },
  billId: 'b1',
  orderId: 'o1',
  lines: [{ itemId: 'soup', name: 'Suppe', qty: 2, priceCents: 550, note: null, path: [] }],
};

describe('the ESC/POS printer', () => {
  it('is an output target for order tickets and receipts', async () => {
    const { target } = await start({});
    expect(target).toMatchObject({
      id: 'printer',
      kind: 'printer',
      accepts: ['order-ticket', 'receipt'],
    });
  });

  it('sends a job to the printer address from the settings', async () => {
    const printer = await fakePrinter();
    const { target } = await start({ host: '127.0.0.1', port: printer.port, language: 'de' });

    await target.send(job);

    const [bytes] = await printer.received(1);
    const text = bytes!.toString('latin1');
    expect(text.startsWith('\x1b@')).toBe(true);
    expect(text).toContain('Tisch B1');
    expect(text).toContain('2x Suppe');
    expect(text.endsWith('\x1dVB\x03')).toBe(true);
  });

  it('fails the job with a readable reason, so output can log it and tell the admins', async () => {
    await expect((await start({})).target.send(job)).rejects.toThrow(NO_ADDRESS);
    const port = await closedPort();
    await expect((await start({ host: '127.0.0.1', port })).target.send(job)).rejects.toThrow(
      `printer 127.0.0.1:${port} is not reachable (ECONNREFUSED)`,
    );
  });

  it('gives up on a printer that does not answer in time', async () => {
    // Nothing answers at this address: the connection hangs (or the network says so at once).
    const sent = sendRaw('10.255.255.1', 9100, Buffer.from('x'), 300);
    await expect(sent).rejects.toThrow(
      /^printer 10\.255\.255\.1:9100 (did not answer within 0\.3 s|is not reachable)/,
    );
  });

  it('prints a test page for admins, and says what went wrong', async () => {
    const printer = await fakePrinter();
    const { call } = await start({ host: '127.0.0.1', port: printer.port, paperWidth: 58 });
    expect((await call('POST', '/test', 'waiter')).status).toBe(403);
    expect((await call('POST', '/test')).status).toBe(204);
    expect((await printer.received(1))[0]!.toString('latin1')).toContain('Test print');

    const empty = await (await start({})).call('POST', '/test');
    expect(empty.status).toBe(409);
    expect(empty.body.error.code).toBe('escpos-printer.noAddress');

    const port = await closedPort();
    const down = await (await start({ host: '127.0.0.1', port })).call('POST', '/test');
    expect(down.status).toBe(502);
    expect(down.body.error).toMatchObject({
      code: 'escpos-printer.failed',
      message: `printer 127.0.0.1:${port} is not reachable (ECONNREFUSED)`,
    });
  });
});
