import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  DIALOG_SERVICE,
  FeatureFlags,
  LIST_ROW,
  provideClientModules,
  type ClientModule,
} from '@mcrs/core-client';
import type { CatalogCategory, CatalogItem, DialogOptions, DialogService } from '@mcrs/shared';
import catalog from './index';

const drinks: CatalogCategory = {
  id: 'c1',
  name: 'Drinks',
  parentId: null,
  active: true,
  sortOrder: 0,
  rev: 1,
};
const food: CatalogCategory = {
  id: 'c2',
  name: 'Food',
  parentId: null,
  active: true,
  sortOrder: 1,
  rev: 1,
};
const soft: CatalogCategory = {
  id: 's1',
  name: 'Soft drinks',
  parentId: 'c1',
  active: true,
  sortOrder: 0,
  rev: 1,
};
const cola: CatalogItem = {
  id: 'i1',
  categoryId: 's1',
  name: 'Cola',
  priceCents: 350,
  active: true,
  sortOrder: 0,
  rev: 1,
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
  confirmed: Array<{ title: string; message?: string; danger?: boolean }> = [];
  confirmAnswer = true;
  confirm(options: { title: string; message?: string; danger?: boolean }) {
    this.confirmed.push(options);
    return Promise.resolve(this.confirmAnswer);
  }
  close() {}
}

/** What the reorder module (M08) will contribute, simplified: a "down" button on every row. */
@Component({
  selector: 'test-down',
  template: `<button type="button" class="down">{{ row.index + 1 }}/{{ row.count }}</button>`,
  host: { '(click)': 'row.move(row.index + 1)' },
})
class DownButton {
  readonly row = inject(LIST_ROW);
}
const reorder: ClientModule = {
  id: 'reorder',
  slots: [{ slot: 'list.row.controls', component: DownButton }],
};

