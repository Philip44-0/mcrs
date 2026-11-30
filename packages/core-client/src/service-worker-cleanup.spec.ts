import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { HandshakeResponse } from '@mcrs/shared';
import { HandshakeService } from './handshake';
import {
  CLEANUP_RELOADED_KEY,
  SERVICE_WORKER_HOST,
  ServiceWorkerCleanup,
  type ServiceWorkerHost,
} from './service-worker-cleanup';

/** A browser with one service worker (controlling the page) and its caches. */
function fakeHost(controlled = true) {
  const unregistered: number[] = [];
  const caches = new Set(['ngsw:/:db:control', 'ngsw:/:1:assets:app:cache', 'other-cache']);
  const session = new Map<string, string>();
  let reloads = 0;
  const host: ServiceWorkerHost = {
    registrations: async () => [
      { unregister: async () => (unregistered.push(1), true) },
      { unregister: async () => (unregistered.push(2), true) },
    ],
    controlled: () => controlled,
    cacheNames: async () => [...caches],
    deleteCache: async (name) => caches.delete(name),
    reload: () => void reloads++,
    session: {
      getItem: (key) => session.get(key) ?? null,
      setItem: (key, value) => void session.set(key, value),
    },
  };
  return { host, unregistered, caches, session, reloads: () => reloads };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setUp(host: ServiceWorkerHost) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: SERVICE_WORKER_HOST, useValue: host },
    ],
  });
  return {
    http: TestBed.inject(HttpTestingController),
    handshake: TestBed.inject(HandshakeService),
  };
}

const answer = (serviceWorker?: boolean) =>
  ({
    compatible: true,
    policy: 'block',
    api: { server: '1', client: '1' },
    server: { fingerprint: 'a'.repeat(64), clientFingerprint: 'b'.repeat(64) },
    client: { clientFingerprint: 'b'.repeat(64) },
    diff: { missingOnClient: [], missingOnServer: [], versionMismatch: [] },
    ...(serviceWorker === undefined ? {} : { serviceWorker }),
  }) as HandshakeResponse;

describe('the service worker kill switch', () => {
  it('removes workers and the ngsw caches and reloads once when the server has no pwa', async () => {
    const fake = fakeHost();
    const { http, handshake } = setUp(fake.host);

    const running = handshake.run([]);
    http.expectOne('/api/_core/handshake').flush(answer(false));
    await running;
    await settle();

    expect(fake.unregistered).toEqual([1, 2]);
    expect([...fake.caches]).toEqual(['other-cache']);
    expect(fake.reloads()).toBe(1);
    expect(fake.session.get(CLEANUP_RELOADED_KEY)).toBe('1');

    await TestBed.inject(ServiceWorkerCleanup).run(); // after the reload: no second reload
    expect(fake.reloads()).toBe(1);
  });

  it('does not reload a page that no worker controls', async () => {
    const fake = fakeHost(false);
    setUp(fake.host);
    await TestBed.inject(ServiceWorkerCleanup).run();
    expect(fake.unregistered).toEqual([1, 2]);
    expect(fake.reloads()).toBe(0);
  });

  it('leaves everything alone when the server has pwa, or says nothing about it', async () => {
    for (const serviceWorker of [true, undefined]) {
      TestBed.resetTestingModule();
      const fake = fakeHost();
      const { http, handshake } = setUp(fake.host);
      const running = handshake.run([]);
      http.expectOne('/api/_core/handshake').flush(answer(serviceWorker));
      await running;
      await settle();
      expect(fake.unregistered).toEqual([]);
      expect(fake.caches.size).toBe(3);
    }
  });

  it('removes nothing when the handshake fails (offline)', async () => {
    const fake = fakeHost();
    const { http, handshake } = setUp(fake.host);
    const warn = console.warn;
    console.warn = () => {};
    try {
      const running = handshake.run([]);
      http.expectOne('/api/_core/handshake').error(new ProgressEvent('error'));
      await running;
    } finally {
      console.warn = warn;
    }
    await settle();
    expect(fake.unregistered).toEqual([]);
    expect(fake.reloads()).toBe(0);
  });
});
