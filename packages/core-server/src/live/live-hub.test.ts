import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { LIVE_RESET, type AuthProvider, type AuthUser } from '@mcrs/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../common';
import { createHttpApp } from '../http';
import { LiveHub } from './live-hub';

const silent = { debug() {}, info() {}, warn() {}, error() {} };
const users: Record<string, AuthUser> = {
  admin: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  waiter: { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] },
};
const auth: AuthProvider = {
  user: (request) =>
    users[(request as { header(n: string): string }).header('x-test-user')] ?? null,
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function start(options: { heartbeatMs?: number; bufferSize?: number } = {}) {
  const log = createLogger('test', silent);
  const hub = new LiveHub({ log, ...options });
  const app = createHttpApp({ log, auth: () => auth, live: hub });
  app.finish();
  const server: Server = app.app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  cleanups.push(() => {
    hub.close();
    server.close();
  });

  /** Opens the event stream as `as` and collects what arrives. */
  function open(as?: string, headers: Record<string, string> = {}, query = '') {
    let text = '';
    let status = 0;
    const request = http.get(
      {
        port,
        path: `/api/_core/events${query}`,
        headers: { ...(as ? { 'x-test-user': as } : {}), ...headers },
      },
      (response) => {
        status = response.statusCode ?? 0;
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
      },
    );
    request.on('error', () => {});
    cleanups.push(() => request.destroy());
    return {
      status: () => status,
      text: () => text,
      /** The data of the events that arrived, parsed, with their ids. */
      events: () =>
        text
          .split('\n\n')
          .filter((block) => block.includes('data: '))
          .map((block) => {
            const id = /^id: (.*)$/m.exec(block)?.[1];
            const data = JSON.parse(/^data: (.*)$/m.exec(block)![1]!) as {
              topic: string;
              payload: unknown;
            };
            return { id, ...data };
          }),
    };
  }
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  };
  return { hub, open, until };
}

