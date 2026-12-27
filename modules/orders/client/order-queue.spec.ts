import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  DIALOG_SERVICE,
  REQUEST_QUEUE,
  provideClientModules,
  type QueueResult,
  type QueuedRequest,
  type RequestQueue,
} from '@mcrs/core-client';
import type { TableBill } from '@mcrs/shared';
import { Subject } from 'rxjs';
import { DraftService } from './draft.service';
import orders from './index';

class FakeQueue implements RequestQueue {
  readonly list = signal<QueuedRequest[]>([]);
  readonly requests = this.list.asReadonly();
  readonly answers = new Subject<QueueResult>();
  readonly results = this.answers.asObservable();
  accepts = true;
  enabled() {
    return this.accepts;
  }
  async enqueue(request: { id: string; url: string; body: unknown; label: string }) {
    this.list.update((list) => [
      ...list,
      { ...request, queuedAt: '2026-11-30T12:00:00.000Z', attempts: 0 },
    ]);
  }
}

const empty: TableBill = { table: { id: 't1', label: 'B1' }, bill: null };
const cola = { id: 'cola', name: 'Cola', priceCents: 350 };
const URL = '/api/orders/bills/t1/orders';

async function open() {
  localStorage.clear();
  const queue = new FakeQueue();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideLocationMocks(),
      { provide: REQUEST_QUEUE, useValue: queue },
      { provide: DIALOG_SERVICE, useValue: {} },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const draft = TestBed.inject(DraftService);
  const settle = async () => {
    for (let round = 0; round < 3; round++) {
      await new Promise((resolve) => setTimeout(resolve));
      for (const request of http.match((r) => r.method === 'GET' && r.url === URL.slice(0, -7)))
        request.flush(empty);
    }
    harness.detectChanges();
  };
  draft.add('t1', cola);
  draft.add('t1', cola);
  const navigation = harness.navigateByUrl('/waiter/t/t1/bill');
  await settle();
  await navigation;
  await settle();
  const page = () => harness.routeNativeElement as HTMLElement;
  const send = async () => {
    page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.click();
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { http, queue, draft, settle, page, send };
}

describe('orders with the offline queue', () => {
  afterEach(() => localStorage.clear());

  it('keeps the order for Send again when the queue takes nothing new (#246)', async () => {
    const { http, queue, draft, settle, page, send } = await open();
    queue.accepts = false;

    await send();
    http.expectOne(URL).error(new ProgressEvent('error'));
    await settle();

    expect(queue.requests()).toEqual([]);
    expect(draft.pending('t1')).not.toBeNull();
    expect(page().querySelector('.mcrs-orders-send-error')).not.toBeNull();
  });

  it('still takes the answer to an order that was queued before it was switched off (#246)', async () => {
    const { http, queue, draft, settle, send } = await open();
    await send();
    http.expectOne(URL).error(new ProgressEvent('error'));
    await settle();
    queue.accepts = false;

    queue.answers.next({ id: draft.pending('t1')!.id, url: URL, ok: true, status: 200, body: {} });
    await settle();

    expect(draft.pending('t1')).toBeNull();
    expect(draft.lines('t1')).toEqual([]);
  });

  it('hands an order without an answer to the queue and says it goes out by itself', async () => {
    const { http, queue, draft, settle, page, send } = await open();

    await send();
    http.expectOne(URL).error(new ProgressEvent('error'));
    await settle();

    const order = draft.pending('t1')!;
    expect(queue.requests()).toEqual([
      expect.objectContaining({ id: order.id, url: URL, body: order, label: 'B1' }),
    ]);
    expect(page().querySelector('.mcrs-orders-send-error')).toBeNull();
    expect(page().querySelector('.mcrs-orders-pending')!.textContent).toContain(
      'sent by itself as soon as the connection is back',
    );
  });

  it('takes the lines off the draft when the queue reports the order stored', async () => {
    const { http, queue, draft, settle, send } = await open();
    await send();
    http.expectOne(URL).error(new ProgressEvent('error'));
    await settle();
    const id = draft.pending('t1')!.id;

    queue.answers.next({ id: 'other', url: URL, ok: true, status: 200, body: {} }); // not ours
    expect(draft.lines('t1')).toHaveLength(1);

    queue.answers.next({ id, url: URL, ok: true, status: 200, body: {} });
    await settle();
    expect(draft.pending('t1')).toBeNull();
    expect(draft.lines('t1')).toEqual([]);
  });

  it('keeps the lines and says why when the queue reports a refusal', async () => {
    const { http, queue, draft, settle, page, send } = await open();
    await send();
    http.expectOne(URL).error(new ProgressEvent('error'));
    await settle();
    const id = draft.pending('t1')!.id;

    queue.answers.next({
      id,
      url: URL,
      ok: false,
      status: 409,
      body: { error: { code: 'stock.soldOut', details: { itemId: 'cola' } } },
    });
    await settle();

    expect(draft.pending('t1')).toBeNull();
    expect(draft.lines('t1')[0]!.qty).toBe(2);
    expect(page().querySelector('.mcrs-orders-send-error')!.textContent).toContain('Cola');
  });
});
