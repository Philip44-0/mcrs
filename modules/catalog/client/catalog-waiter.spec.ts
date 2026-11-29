import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideClientModules } from '@mcrs/core-client';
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

async function start(url: string, failFirst = false) {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([catalog]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideLocationMocks(),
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
  return { http, harness, page, tiles, tap, go, respond, url: () => TestBed.inject(Router).url };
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
});
