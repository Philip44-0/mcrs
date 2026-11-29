import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { DIALOG_SERVICE, provideClientModules } from '@mcrs/core-client';
import type { CatalogCategory, CatalogItem, DialogOptions, DialogService } from '@mcrs/shared';
import catalog from './index';

const drinks: CatalogCategory = {
  id: 'c1',
  name: 'Drinks',
  parentId: null,
  active: true,
  sortOrder: 0,
};
const food: CatalogCategory = {
  id: 'c2',
  name: 'Food',
  parentId: null,
  active: true,
  sortOrder: 1,
};
const soft: CatalogCategory = {
  id: 's1',
  name: 'Soft drinks',
  parentId: 'c1',
  active: true,
  sortOrder: 0,
};
const cola: CatalogItem = {
  id: 'i1',
  categoryId: 's1',
  name: 'Cola',
  priceCents: 350,
  active: true,
  sortOrder: 0,
};

/** A dialog service that records what is opened and answers with `next`. */
class FakeDialogs implements DialogService {
  opened: Array<{ component: unknown; options?: DialogOptions }> = [];
  next: unknown;
  open<R>(component: unknown, options?: DialogOptions) {
    this.opened.push({ component, options });
    const result = this.next as R;
    return { closed: Promise.resolve(result), close() {} };
  }
  confirm() {
    return Promise.resolve(true);
  }
  close() {}
}

async function start() {
  const dialogs = new FakeDialogs();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([catalog]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: DIALOG_SERVICE, useValue: dialogs },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();

  /** Navigates, answers the catalog requests the page makes, and returns the page. */
  async function open(url: string, answers: Record<string, unknown>) {
    const navigation = harness.navigateByUrl(url);
    await respond(answers);
    await navigation;
    await respond(answers);
    harness.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  }

  async function respond(answers: Record<string, unknown>) {
    for (let round = 0; round < 5; round++) {
      await new Promise((resolve) => setTimeout(resolve));
      for (const request of http.match(() => true)) {
        const key = `${request.request.method} ${request.request.urlWithParams}`;
        if (!(key in answers)) throw new Error(`unexpected request ${key}`);
        request.flush(answers[key] as object);
      }
    }
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  const tiles = (page: HTMLElement) =>
    [...page.querySelectorAll<HTMLElement>('.mcrs-catalog-tiles > *')].map((tile) =>
      [...tile.childNodes]
        .map((node) => node.textContent?.trim())
        .filter(Boolean)
        .join(' '),
    );
  return { http, harness, dialogs, open, respond, tiles, router: TestBed.inject(Router) };
}

describe('catalog admin: the tree of choices', () => {
  it('has an entry on the admin home page', async () => {
    const app = await start();

    const page = await app.open('/admin', {});

    const entry = page.querySelector<HTMLAnchorElement>('mcrs-slot[name="area.menu.admin"] a');
    expect(entry?.textContent).toContain('Catalog');
    expect(entry?.getAttribute('href')).toBe('/admin/catalog');
  });

  it('level 1 lists the categories, with the + tile last', async () => {
    const app = await start();

    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks, food] },
    });

    expect(page.querySelector('h1')?.textContent).toContain('Catalog');
    expect(app.tiles(page)).toEqual(['Drinks', 'Food', '+ New category']);
    const last = page.querySelector('.mcrs-catalog-tiles > :last-child');
    expect(last?.classList).toContain('mcrs-catalog-add');
  });

  it('tapping a category opens level 2 at /admin/catalog/:categoryId', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks, food] },
    });

    page.querySelector<HTMLAnchorElement>('.mcrs-catalog-tiles a')!.click();
    await app.respond({
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories?parentId=c1': { categories: [soft] },
    });

    expect(app.router.url).toBe('/admin/catalog/c1');
    const level2 = app.harness.routeNativeElement as HTMLElement;
    expect(level2.querySelector('h1')?.textContent).toContain('Drinks');
    expect(app.tiles(level2)).toEqual(['Soft drinks', '+ New sub-category']);
  });

  it('level 3 lists the items of a sub-category with their prices', async () => {
    const app = await start();

    const page = await app.open('/admin/catalog/c1/s1', {
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories/s1': { category: soft },
      'GET /api/catalog/categories/s1/items': { items: [cola] },
    });

    expect(page.querySelector('h1')?.textContent).toContain('Soft drinks');
    expect(app.tiles(page)).toEqual(['Cola 3.50', '+ New item']);
    // The way back up: links to the catalog and to the category.
    const crumbs = [...page.querySelectorAll<HTMLAnchorElement>('nav.mcrs-catalog-path a')];
    expect(crumbs.map((a) => [a.textContent?.trim(), a.getAttribute('href')])).toEqual([
      ['Catalog', '/admin/catalog'],
      ['Drinks', '/admin/catalog/c1'],
    ]);
  });

  it('the + tile opens a dialog and adds the new entry to the list', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1', {
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories?parentId=c1': { categories: [soft] },
    });
    app.dialogs.next = { name: 'Beer' };

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-add')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const create = app.http.expectOne('/api/catalog/categories');
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual({ name: 'Beer', parentId: 'c1' });
    create.flush(
      { category: { id: 's2', name: 'Beer', parentId: 'c1', active: true, sortOrder: 1 } },
      { status: 201, statusText: 'Created' },
    );
    await app.respond({});

    expect(app.dialogs.opened[0]?.options?.title).toBe('New sub-category');
    expect(app.tiles(page)).toEqual(['Soft drinks', 'Beer', '+ New sub-category']);
  });

  it('the + tile opens the item form for the sub-category and adds what it saved', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1', {
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories/s1': { category: soft },
      'GET /api/catalog/categories/s1/items': { items: [cola] },
    });
    const water = { ...cola, id: 'i2', name: 'Water', priceCents: 200, sortOrder: 1 };
    app.dialogs.next = water; // the form saves the item itself and closes with it

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-add')!.click();
    await app.respond({});

    expect(app.dialogs.opened[0]?.options).toMatchObject({
      title: 'New item',
      data: { categoryId: 's1' },
    });
    expect(app.tiles(page)).toEqual(['Cola 3.50', 'Water 2.00', '+ New item']);
  });

  it('tapping an item opens the same form, filled in, and shows the change', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1', {
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories/s1': { category: soft },
      'GET /api/catalog/categories/s1/items': { items: [cola] },
    });
    app.dialogs.next = { ...cola, priceCents: 380 };

    page
      .querySelector<HTMLButtonElement>('.mcrs-catalog-tiles button:not(.mcrs-catalog-add)')!
      .click();
    await app.respond({});

    expect(app.dialogs.opened[0]?.options).toMatchObject({
      title: 'Edit item',
      data: { categoryId: 's1', item: cola },
    });
    expect(app.tiles(page)).toEqual(['Cola 3.80', '+ New item']);
  });

  it('does nothing when the dialog is closed without an answer', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks] },
    });
    app.dialogs.next = undefined;

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-add')!.click();
    await app.respond({});

    app.http.verify();
    expect(app.tiles(page)).toEqual(['Drinks', '+ New category']);
  });
});
