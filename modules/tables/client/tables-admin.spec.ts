import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  DIALOG_SERVICE,
  LIST_ROW,
  provideClientModules,
  type ClientModule,
} from '@mcrs/core-client';
import type { DialogOptions, DialogService, TableInfo } from '@mcrs/shared';
import tables from './index';

const b1: TableInfo = { id: 't1', label: 'B1', active: true, sortOrder: 0, rev: 1 };
const b2: TableInfo = { id: 't2', label: 'B2', active: false, sortOrder: 1, rev: 1 };

class FakeDialogs implements DialogService {
  opened: Array<{ options?: DialogOptions }> = [];
  confirmed: Array<{ title: string }> = [];
  next: unknown;
  confirmAnswer = true;
  open<R>(_component: unknown, options?: DialogOptions) {
    this.opened.push({ options });
    return { closed: Promise.resolve(this.next as R), close() {} };
  }
  confirm(options: { title: string }) {
    this.confirmed.push(options);
    return Promise.resolve(this.confirmAnswer);
  }
  close() {}
}

@Component({
  selector: 'test-down',
  template: `<button type="button" class="down">down</button>`,
  host: { '(click)': 'row.move(row.index + 1)' },
})
class DownButton {
  readonly row = inject(LIST_ROW);
}
const reorder: ClientModule = {
  id: 'reorder',
  slots: [{ slot: 'list.row.controls', component: DownButton }],
};

async function start(list: TableInfo[], extra: ClientModule[] = []) {
  const dialogs = new FakeDialogs();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([tables, ...extra]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: DIALOG_SERVICE, useValue: dialogs },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/admin/tables');
  http.expectOne('/api/tables').flush({ tables: list });
  await harness.fixture.whenStable();
  harness.detectChanges();
  const page = harness.routeNativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  const labels = () =>
    [...page.querySelectorAll('.mcrs-tables-tiles > *')].map((tile) =>
      (tile.querySelector('.mcrs-tables-label') ?? tile).textContent?.replace(/\s+/g, ' ').trim(),
    );
  return { http, page, dialogs, settle, labels };
}

describe('tables admin', () => {
  it('has an entry on the admin home page', async () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([tables])] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin');

    const entry = harness.routeNativeElement?.querySelector<HTMLAnchorElement>(
      'mcrs-slot[name="area.menu.admin"] a',
    );
    expect(entry?.textContent).toContain('Tables');
    expect(entry?.getAttribute('href')).toBe('/admin/tables');
  });

  it('lists the tables in their order, with the + tile last', async () => {
    const { page, labels } = await start([b1, b2]);

    expect(page.querySelector('h1')?.textContent).toContain('Tables');
    expect(labels()).toEqual(['B1', 'B2', '+ New table']);
    const entries = page.querySelectorAll('.mcrs-tables-entry');
    expect(entries[1]!.classList).toContain('mcrs-tables-off');
    expect(entries[1]!.textContent).toContain('(No longer available)');
  });

  it('adds a table through the + tile', async () => {
    const { page, dialogs, http, settle, labels } = await start([b1]);
    dialogs.next = { label: 'B2' };

    page.querySelector<HTMLButtonElement>('.mcrs-tables-add')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const request = http.expectOne('/api/tables');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ label: 'B2' });
    request.flush({ table: { ...b2, active: true } }, { status: 201, statusText: 'Created' });
    await settle();

    expect(dialogs.opened[0]?.options?.title).toBe('New table');
    expect(labels()).toEqual(['B1', 'B2', '+ New table']);
  });

  it('shows a taken label in the dialog flow instead of failing silently', async () => {
    const { page, dialogs, http, settle } = await start([b1]);
    dialogs.next = { label: 'b1' };

    page.querySelector<HTMLButtonElement>('.mcrs-tables-add')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne('/api/tables')
      .flush({ error: { code: 'tables.labelTaken' } }, { status: 409, statusText: 'Conflict' });
    await settle();

    expect(page.querySelector('[role="alert"]')?.textContent).toContain(
      'Another table has this label.',
    );
  });

  it('renames, switches and deletes a table', async () => {
    const { page, dialogs, http, settle, labels } = await start([b1]);

    dialogs.next = { label: 'Bar 1' };
    page.querySelector<HTMLButtonElement>('.mcrs-tables-edit')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const rename = http.expectOne('/api/tables/t1');
    expect(rename.request.body).toEqual({ label: 'Bar 1', ifRev: 1 });
    rename.flush({ table: { ...b1, label: 'Bar 1', rev: 2 } });
    await settle();
    expect(dialogs.opened[0]?.options).toMatchObject({
      title: 'Rename table',
      data: { label: 'B1' },
    });
    expect(labels()).toEqual(['Bar 1', '+ New table']);

    page.querySelector<HTMLButtonElement>('[role="switch"]')!.click();
    const off = http.expectOne('/api/tables/t1');
    expect(off.request.body).toEqual({ active: false, ifRev: 2 });
    off.flush({ table: { ...b1, label: 'Bar 1', active: false, rev: 3 } });
    await settle();
    expect(page.querySelector('.mcrs-tables-entry')!.classList).toContain('mcrs-tables-off');

    page.querySelector<HTMLButtonElement>('.mcrs-tables-delete')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const remove = http.expectOne('/api/tables/t1');
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
    expect(dialogs.confirmed[0]?.title).toBe('Delete table "Bar 1"?');
    expect(labels()).toEqual(['+ New table']);
  });

  it('renders list.row.controls on every row, and saves a move', async () => {
    const { page, http, settle, labels } = await start([b1, b2], [reorder]);
    expect(
      page.querySelectorAll('.mcrs-tables-entry mcrs-slot[name="list.row.controls"]'),
    ).toHaveLength(2);

    page.querySelector<HTMLButtonElement>('.down')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const request = http.expectOne('/api/tables/reorder');
    expect(request.request.body).toEqual({ orderedIds: ['t2', 't1'] });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    expect(labels()).toEqual(['B2', 'B1', '+ New table']);
  });
});