async function start(extra: ClientModule[] = []) {
  const dialogs = new FakeDialogs();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([catalog, ...extra]),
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

  /** The text of each tile: name and price of an entry, or the text of the + tile. */
  const tiles = (page: HTMLElement) =>
    [...page.querySelectorAll<HTMLElement>('.mcrs-catalog-tiles > *')].map((tile) => {
      const name = tile.querySelector('.mcrs-catalog-name')?.textContent?.trim();
      if (name === undefined) return tile.textContent?.replace(/\s+/g, ' ').trim();
      const price = tile.querySelector('.mcrs-catalog-price')?.textContent?.trim();
      return price === undefined ? name : `${name} ${price}`;
    });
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

  it('has an Available switch on every entry, and greys out what is switched off', async () => {
    const app = await start();
    const inactive = { ...food, active: false };
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks, inactive] },
    });

    const switches = [...page.querySelectorAll<HTMLElement>('.mcrs-catalog-entry [role="switch"]')];
    expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    const entries = [...page.querySelectorAll<HTMLElement>('.mcrs-catalog-entry')];
    expect(entries[0]!.classList).not.toContain('mcrs-catalog-unavailable');
    expect(entries[1]!.classList).toContain('mcrs-catalog-unavailable');
    expect(entries[1]!.textContent).toContain('(No longer available)');
    expect(entries[0]!.textContent).not.toContain('(No longer available)');
  });

  it('switches an entry off and on with PATCH active', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1', {
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories/s1': { category: soft },
      'GET /api/catalog/categories/s1/items': { items: [cola] },
    });
    const toggle = () =>
      page.querySelector<HTMLButtonElement>('.mcrs-catalog-entry [role="switch"]')!;

    toggle().click();
    const off = app.http.expectOne('/api/catalog/items/i1');
    expect(off.request.method).toBe('PATCH');
    expect(off.request.body).toEqual({ active: false, ifRev: 1 });
    off.flush({ item: { ...cola, active: false } });
    await app.respond({});
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(page.querySelector('.mcrs-catalog-entry')!.classList).toContain(
      'mcrs-catalog-unavailable',
    );

    toggle().click();
    const on = app.http.expectOne('/api/catalog/items/i1');
    expect(on.request.body).toEqual({ active: true, ifRev: 1 });
    on.flush({ item: cola });
    await app.respond({});
    expect(page.querySelector('.mcrs-catalog-entry')!.classList).not.toContain(
      'mcrs-catalog-unavailable',
    );
  });

  it('switches categories with PATCH on the category', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks] },
    });

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-entry [role="switch"]')!.click();
    const request = app.http.expectOne('/api/catalog/categories/c1');
    expect(request.request.body).toEqual({ active: false, ifRev: 1 });
    request.flush({ category: { ...drinks, active: false } });
    await app.respond({});

    expect(page.querySelector('.mcrs-catalog-entry')!.textContent).toContain(
      '(No longer available)',
    );
  });

  it('shows entries inside a switched-off category as unavailable too, with their own switch on', async () => {
    const app = await start();

    const page = await app.open('/admin/catalog/c1/s1', {
      'GET /api/catalog/categories/c1': { category: { ...drinks, active: false } },
      'GET /api/catalog/categories/s1': { category: soft },
      'GET /api/catalog/categories/s1/items': { items: [cola] },
    });

    const entry = page.querySelector<HTMLElement>('.mcrs-catalog-entry')!;
    expect(entry.classList).toContain('mcrs-catalog-unavailable');
    expect(entry.textContent).toContain('(No longer available)');
    expect(entry.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true');
    expect(page.querySelector('.mcrs-catalog-inherited')?.textContent).toContain(
      'Drinks is switched off',
    );
  });

  it('has Edit and Delete on every entry', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks, food] },
    });

    for (const entry of page.querySelectorAll('.mcrs-catalog-entry')) {
      const labels = [...entry.querySelectorAll('.mcrs-catalog-actions button')].map((b) =>
        b.getAttribute('aria-label'),
      );
      expect(labels).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^Edit: /),
          expect.stringMatching(/^Delete: /),
        ]),
      );
    }
  });

  it('Edit on a category opens the name dialog, filled in, and saves with ifRev', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks] },
    });
    app.dialogs.next = { name: 'Beverages' };

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-edit')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const request = app.http.expectOne('/api/catalog/categories/c1');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ name: 'Beverages', ifRev: 1 });
    request.flush({ category: { ...drinks, name: 'Beverages', rev: 2 } });
    await app.respond({});

    expect(app.dialogs.opened[0]?.options).toMatchObject({
      title: 'Rename',
      data: { name: 'Drinks' },
    });
    expect(app.tiles(page)).toEqual(['Beverages', '+ New category']);
  });

  it('Edit on an item opens the item form', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1', {
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories/s1': { category: soft },
      'GET /api/catalog/categories/s1/items': { items: [cola] },
    });
    app.dialogs.next = undefined;

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-edit')!.click();
    await app.respond({});

    expect(app.dialogs.opened[0]?.options).toMatchObject({
      title: 'Edit item',
      data: { item: cola },
    });
  });

  it('Delete asks first, and removes the item only after a yes', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1', {
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories/s1': { category: soft },
      'GET /api/catalog/categories/s1/items': { items: [cola] },
    });

    app.dialogs.confirmAnswer = false;
    page.querySelector<HTMLButtonElement>('.mcrs-catalog-delete')!.click();
    await app.respond({});
    expect(app.dialogs.confirmed[0]).toMatchObject({ title: 'Delete "Cola"?', danger: true });
    app.http.expectNone('/api/catalog/items/i1');

    app.dialogs.confirmAnswer = true;
    page.querySelector<HTMLButtonElement>('.mcrs-catalog-delete')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const request = app.http.expectOne('/api/catalog/items/i1');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await app.respond({});

    expect(app.tiles(page)).toEqual(['+ New item']);
  });

  it('Delete on a category warns about its contents and deletes them with it', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks, food] },
    });

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-delete')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    app.http.expectOne('/api/catalog/categories/c1/contents').flush({ subCategories: 2, items: 7 });
    await new Promise((resolve) => setTimeout(resolve));
    const request = app.http.expectOne('/api/catalog/categories/c1?withContents=true');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await app.respond({});

    expect(app.dialogs.confirmed[0]).toMatchObject({
      title: 'Delete "Drinks"?',
      message: 'It contains 2 sub-categories and 7 items. They are deleted with it.',
      danger: true,
    });
    expect(app.tiles(page)).toEqual(['Food', '+ New category']);
  });

  it('says when somebody else changed an entry meanwhile, and reloads the list', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks] },
    });
    app.dialogs.next = { name: 'Beverages' };

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-edit')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    app.http
      .expectOne('/api/catalog/categories/c1')
      .flush(
        { error: { code: 'catalog.conflict', message: 'x' } },
        { status: 409, statusText: 'Conflict' },
      );
    await app.respond({
      'GET /api/catalog/categories': { categories: [{ ...drinks, name: 'Drinks & more', rev: 2 }] },
    });

    expect(page.querySelector('[role="alert"]')?.textContent).toContain(
      'Somebody else changed this meanwhile. The list was reloaded.',
    );
    expect(app.tiles(page)).toEqual(['Drinks & more', '+ New category']);
  });

  it('renders the slot list.row.controls on every row, empty without a contributing module', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks, food] },
    });

    const slots = page.querySelectorAll('.mcrs-catalog-entry mcrs-slot[name="list.row.controls"]');
    expect(slots).toHaveLength(2);
    for (const slot of slots) expect(slot.children).toHaveLength(0);
  });

  it('gives each row its position and a move() that saves the order of the list', async () => {
    const app = await start([reorder]);
    const page = await app.open('/admin/catalog/c1/s1', {
      'GET /api/catalog/categories/c1': { category: drinks },
      'GET /api/catalog/categories/s1': { category: soft },
      'GET /api/catalog/categories/s1/items': {
        items: [cola, { ...cola, id: 'i2', name: 'Water', priceCents: 200, sortOrder: 1 }],
      },
    });
    expect([...page.querySelectorAll('.down')].map((b) => b.textContent)).toEqual(['1/2', '2/2']);

    page.querySelector<HTMLButtonElement>('.down')!.click(); // Cola one down
    await new Promise((resolve) => setTimeout(resolve));
    const request = app.http.expectOne('/api/catalog/reorder');
    expect(request.request.body).toEqual({ parentId: 's1', orderedIds: ['i2', 'i1'] });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await app.respond({});

    expect(app.tiles(page)).toEqual(['Water 2.00', 'Cola 3.50', '+ New item']);
  });

  it('moves categories at the top level with parentId null', async () => {
    const app = await start([reorder]);
    const page = await app.open('/admin/catalog', {
      'GET /api/catalog/categories': { categories: [drinks, food] },
    });

    page.querySelector<HTMLButtonElement>('.down')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const request = app.http.expectOne('/api/catalog/reorder');
    expect(request.request.body).toEqual({ parentId: null, orderedIds: ['c2', 'c1'] });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await app.respond({});

    expect(app.tiles(page)).toEqual(['Food', 'Drinks', '+ New category']);
  });
});

