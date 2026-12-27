import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  FeatureFlags,
  REQUEST_QUEUE,
  provideClientModules,
  type QueueResult,
} from '@mcrs/core-client';
import pwa from './index';
import { MemoryQueueStore, OfflineQueue, QUEUE_STORE, QueueIndicator, retryDelay } from './queue';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const URL = '/api/orders/bills/t1/orders';

async function setUp(store = new MemoryQueueStore()) {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([pwa]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: QUEUE_STORE, useValue: store },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const queue = TestBed.inject(OfflineQueue);
  await queue.start();
  const results: QueueResult[] = [];
  queue.results.subscribe((result) => results.push(result));
  return { http, queue, store, results };
}

const order = (id: string) => ({ id, url: URL, body: { id, lines: [] }, label: 'B1' });

describe('the offline queue', () => {
  it('is the REQUEST_QUEUE of the app', async () => {
    const { queue } = await setUp();
    expect(TestBed.inject(REQUEST_QUEUE)).toBe(queue);
  });

  it('takes new requests until pwa.offlineQueue is switched off; what waits still goes out (#246)', async () => {
    const { http, queue } = await setUp();
    expect(queue.enabled()).toBe(true);
    await queue.enqueue(order('o1'));

    TestBed.inject(FeatureFlags).setChoice('pwa.offlineQueue', false);

    expect(queue.enabled()).toBe(false);
    const flushing = queue.flush();
    http.expectOne(URL).flush({}, { status: 201, statusText: 'Created' });
    await flushing;
    expect(queue.requests()).toEqual([]);
    localStorage.clear();
  });

  it('keeps a request, sends it again with the same body and reports the answer', async () => {
    const { http, queue, store, results } = await setUp();
    await queue.enqueue(order('o1'));
    await queue.enqueue(order('o1')); // the same id is kept once

    expect(queue.requests().map((r) => r.id)).toEqual(['o1']);
    expect((await store.all()).map((r) => r.id)).toEqual(['o1']);

    const flushing = queue.flush();
    const request = http.expectOne(URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ id: 'o1', lines: [] });
    request.flush({ order: { id: 'o1' } }, { status: 201, statusText: 'Created' });
    await flushing;

    expect(results).toEqual([
      { id: 'o1', url: URL, ok: true, status: 200, body: { order: { id: 'o1' } } },
    ]);
    expect(queue.requests()).toEqual([]);
    expect(await store.all()).toEqual([]);
  });

  it('keeps waiting while there is no answer, and counts the tries', async () => {
    const { http, queue, results } = await setUp();
    await queue.enqueue(order('o1'));
    await queue.enqueue(order('o2'));

    const flushing = queue.flush();
    http.expectOne(URL).error(new ProgressEvent('error')); // offline
    await flushing;
    http.expectNone(URL); // stops at the first one without an answer

    expect(queue.requests().map((r) => [r.id, r.attempts])).toEqual([
      ['o1', 1],
      ['o2', 0],
    ]);
    expect(results).toEqual([]);

    const again = queue.flush();
    http.expectOne(URL).flush(null, { status: 503, statusText: 'Unavailable' });
    await again;
    expect(queue.requests().map((r) => r.attempts)).toEqual([2, 0]);
  });

  it('reports a refusal (for example sold out) and drops it', async () => {
    const { http, queue, results } = await setUp();
    await queue.enqueue(order('o1'));

    const flushing = queue.flush();
    const error = { error: { code: 'stock.soldOut', details: { itemId: 'cola' } } };
    http.expectOne(URL).flush(error, { status: 409, statusText: 'Conflict' });
    await flushing;

    expect(results).toEqual([{ id: 'o1', url: URL, ok: false, status: 409, body: error }]);
    expect(queue.requests()).toEqual([]);
  });

  it('keeps a request while the user is logged out (401)', async () => {
    const { http, queue } = await setUp();
    await queue.enqueue(order('o1'));
    const flushing = queue.flush();
    http.expectOne(URL).flush(null, { status: 401, statusText: 'Unauthorized' });
    await flushing;
    expect(queue.requests()).toHaveLength(1);
  });

  it('picks up what an earlier visit left', async () => {
    const store = new MemoryQueueStore();
    await store.put({ ...order('o9'), queuedAt: '2026-11-30T10:00:00.000Z', attempts: 3 });
    const { queue } = await setUp(store);
    expect(queue.requests().map((r) => r.id)).toEqual(['o9']);
  });

  it('waits longer after every try, at most a minute', () => {
    expect([0, 1, 2, 3, 4, 10].map(retryDelay)).toEqual([5000, 10000, 20000, 40000, 60000, 60000]);
  });

  it('shows in the top bar how many wait, and a tap sends them', async () => {
    const { http, queue } = await setUp();
    const fixture = TestBed.createComponent(QueueIndicator);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('button')).toBeNull();

    await queue.enqueue(order('o1'));
    fixture.detectChanges();
    expect(element.querySelector('button')!.textContent!.trim()).toBe('⟳ 1');
    expect(element.querySelector('button')!.getAttribute('aria-label')).toContain(
      '1 order(s) waiting',
    );

    element.querySelector('button')!.click();
    http.expectOne(URL).flush({}, { status: 201, statusText: 'Created' });
    await settle();
    fixture.detectChanges();
    expect(element.querySelector('button')).toBeNull();
  });
});