describe('the live hub (GET /api/_core/events)', () => {
  it('needs a session', async () => {
    const { open, until } = await start();
    const anonymous = open();
    await until(() => anonymous.status() !== 0);
    expect(anonymous.status()).toBe(401);
  });

  it('streams published messages to every connected client', async () => {
    const { hub, open, until } = await start();
    const anna = open('admin');
    const bert = open('waiter');
    await until(() => hub.connections === 2 && anna.status() !== 0);
    expect(anna.status()).toBe(200);

    hub.publish('stock.changed', { itemId: 'cola', quantity: 3 });
    hub.publish('catalog.changed');
    await until(() => bert.events().length === 2 && anna.events().length === 2);

    expect(bert.events().map(({ topic, payload }) => ({ topic, payload }))).toEqual([
      { topic: 'stock.changed', payload: { itemId: 'cola', quantity: 3 } },
      { topic: 'catalog.changed', payload: null },
    ]);
    expect(bert.events()[0]!.id).toMatch(/^[0-9a-f]{8}-1$/);
    expect(bert.text()).toContain('retry: 3000');
  });

  it('delivers a message with roles only to users with one of them', async () => {
    const { hub, open, until } = await start();
    const anna = open('admin');
    const bert = open('waiter');
    await until(() => hub.connections === 2);

    hub.publish('orders.bill.paid', { total: 1 }, { roles: ['admin'] });
    hub.publish('tables.changed');
    await until(() => bert.events().length === 1 && anna.events().length === 2);
    await new Promise((r) => setTimeout(r, 30));

    expect(anna.events().map((e) => e.topic)).toEqual(['orders.bill.paid', 'tables.changed']);
    expect(bert.events().map((e) => e.topic)).toEqual(['tables.changed']);
  });

  it('delivers a message with userIds only to those users, on every phone they have (#237)', async () => {
    const { hub, open, until } = await start();
    const anna = open('admin');
    const bert = open('waiter');
    const bert2 = open('waiter');
    await until(() => hub.connections === 3);

    hub.publish('settings.me.changed', { moduleId: 'theme' }, { userIds: ['2'] });
    hub.publish('tables.changed');
    await until(() => bert.events().length === 2 && bert2.events().length === 2);
    await new Promise((r) => setTimeout(r, 30));

    expect(anna.events().map((e) => e.topic)).toEqual(['tables.changed']);
    expect(bert.events().map((e) => e.topic)).toEqual(['settings.me.changed', 'tables.changed']);
    expect(bert2.events().map((e) => e.topic)).toEqual(['settings.me.changed', 'tables.changed']);
  });

  it('keeps a message for one user from others that reconnect later (#237)', async () => {
    const { hub, open, until } = await start();
    const first = open('admin');
    await until(() => hub.connections === 1);
    hub.publish('stock.changed', { n: 1 });
    await until(() => first.events().length === 1);
    const lastId = first.events()[0]!.id!;

    hub.publish('settings.me.changed', { moduleId: 'theme' }, { userIds: ['2'] });
    hub.publish('stock.changed', { n: 2 });
    const annaBack = open('admin', { 'last-event-id': lastId });
    const bertBack = open('waiter', { 'last-event-id': lastId });
    await until(() => annaBack.events().length === 1 && bertBack.events().length === 2);

    expect(annaBack.events().map((e) => e.topic)).toEqual(['stock.changed']);
    expect(bertBack.events().map((e) => e.topic)).toEqual(['settings.me.changed', 'stock.changed']);
  });

  it('needs both when roles and userIds are given (#237)', async () => {
    const { hub, open, until } = await start();
    const bert = open('waiter');
    const anna = open('admin');
    await until(() => hub.connections === 2);

    hub.publish('stock.changed', null, { roles: ['admin'], userIds: ['2'] });
    hub.publish('tables.changed');
    await until(() => bert.events().length === 1 && anna.events().length === 1);
    await new Promise((r) => setTimeout(r, 30));

    expect(bert.events().map((e) => e.topic)).toEqual(['tables.changed']);
    expect(anna.events().map((e) => e.topic)).toEqual(['tables.changed']);
  });

  it('sends what a client missed when it comes back with Last-Event-ID, still by role', async () => {
    const { hub, open, until } = await start();
    const first = open('waiter');
    await until(() => hub.connections === 1);
    hub.publish('stock.changed', { n: 1 });
    await until(() => first.events().length === 1);
    const lastId = first.events()[0]!.id!;

    hub.publish('stock.changed', { n: 2 });
    hub.publish('orders.bill.paid', null, { roles: ['admin'] });
    hub.publish('stock.changed', { n: 3 });

    const back = open('waiter', { 'last-event-id': lastId });
    await until(() => back.events().length === 2);
    expect(back.events().map((e) => e.payload)).toEqual([{ n: 2 }, { n: 3 }]);

    // EventSource cannot set headers on a new connection: the query parameter works too.
    const viaQuery = open('waiter', {}, `?lastEventId=${lastId}`);
    await until(() => viaQuery.events().length === 2);
    expect(viaQuery.events().map((e) => e.payload)).toEqual([{ n: 2 }, { n: 3 }]);
  });

  it('tells a client to load everything again when its id is unknown or too old', async () => {
    const { hub, open, until } = await start({ bufferSize: 2 });
    const first = open('waiter');
    await until(() => hub.connections === 1);
    hub.publish('stock.changed', { n: 1 });
    await until(() => first.events().length === 1);
    const lastId = first.events()[0]!.id!;
    for (const n of [2, 3, 4]) hub.publish('stock.changed', { n }); // n: 2 drops out of the buffer

    const tooOld = open('waiter', { 'last-event-id': lastId });
    const otherServer = open('waiter', { 'last-event-id': 'deadbeef-7' });
    await until(() => tooOld.events().length === 1 && otherServer.events().length === 1);

    expect(tooOld.events()).toEqual([{ id: undefined, topic: LIVE_RESET, payload: null }]);
    expect(otherServer.events()[0]!.topic).toBe(LIVE_RESET);
  });

  it('keeps idle connections open with a heartbeat', async () => {
    const { hub, open, until } = await start({ heartbeatMs: 20 });
    const client = open('waiter');
    await until(() => hub.connections === 1);

    await until(() => client.text().includes(': ping'));

    expect(client.text()).toContain(': ping\n\n');
  });

  it('forgets clients that leave, and ends every stream when it is closed', async () => {
    const { hub, open, until } = await start();
    open('waiter');
    open('admin');
    await until(() => hub.connections === 2);

    hub.close();

    expect(hub.connections).toBe(0);
  });

  it('refuses topics that do not look like module.what', async () => {
    const { hub } = await start();
    expect(() => hub.publish('Stock')).toThrow('module.what');
    expect(() => hub.publish('stock')).toThrow('module.what');
    expect(() => hub.publish('stock.changed')).not.toThrow();
  });
});
