import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  LiveService,
  ORDER_DRAFT,
  provideClientModules,
  type DraftItem,
  type OrderDraft,
} from '@mcrs/core-client';
import { Subject, filter, map } from 'rxjs';
import { afterEach, beforeEach } from 'vitest';
import type { CatalogCategory, Orderable } from '@mcrs/shared';
import catalog from './index';

const category = (id: string, name: string, parentId: string | null, active = true) =>
  ({ id, name, parentId, active, sortOrder: 0, rev: 1 }) satisfies CatalogCategory;
const drinks = category('c1', 'Drinks', null);
const food = category('c2', 'Food', null);
const closed = category('c3', 'Bar', null, false);
const soft = category('s1', 'Soft drinks', 'c1');
const beer = category('s2', 'Beer', 'c1', false);

const orderable = (id: string, name: string, priceCents: number, extra: Partial<Orderable> = {}) =>
  ({
    id,
    name,
    priceCents,
    available: true,
    path: ['Drinks', 'Soft drinks'],
    ...extra,
  }) satisfies Orderable;
const water = orderable('i2', 'Water', 200);
const cola = orderable('i1', 'Cola', 350, { available: false, unavailableReason: 'inactive' });
const lemonade = orderable('i3', 'Lemonade', 300, {
  available: false,
  unavailableReason: 'sold-out',
});

/** The server's answers, by method and URL. */
const API: Record<string, unknown> = {
  'GET /api/catalog/categories': { categories: [drinks, food, closed] },
  'GET /api/catalog/categories/c1': { category: drinks },
  'GET /api/catalog/categories/c3': { category: closed },
  'GET /api/catalog/categories/s1': { category: soft },
  'GET /api/catalog/categories?parentId=c1': { categories: [soft, beer] },
  'GET /api/catalog/categories?parentId=c3': { categories: [category('s3', 'Wine', 'c3')] },
  'GET /api/catalog/categories/s1/orderables': { orderables: [water, cola, lemonade] },
};

/** Stands in for the draft of the orders module: counts what was added, per table. */
class FakeDraft implements OrderDraft {
  readonly added: Array<{ tableId: string; item: DraftItem }> = [];
  private readonly counts = signal<Record<string, number>>({});
  add(tableId: string, item: DraftItem) {
    this.added.push({ tableId, item });
    const key = `${tableId}/${item.id}`;
    this.counts.update((c) => ({ ...c, [key]: (c[key] ?? 0) + 1 }));
  }
  quantity(tableId: string, itemId: string) {
    return this.counts()[`${tableId}/${itemId}`] ?? 0;
  }
}

/** Stands in for the live connection: `push(topic)` is a message from the server. */
class FakeLive {
  private readonly messages = new Subject<string>();
  push(topic: string) {
    this.messages.next(topic);
  }
  changes(...topics: string[]) {
    return this.messages.pipe(
      filter((topic) => topic === 'live.reset' || topics.includes(topic)),
      map((topic) => topic),
    );
  }
}

