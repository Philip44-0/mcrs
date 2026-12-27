import { createServer, type Server } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpApp, createLogger, type ModuleContext } from '@mcrs/core-server';
import type { AuthProvider, AuthUser, OutputJob, OutputTargetSource } from '@mcrs/shared';
import escposPrinter, { noAddress, printersOf } from './index';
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

/** Starts the module; `values` are its settings and may change while it runs. */
async function start(values: Record<string, unknown>) {
  const log = createLogger('test', silent);
  const http = createHttpApp({ log, auth: () => auth });
  let source: OutputTargetSource | undefined;
  const provided: string[] = [];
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
      provide: (name: string, value: OutputTargetSource) => {
        provided.push(name);
        source = value;
      },
    },
  } as unknown as ModuleContext;
  await escposPrinter.register(context);
  http.finish();
  const server = http.app.listen(0);
  closing(server);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/escpos-printer`;
  const targets = () => source!.targets();
  const target = async (id: string) => (await targets()).find((t) => t.id === id)!;
  const call = async (method: string, path: string, as = 'admin') => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { 'x-test-user': as, cookie: `mcrs_csrf=${TOKEN}`, 'x-csrf-token': TOKEN },
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : JSON.parse(text) };
  };
  return { targets, target, call, provided };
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

describe('the ESC/POS printers', () => {
  it('are output targets for order tickets and receipts, one per printer, named by its name', async () => {
    const { targets, provided } = await start({
      printers: [
        { name: 'bar', host: '10.0.0.5' },
        { name: 'kitchen', host: '10.0.0.6', port: 9101 },
      ],
    });
    expect(provided).toEqual(['output.targets@1']);
    expect(await targets()).toEqual([
      expect.objectContaining({
        id: 'bar',
        kind: 'printer',
        accepts: ['order-ticket', 'receipt', 'closing-report'],
      }),
      expect.objectContaining({ id: 'kitchen', kind: 'printer' }),
    ]);
  });

  it('read the settings of the earlier single printer as one printer named "printer"', () => {
    expect(printersOf({ host: ' 10.0.0.5 ', port: 9101, paperWidth: 58, language: 'de' })).toEqual([
      { name: 'printer', host: '10.0.0.5', port: 9101, paperWidth: 58, language: 'de' },
    ]);
    expect(printersOf({})).toEqual([]);
    expect(printersOf(null)).toEqual([]);
    // The list wins over the old fields; defaults fill the gaps; broken entries and doubles go.
    expect(
      printersOf({
        host: 'old',
        printers: [{ name: 'bar' }, { name: 'bar', host: 'x' }, { host: 'no-name' }, 'nonsense'],
      }),
    ).toEqual([{ name: 'bar', host: '', port: 9100, paperWidth: 80, language: 'en' }]);
  });

  it('send each job to the address of its own printer, with the settings as they are now', async () => {
    const bar = await fakePrinter();
    const kitchen = await fakePrinter();
    const values: Record<string, unknown> = {
      printers: [{ name: 'bar', host: '127.0.0.1', port: bar.port, language: 'de' }],
    };
    const { target, targets } = await start(values);

    await (await target('bar')).send(job);
    expect(await targets()).toHaveLength(1);

    values['printers'] = [
      { name: 'bar', host: '127.0.0.1', port: bar.port, language: 'de' },
      { name: 'kitchen', host: '127.0.0.1', port: kitchen.port },
    ];
    await (await target('kitchen')).send(job);

    const [bytes] = await bar.received(1);
    const text = bytes!.toString('latin1');
    expect(text.startsWith('@')).toBe(true);
    expect(text).toContain('Tisch B1');
    expect(text).toContain('2x Suppe');
    expect(text.endsWith('VB')).toBe(true);
    expect((await kitchen.received(1))[0]!.toString('latin1')).toContain('Table B1');
  });

  it('fail the job with a readable reason, so output can log it and tell the admins', async () => {
    const empty = await start({ printers: [{ name: 'bar' }] });
    await expect((await empty.target('bar')).send(job)).rejects.toThrow(noAddress('bar'));
    const port = await closedPort();
    const down = await start({ printers: [{ name: 'bar', host: '127.0.0.1', port }] });
    await expect((await down.target('bar')).send(job)).rejects.toThrow(
      `printer 127.0.0.1:${port} is not reachable (ECONNREFUSED)`,
    );
  });

  it('give up on a printer that does not answer in time', async () => {
    // Nothing answers at this address: the connection hangs (or the network says so at once).
    const sent = sendRaw('10.255.255.1', 9100, Buffer.from('x'), 300);
    await expect(sent).rejects.toThrow(
      /^printer 10\.255\.255\.1:9100 (did not answer within 0\.3 s|is not reachable)/,
    );
  });

  it('print a test page on one printer for admins, and say what went wrong', async () => {
    const bar = await fakePrinter();
    const port = await closedPort();
    const { call } = await start({
      printers: [
        { name: 'bar', host: '127.0.0.1', port: bar.port, paperWidth: 58 },
        { name: 'kitchen' },
        { name: 'cellar', host: '127.0.0.1', port },
      ],
    });
    expect((await call('POST', '/test/bar', 'waiter')).status).toBe(403);
    expect((await call('POST', '/test/bar')).status).toBe(204);
    expect((await bar.received(1))[0]!.toString('latin1')).toContain('Test print');

    const empty = await call('POST', '/test/kitchen');
    expect(empty.status).toBe(409);
    expect(empty.body.error.code).toBe('escpos-printer.noAddress');

    const unknown = await call('POST', '/test/attic');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('escpos-printer.unknown');

    const down = await call('POST', '/test/cellar');
    expect(down.status).toBe(502);
    expect(down.body.error).toMatchObject({
      code: 'escpos-printer.failed',
      message: `printer 127.0.0.1:${port} is not reachable (ECONNREFUSED)`,
    });
  });
});