describe('catalog admin: choices of an item (#180)', () => {
  const chips: CatalogItem = { ...cola, id: 'v1', parentId: 'i1', name: 'Cola with ice' };
  const answers = {
    'GET /api/catalog/categories/c1': { category: drinks },
    'GET /api/catalog/categories/s1': { category: soft },
    'GET /api/catalog/categories/s1/items': { items: [cola, chips] },
  };
  const link = (page: HTMLElement) =>
    page.querySelector<HTMLAnchorElement>('a.mcrs-catalog-choices')!;

  it('lists them below their item, not next to it', async () => {
    const app = await start();

    const page = await app.open('/admin/catalog/c1/s1', answers);

    expect(app.tiles(page)).toEqual(['Cola', '+ New item']);
    expect(link(page).textContent!.trim()).toBe('Choices (1)');
    expect(link(page).getAttribute('href')).toBe('/admin/catalog/c1/s1/i1');
  });

  it('has a page of its own for them, whose form starts with the name of the item', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1/i1', answers);
    expect(page.querySelector('h1')?.textContent).toContain('Cola');
    expect(app.tiles(page)).toEqual(['Cola with ice 3.50', '+ New choice']);
    expect(link(page)).toBeNull(); // a choice has no choices
    app.dialogs.next = { ...chips, id: 'v2', name: 'Cola with lemon' };

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-add')!.click();
    await app.respond({});

    expect(app.dialogs.opened[0]?.options).toMatchObject({
      title: 'New choice',
      data: { categoryId: 's1', parentId: 'i1', name: 'Cola ' },
    });
    expect(app.tiles(page)).toEqual(['Cola with ice 3.50', 'Cola with lemon 3.50', '+ New choice']);
  });

  it('has no link to choices when catalog.choices is off (#242)', async () => {
    localStorage.clear();
    const app = await start();
    TestBed.inject(FeatureFlags).setChoice('catalog.choices', false);

    const page = await app.open('/admin/catalog/c1/s1', answers);

    expect(app.tiles(page)).toEqual(['Cola', '+ New item']);
    expect(link(page)).toBeNull();
    localStorage.clear();
  });

  it('does not show the choices screen when catalog.choices is off (#242)', async () => {
    localStorage.clear();
    const app = await start();
    TestBed.inject(FeatureFlags).setChoice('catalog.choices', false);

    const page = await app.open('/admin/catalog/c1/s1/i1', answers);

    expect(page.querySelector('.mcrs-catalog-tiles')).toBeNull();
    expect(page.querySelector('.mcrs-catalog-off')!.textContent).toContain('switched off');
    localStorage.clear();
  });

  it('warns that deleting the item deletes its choices', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1', answers);
    app.dialogs.confirmAnswer = false;

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-delete')!.click();
    await app.respond({});

    expect(app.dialogs.confirmed[0]?.message).toBe('Its 1 choices are deleted with it.');
  });
});

