import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import catalog from '@mcrs/modules/catalog';
import { DIALOG_SERVICE, LIST_ROW, provideClientModules, type ListRow } from '@mcrs/core-client';
import type { CatalogCategory } from '@mcrs/shared';
import reorder from './index';
import { MoveButtons } from './move-buttons';

function render(row: Partial<ListRow>) {
  const moves: number[] = [];
  let finish: () => void = () => {};
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([reorder]),
      {
        provide: LIST_ROW,
        useValue: {
          id: 'a',
          index: 0,
          count: 3,
          move: (to: number) => {
            moves.push(to);
            return new Promise<void>((resolve) => (finish = resolve));
          },
          ...row,
        } satisfies ListRow,
      },
    ],
  });
  const fixture = TestBed.createComponent(MoveButtons);
  fixture.detectChanges();
  const button = (which: 'earlier' | 'later') =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      `.mcrs-reorder-${which}`,
    )!;
  return { fixture, button, moves, finish: () => finish() };
}

describe('the reorder buttons', () => {
  it('move a row one place earlier or later, and say where it is', () => {
    const { button, moves } = render({ index: 1 });

    expect(button('earlier').getAttribute('aria-label')).toBe(
      'Move one place earlier (now 2 of 3)',
    );
    button('later').click();
    expect(moves).toEqual([2]);
  });

  it('cannot move the first row earlier or the last one later', () => {
    expect(render({ index: 0 }).button('earlier').disabled).toBe(true);
    TestBed.resetTestingModule();
    const last = render({ index: 2 });
    expect(last.button('later').disabled).toBe(true);
    expect(last.button('earlier').disabled).toBe(false);
  });

  it('wait for one move to be saved before the next one', async () => {
    const { button, moves, fixture, finish } = render({ index: 1 });

    button('earlier').click();
    fixture.detectChanges();
    expect(button('later').disabled).toBe(true);
    button('later').click();
    expect(moves).toEqual([0]);

    finish();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(button('later').disabled).toBe(false);
  });
});

describe('the reorder buttons in the catalog', () => {
  const category = (id: string, name: string): CatalogCategory => ({
    id,
    name,
    parentId: null,
    active: true,
    sortOrder: 0,
    rev: 1,
  });

  it('save the new order through the catalog and show it', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([catalog, reorder]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DIALOG_SERVICE, useValue: {} },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/catalog');
    http
      .expectOne('/api/catalog/categories')
      .flush({ categories: [category('c1', 'Drinks'), category('c2', 'Food')] });
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    const page = harness.routeNativeElement as HTMLElement;
    const names = () =>
      [...page.querySelectorAll('.mcrs-catalog-entry .mcrs-catalog-name')].map((e) =>
        e.textContent!.trim(),
      );
    expect(page.querySelectorAll('.mcrs-catalog-row-controls .mcrs-reorder-later')).toHaveLength(2);

    page.querySelector<HTMLButtonElement>('.mcrs-reorder-later')!.click(); // Drinks one later
    await new Promise((resolve) => setTimeout(resolve));
    const request = http.expectOne('/api/catalog/reorder');
    expect(request.request.body).toEqual({ parentId: null, orderedIds: ['c2', 'c1'] });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();

    expect(names()).toEqual(['Food', 'Drinks']);
  });
});