async function start(url: string, failFirst = false, draft: FakeDraft | null = new FakeDraft()) {
  const live = new FakeLive();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([catalog]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideLocationMocks(),
      { provide: LiveService, useValue: live },
      ...(draft === null ? [] : [{ provide: ORDER_DRAFT, useValue: draft }]),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  // As in the app: the router follows the browser's back and forward buttons.
  TestBed.inject(Router).setUpLocationChangeListener();

  /** Answers every pending request from API (or fails them with 500 when `fail` is set). */
  async function respond(fail = false) {
    for (let round = 0; round < 5; round++) {
      await new Promise((resolve) => setTimeout(resolve));
      for (const request of http.match(() => true)) {
        const key = `${request.request.method} ${request.request.urlWithParams}`;
        if (fail) request.flush(null, { status: 500, statusText: 'Error' });
        else if (key in API) request.flush(API[key] as object);
        else throw new Error(`unexpected request ${key}`);
      }
    }
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  async function go(next: string, fail = false) {
    const navigation = harness.navigateByUrl(next);
    await respond(fail);
    await navigation;
    await respond(fail);
  }

  const page = () => harness.routeNativeElement as HTMLElement;
  /** Each tile as "name price note" and whether it can be tapped. */
  const tiles = () =>
    [...page().querySelectorAll<HTMLElement>('.mcrs-catalog-tiles > *')].map((tile) => ({
      text: [...tile.querySelectorAll('span')].map((s) => s.textContent!.trim()).join(' '),
      tappable:
        (tile.tagName === 'A' || tile.tagName === 'BUTTON') &&
        !(tile as HTMLButtonElement).disabled,
    }));
  const tap = async (name: string) => {
    const tile = [...page().querySelectorAll<HTMLElement>('.mcrs-catalog-tiles > *')].find(
      (t) => t.querySelector('.mcrs-catalog-name')!.textContent!.trim() === name,
    )!;
    tile.click();
    await respond();
  };

  await go(url, failFirst);
  return {
    http,
    harness,
    page,
    tiles,
    tap,
    go,
    respond,
    draft: draft!,
    live,
    url: () => TestBed.inject(Router).url,
  };
}

describe('the waiter screens of the catalog', () => {
  it('show the categories of a table in their order; switched-off ones cannot be tapped', async () => {
    const { page, tiles } = await start('/waiter/t/t1');

    expect(page().querySelector('h1')!.textContent).toBe('Menu');
    expect(tiles()).toEqual([
      { text: 'Drinks', tappable: true },
      { text: 'Food', tappable: true },
      { text: 'Bar (No longer available)', tappable: false },
    ]);
    const links = [...page().querySelectorAll('a.mcrs-catalog-tile')].map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toEqual(['/waiter/t/t1/c/c1', '/waiter/t/t1/c/c2']);
  });

  it('show the sub-categories of a category, with the way back', async () => {
    const { page, tiles } = await start('/waiter/t/t1/c/c1');

    expect(page().querySelector('h1')!.textContent).toBe('Drinks');
    expect(tiles()).toEqual([
      { text: 'Soft drinks', tappable: true },
      { text: 'Beer (No longer available)', tappable: false },
    ]);
    expect(page().querySelector('a.mcrs-catalog-tile')!.getAttribute('href')).toBe(
      '/waiter/t/t1/c/c1/s/s1',
    );
    expect(page().querySelector('.mcrs-catalog-path a')!.getAttribute('href')).toBe('/waiter/t/t1');
  });

  it('grey out everything inside a switched-off category (deep link)', async () => {
    const { page, tiles } = await start('/waiter/t/t1/c/c3');

    expect(page().querySelector('.mcrs-catalog-inherited')!.textContent).toContain(
      'Bar is switched off',
    );
    expect(tiles()).toEqual([{ text: 'Wine (No longer available)', tappable: false }]);
  });

  it('show the items in the order of the server; unavailable ones are greyed out and disabled', async () => {
    const { page, tiles } = await start('/waiter/t/t1/c/c1/s/s1');

    expect(page().querySelector('h1')!.textContent).toBe('Soft drinks');
    expect(tiles()).toEqual([
      { text: 'Water 2.00', tappable: true },
      { text: 'Cola 3.50 (No longer available)', tappable: false },
      { text: 'Lemonade 3.00 Sold out', tappable: false },
    ]);
    const path = [...page().querySelectorAll('.mcrs-catalog-path a')].map((a) => [
      a.textContent,
      a.getAttribute('href'),
    ]);
    expect(path).toEqual([
      ['Menu', '/waiter/t/t1'],
      ['Drinks', '/waiter/t/t1/c/c1'],
    ]);
  });

  it('keep the place in the address, so back goes one level up', async () => {
    const { tap, url, harness, respond, page } = await start('/waiter/t/t1');

    await tap('Drinks');
    expect(url()).toBe('/waiter/t/t1/c/c1');
    await tap('Soft drinks');
    expect(url()).toBe('/waiter/t/t1/c/c1/s/s1');

    TestBed.inject(Location).back();
    await respond();
    await harness.fixture.whenStable();
    expect(url()).toBe('/waiter/t/t1/c/c1');
    expect(page().querySelector('h1')!.textContent).toBe('Drinks');

    TestBed.inject(Location).back();
    await respond();
    expect(url()).toBe('/waiter/t/t1');
  });

  it('offer to try again when loading fails', async () => {
    const { page, tiles, respond } = await start('/waiter/t/t1', true);
    expect(page().querySelector('[role="alert"]')!.textContent).toContain('could not be loaded');

    page().querySelector<HTMLButtonElement>('.mcrs-catalog-retry')!.click();
    await respond();

    expect(tiles().map((t) => t.text)).toEqual(['Drinks', 'Food', 'Bar (No longer available)']);
  });

  it('add one piece to the draft per tap, show the count and give quick feedback', async () => {
    const { page, tap, draft } = await start('/waiter/t/t1/c/c1/s/s1');
    const water = () => page().querySelector<HTMLButtonElement>('.mcrs-catalog-item')!;
    expect(water().querySelector('.mcrs-catalog-count')).toBeNull();

    await tap('Water');
    await tap('Water');

    expect(draft.added).toEqual([
      { tableId: 't1', item: { id: 'i2', name: 'Water', priceCents: 200, categoryId: 'c1' } },
      { tableId: 't1', item: { id: 'i2', name: 'Water', priceCents: 200, categoryId: 'c1' } },
    ]);
    expect(water().querySelector('.mcrs-catalog-count')!.textContent!.trim()).toBe('2');
    expect(water().querySelector('.mcrs-catalog-count')!.getAttribute('aria-label')).toBe(
      '2 in the bill',
    );
    expect(water().classList).toContain('mcrs-catalog-bump');
  });

  it('never add unavailable items', async () => {
    const { page, draft } = await start('/waiter/t/t1/c/c1/s/s1');

    for (const button of page().querySelectorAll<HTMLButtonElement>('.mcrs-catalog-item'))
      button.click();

    expect(draft.added.map((a) => a.item.name)).toEqual(['Water']);
  });

  it('list the items without the orders module, but they cannot be tapped', async () => {
    const { tiles } = await start('/waiter/t/t1/c/c1/s/s1', false, null);

    expect(tiles().map((t) => t.tappable)).toEqual([false, false, false]);
  });

  it('load the list again quietly when the server reports a change', async () => {
    const { page, tiles, live, http } = await start('/waiter/t/t1/c/c1/s/s1');
    expect(tiles()[0]).toEqual({ text: 'Water 2.00', tappable: true });
    const before = API['GET /api/catalog/categories/s1/orderables'];
    API['GET /api/catalog/categories/s1/orderables'] = {
      orderables: [{ ...water, available: false, unavailableReason: 'sold-out' }, cola, lemonade],
    };
    try {
      live.push('stock.changed');
      live.push('stock.changed'); // a burst gives one load
      live.push('tables.changed'); // not for this page
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(page().textContent).not.toContain('Loading'); // the old tiles stay meanwhile
      expect(http.match(() => true).length).toBe(3); // category, sub-category, orderables once
    } finally {
      API['GET /api/catalog/categories/s1/orderables'] = before;
    }
  });

  it('show the new availability after a live update', async () => {
    const { tiles, live, respond } = await start('/waiter/t/t1/c/c1/s/s1');
    const before = API['GET /api/catalog/categories/s1/orderables'];
    API['GET /api/catalog/categories/s1/orderables'] = {
      orderables: [{ ...water, available: false, unavailableReason: 'sold-out' }, cola, lemonade],
    };
    try {
      live.push('live.reset');
      await new Promise((resolve) => setTimeout(resolve, 200));
      await respond();

      expect(tiles()[0]).toEqual({ text: 'Water 2.00 Sold out', tappable: false });
    } finally {
      API['GET /api/catalog/categories/s1/orderables'] = before;
    }
  });
});

describe('choosing a choice of an item (#180)', () => {
  const chips = orderable('v1', 'Schnitzel with chips', 1200, { parentId: 'i9' });
  const salad = orderable('v2', 'Schnitzel with salad', 1100, { parentId: 'i9' });
  const schnitzel = orderable('i9', 'Schnitzel', 900, { choices: [chips, salad] });
  const url = '/waiter/t/t1/c/c1/s/s1';
  beforeEach(() => {
    API['GET /api/catalog/categories/s1/orderables'] = { orderables: [schnitzel, water] };
  });
  afterEach(() => {
    API['GET /api/catalog/categories/s1/orderables'] = { orderables: [water, cola, lemonade] };
  });

  it('leads from the item to its choices, with their full names; one of them is added', async () => {
    const app = await start(url);
    expect(app.tiles()[0]).toEqual({ text: 'Schnitzel', tappable: true });

    await app.tap('Schnitzel');

    expect(app.url()).toBe(`${url}/i/i9`);
    expect(app.page().querySelector('h1')!.textContent).toBe('Schnitzel');
    expect(app.tiles()).toEqual([
      { text: 'Schnitzel with chips 12.00', tappable: true },
      { text: 'Schnitzel with salad 11.00', tappable: true },
    ]);
    await app.tap('Schnitzel with chips');
    expect(app.draft.added).toEqual([
      {
        tableId: 't1',
        item: { id: 'v1', name: 'Schnitzel with chips', priceCents: 1200, categoryId: 'c1' },
      },
    ]);
  });

  it('counts the choices of the bill on the item', async () => {
    const draft = new FakeDraft();
    draft.add('t1', chips);
    draft.add('t1', salad);

    const app = await start(url, false, draft);

    expect(app.page().querySelector('.mcrs-catalog-count')!.textContent!.trim()).toBe('2');
  });

  it('cannot be opened when the item is sold out', async () => {
    API['GET /api/catalog/categories/s1/orderables'] = {
      orderables: [{ ...schnitzel, available: false, unavailableReason: 'sold-out' }],
    };

    const app = await start(url);

    expect(app.tiles()).toEqual([{ text: 'Schnitzel Sold out', tappable: false }]);
  });
});
