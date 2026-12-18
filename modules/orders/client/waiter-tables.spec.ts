import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  FeatureFlags,
  LiveService,
  provideClientModules,
  type ClientModule,
} from '@mcrs/core-client';
import { Subject } from 'rxjs';
import type { WaiterTable } from '@mcrs/shared';
import { DraftService } from './draft.service';
import orders from './index';

const b1: WaiterTable = { id: 't1', label: 'B1', openBillId: null };
const b2: WaiterTable = { id: 't2', label: 'B2', openBillId: 'bill-1' };

/** Stands in for the category list of the catalog module (M06, #44). */
@Component({ template: `<p class="categories">categories</p>` })
class Categories {}
const catalog: ClientModule = {
  id: 'catalog',
  routes: [
    { area: 'waiter', path: 't/:tableId', loadComponent: () => Promise.resolve(Categories) },
  ],
};

async function start() {
  const live = new Subject<string>();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders, catalog]),
      { provide: LiveService, useValue: { changes: () => live } },
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/waiter/tables');
  const page = harness.routeNativeElement as HTMLElement;
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  };
  const tiles = () =>
    [...page.querySelectorAll<HTMLAnchorElement>('.mcrs-orders-table')].map((a) =>
      [...a.querySelectorAll('span')].map((span) => span.textContent!.trim()).join(' '),
    );
  return { http, harness, page, settle, tiles, live };
}

// The drafts of this browser are kept in local storage (`DraftService`), so another spec that left
// some behind would show "Not sent" on the tiles of these tests (#223).
beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('the waiter table selection', () => {
  it('lists the tables in the order of the server and highlights open bills', async () => {
    const { http, page, settle, tiles } = await start();
    expect(page.textContent).toContain('Loading…');

    http.expectOne('/api/orders/tables').flush({ tables: [b1, b2] });
    await settle();

    expect(tiles()).toEqual(['B1', 'B2 Open bill']);
    const links = page.querySelectorAll('.mcrs-orders-table');
    expect(links[0].classList).not.toContain('mcrs-orders-busy');
    expect(links[1].classList).toContain('mcrs-orders-busy');
  });

  it('opens the category list of a tapped table', async () => {
    const { http, harness, page, settle } = await start();
    http.expectOne('/api/orders/tables').flush({ tables: [b1, b2] });
    await settle();

    page.querySelectorAll<HTMLAnchorElement>('.mcrs-orders-table')[1].click();
    await harness.fixture.whenStable();

    expect(TestBed.inject(Router).url).toBe('/waiter/t/t2');
    expect((harness.routeNativeElement as HTMLElement).textContent).toContain('categories');
  });

  it('says so when there are no tables', async () => {
    const { http, page, settle } = await start();
    http.expectOne('/api/orders/tables').flush({ tables: [] });
    await settle();

    expect(page.textContent).toContain('There are no tables yet.');
  });

  it('offers to try again when loading fails', async () => {
    const { http, page, settle, tiles } = await start();
    http.expectOne('/api/orders/tables').flush(null, { status: 500, statusText: 'Error' });
    await settle();
    expect(page.querySelector('[role="alert"]')!.textContent).toContain('could not be loaded');

    page.querySelector<HTMLButtonElement>('.mcrs-orders-retry')!.click();
    http.expectOne('/api/orders/tables').flush({ tables: [b1] });
    await settle();

    expect(tiles()).toEqual(['B1']);
  });

  it('follows changes of the tables quietly', async () => {
    const { http, page, settle, tiles, live } = await start();
    http.expectOne('/api/orders/tables').flush({ tables: [b1, b2] });
    await settle();

    live.next('tables.changed');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(page.textContent).not.toContain('Loading');
    http.expectOne('/api/orders/tables').flush({ tables: [b2] });
    await settle();

    expect(tiles()).toEqual(['B2 Open bill']);
  });
});

describe('tables with unsent items (#223)', () => {
  const cola = { id: 'i1', name: 'Cola', priceCents: 350 };

  it('marks a table whose draft has items, with or without an open bill, and nothing else', async () => {
    const { http, settle, tiles } = await start();
    const draft = TestBed.inject(DraftService);
    draft.add('t1', cola);
    draft.add('t2', cola);

    http
      .expectOne('/api/orders/tables')
      .flush({ tables: [b1, b2, { id: 't3', label: 'B3', openBillId: null }] });
    await settle();

    expect(tiles()).toEqual(['B1 Not sent', 'B2 Open bill Not sent', 'B3']);
  });

  it('shows no number, and the marker goes away when the draft is cleared', async () => {
    const { http, settle, tiles } = await start();
    const draft = TestBed.inject(DraftService);
    draft.add('t1', cola);
    draft.add('t1', cola);
    http.expectOne('/api/orders/tables').flush({ tables: [b1] });
    await settle();
    expect(tiles()).toEqual(['B1 Not sent']);

    draft.clear('t1');
    await settle();

    expect(tiles()).toEqual(['B1']);
  });

  it('shows no marker when the phone switched orders.unsentMarker off (#233)', async () => {
    const { http, settle, tiles } = await start();
    TestBed.inject(DraftService).add('t1', cola);
    TestBed.inject(FeatureFlags).setChoice('orders.unsentMarker', false);

    http.expectOne('/api/orders/tables').flush({ tables: [b1] });
    await settle();

    expect(tiles()).toEqual(['B1']);
  });
});
