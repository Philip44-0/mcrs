import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { LiveService, provideClientModules } from '@mcrs/core-client';
import type { KitchenTicket } from '@mcrs/shared';
import { Subject, filter } from 'rxjs';
import kitchenDisplay from './index';

class FakeLive {
  readonly messages = new Subject<string>();
  changes(...topics: string[]) {
    return this.messages.pipe(filter((topic) => topic === 'live.reset' || topics.includes(topic)));
  }
}

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const ticket = (id: string, label: string, createdAt: string, extra: Partial<KitchenTicket> = {}) =>
  ({
    id,
    table: { id: `t-${label}`, label },
    orderId: `o-${id}`,
    lines: [{ name: 'Soup', qty: 2, note: null }],
    createdAt,
    ...extra,
  }) satisfies KitchenTicket;

async function open(tickets: KitchenTicket[], config: object = {}) {
  const live = new FakeLive();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([kitchenDisplay]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: LiveService, useValue: live },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/display');
  http.expectOne('/api/kitchen-display/config').flush({
    lateAfterMinutes: 15,
    showMinutes: true,
    warnAfterMinutes: null,
    ...config,
  });
  http.expectOne('/api/kitchen-display/tickets').flush({ tickets });
  await settle();
  harness.detectChanges();
  const page = harness.routeNativeElement as HTMLElement;
  const text = (element: Element) => element.textContent!.replace(/\s+/g, ' ').trim();
  return { http, harness, page, live, text };
}

describe('the kitchen display board', () => {
  it('shows the open tickets with table, items, quantities, notes and age', async () => {
    const { page, text } = await open([
      ticket('k1', 'B1', minutesAgo(20), {
        lines: [
          { name: 'Soup', qty: 2, note: 'no onions' },
          { name: 'Schnitzel', qty: 1, note: null },
        ],
      }),
      ticket('k2', '7', minutesAgo(0)),
    ]);

    const tiles = [...page.querySelectorAll('.mcrs-kitchen-ticket')];
    expect(tiles).toHaveLength(2);
    expect(text(tiles[0]!.querySelector('.mcrs-kitchen-table')!)).toBe('Table B1');
    expect(text(tiles[0]!.querySelector('.mcrs-kitchen-age')!)).toBe('20 min');
    const parts = (li: Element) => [...li.children].map(text).join(' ');
    expect([...tiles[0]!.querySelectorAll('.mcrs-kitchen-lines li')].map(parts)).toEqual([
      '2× Soup no onions',
      '1× Schnitzel',
    ]);
    expect(tiles[0]!.classList).toContain('mcrs-kitchen-late');
    expect(text(tiles[1]!.querySelector('.mcrs-kitchen-age')!)).toBe('just now');
    expect(tiles[1]!.classList).not.toContain('mcrs-kitchen-late');
    expect(text(page.querySelector('.mcrs-kitchen-count')!)).toBe('2 open');
  });

  it('crosses out cancelled pieces and marks the ticket as changed (#185)', async () => {
    const { page, text } = await open([
      ticket('k1', 'B1', minutesAgo(1), {
        lines: [
          { name: 'Soup', qty: 3, note: 'hot', cancelled: 1 },
          { name: 'Bread', qty: 1, note: null, cancelled: 1 },
        ],
      }),
      ticket('k2', '7', minutesAgo(0)),
    ]);

    const [changed, other] = [...page.querySelectorAll('.mcrs-kitchen-ticket')];
    const rows = [...changed!.querySelectorAll('.mcrs-kitchen-lines li')].map((li) => ({
      text: [...li.children].map(text).join(' '),
      struck: li.classList.contains('mcrs-kitchen-cancelled'),
    }));
    expect(rows).toEqual([
      { text: '2× Soup hot', struck: false },
      { text: '1× Soup Cancelled', struck: true },
      { text: '1× Bread Cancelled', struck: true },
    ]);
    expect(changed!.classList).toContain('mcrs-kitchen-changed');
    expect(text(changed!.querySelector('.mcrs-kitchen-badge')!)).toBe('Changed');
    expect(other!.classList).not.toContain('mcrs-kitchen-changed');
  });

  it('says where a ticket came from when its bill moved to another table (#227)', async () => {
    const { page, text } = await open([
      ticket('k1', 'B3', minutesAgo(1), { movedFrom: 'B1' }),
      ticket('k2', 'B7', minutesAgo(0)),
    ]);

    const [moved, other] = [...page.querySelectorAll('.mcrs-kitchen-ticket')];
    expect(text(moved!.querySelector('.mcrs-kitchen-table')!)).toBe('Table B3');
    expect(text(moved!.querySelector('.mcrs-kitchen-moved')!)).toBe('was B1');
    expect(other!.querySelector('.mcrs-kitchen-moved')).toBeNull();
  });

  it('takes a ticket off with Done', async () => {
    const { http, harness, page } = await open([ticket('k1', 'B1', minutesAgo(2))]);

    page.querySelector<HTMLButtonElement>('.mcrs-kitchen-done')!.click();
    const done = http.expectOne('/api/kitchen-display/tickets/k1/done');
    expect(done.request.method).toBe('POST');
    done.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    http.expectOne('/api/kitchen-display/tickets').flush({ tickets: [] });
    await settle();
    harness.detectChanges();

    expect(page.querySelector('.mcrs-kitchen-ticket')).toBeNull();
    expect(page.querySelector('.mcrs-kitchen-empty')!.textContent).toContain('No open orders.');
  });

  it('shows new tickets as soon as the server says so', async () => {
    const { http, harness, page, live } = await open([]);

    live.messages.next('kitchen-display.changed');
    await settle(150);
    http
      .expectOne('/api/kitchen-display/tickets')
      .flush({ tickets: [ticket('k9', 'B4', minutesAgo(0))] });
    await settle();
    harness.detectChanges();

    expect(page.querySelector('.mcrs-kitchen-table')!.textContent).toContain('Table B4');
  });
});

describe('late tickets as the admin set them (#247)', () => {
  const tickets = [
    ticket('k1', 'B1', minutesAgo(9)),
    ticket('k2', 'B2', minutesAgo(10)),
    ticket('k3', 'B3', minutesAgo(19)),
    ticket('k4', 'B4', minutesAgo(20)),
  ];
  const marks = (page: Element) =>
    [...page.querySelectorAll('.mcrs-kitchen-ticket')].map((tile) =>
      tile.classList.contains('mcrs-kitchen-late')
        ? 'late'
        : tile.classList.contains('mcrs-kitchen-warn')
          ? 'warn'
          : '',
    );

  it('marks a warning from its minute and late from its minute', async () => {
    const { page } = await open(tickets, { lateAfterMinutes: 20, warnAfterMinutes: 10 });

    expect(marks(page)).toEqual(['', 'warn', 'warn', 'late']);
  });

  it('shows no age when the admin does not want it', async () => {
    const { page } = await open(tickets, { showMinutes: false });

    expect(page.querySelector('.mcrs-kitchen-age')).toBeNull();
    expect(marks(page)).toEqual(['', '', 'late', 'late']);
  });

  it('follows a change of the settings at once', async () => {
    const { page, live, http, harness } = await open(tickets);

    live.messages.next('settings.changed');
    await settle();
    http
      .expectOne('/api/kitchen-display/config')
      .flush({ lateAfterMinutes: 5, showMinutes: true, warnAfterMinutes: null });
    await settle();
    harness.detectChanges();

    expect(marks(page)).toEqual(['late', 'late', 'late', 'late']);
  });
});