describe('catalog admin: optional prices (#219)', () => {
  const schnitzel: CatalogItem = { ...cola, id: 'i2', name: 'Schnitzel', priceCents: 900 };
  const salad: CatalogItem = {
    ...cola,
    id: 'v2',
    parentId: 'i2',
    name: 'Schnitzel with salad',
    priceCents: null,
  };
  const base = {
    'GET /api/catalog/categories/c1': { category: drinks },
    'GET /api/catalog/categories/s1': { category: soft },
  };
  const notes = (page: HTMLElement) =>
    [...page.querySelectorAll('.mcrs-catalog-note')].map((note) => note.textContent?.trim());

  it('warns on an item without a price and without choices', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1', {
      ...base,
      'GET /api/catalog/categories/s1/items': { items: [{ ...cola, priceCents: null }] },
    });

    expect(notes(page)).toEqual(['No price: waiters cannot order this']);
    expect(app.tiles(page)).toEqual(['Cola', '+ New item']);
  });

  it('shows the price of the item on a choice without a price, and no warning', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1/i2', {
      ...base,
      'GET /api/catalog/categories/s1/items': { items: [schnitzel, salad] },
    });

    expect(app.tiles(page)).toEqual(['Schnitzel with salad 9.00', '+ New choice']);
    expect(notes(page)).toEqual([]);
  });

  it('warns on a choice when its item has no price either', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1/i2', {
      ...base,
      'GET /api/catalog/categories/s1/items': {
        items: [{ ...schnitzel, priceCents: null }, salad],
      },
    });

    expect(notes(page)).toEqual(['No price: waiters cannot order this']);
  });

  it('gives the form of a new choice the price of its item', async () => {
    const app = await start();
    const page = await app.open('/admin/catalog/c1/s1/i2', {
      ...base,
      'GET /api/catalog/categories/s1/items': { items: [schnitzel] },
    });
    app.dialogs.next = undefined;

    page.querySelector<HTMLButtonElement>('.mcrs-catalog-add')!.click();
    await app.respond({});

    expect(app.dialogs.opened[0]?.options).toMatchObject({
      data: { parentId: 'i2', parentPriceCents: 900 },
    });
  });
});
