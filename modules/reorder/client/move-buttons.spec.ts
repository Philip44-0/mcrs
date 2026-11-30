import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import catalog from '@mcrs/modules/catalog';
import { DIALOG_SERVICE, LIST_ROW, provideClientModules, type ListRow } from '@mcrs/core-client';
import type { CatalogCategory } from '@mcrs/shared';
import { CAN_DRAG, DragLists } from './drag-lists';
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

describe('dragging in the catalog (mouse)', () => {
  const category = (id: string, name: string): CatalogCategory => ({
    id,
    name,
    parentId: null,
    active: true,
    sortOrder: 0,
    rev: 1,
  });

  async function open(canDrag: boolean) {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([catalog, reorder]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DIALOG_SERVICE, useValue: {} },
        { provide: CAN_DRAG, useValue: canDrag },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/catalog');
    http.expectOne('/api/catalog/categories').flush({
      categories: [category('c1', 'Drinks'), category('c2', 'Food'), category('c3', 'Wine')],
    });
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    await new Promise((resolve) => setTimeout(resolve)); // afterNextRender
    return { http, harness, page: harness.routeNativeElement as HTMLElement };
  }

  it('gives every tile a grip and connects the tiles to one drop list', async () => {
    const { page } = await open(true);
    const tiles = [...page.querySelectorAll<HTMLElement>('.mcrs-catalog-entry')];
    const lists = TestBed.inject(DragLists);

    expect(page.querySelectorAll('.mcrs-reorder-grip')).toHaveLength(3);
    expect(lists.dropListOf(tiles[0]!.parentElement!)).toBeDefined();
    for (const tile of tiles) expect(lists.dragOf(tile)).toBeDefined();
    // The buttons stay, for the keyboard.
    expect(page.querySelectorAll('.mcrs-reorder-later')).toHaveLength(3);
  });

  it('saves a drop in one request with the whole new order', async () => {
    const { page, http } = await open(true);
    const tiles = [...page.querySelectorAll<HTMLElement>('.mcrs-catalog-entry')];
    const lists = TestBed.inject(DragLists);
    const drop = lists.dropListOf(tiles[0]!.parentElement!)!;

    // What the CDK reports when Wine is dropped at the first place.
    drop.dropped.next({
      item: lists.dragOf(tiles[2]!)!,
      previousIndex: 2,
      currentIndex: 0,
      container: drop,
      previousContainer: drop,
      isPointerOverContainer: true,
      distance: { x: 0, y: 0 },
      dropPoint: { x: 0, y: 0 },
      event: new MouseEvent('mouseup'),
    });
    await new Promise((resolve) => setTimeout(resolve));

    const request = http.expectOne('/api/catalog/reorder');
    expect(request.request.body).toEqual({ parentId: null, orderedIds: ['c3', 'c1', 'c2'] });
    request.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('has no grip on touch screens, only the buttons', async () => {
    const { page } = await open(false);

    expect(page.querySelector('.mcrs-reorder-grip')).toBeNull();
    expect(page.querySelectorAll('.mcrs-reorder-earlier')).toHaveLength(3);
  });

  it('lets go of the list when the page closes', async () => {
    const { page, harness } = await open(true);
    const container = page.querySelector<HTMLElement>('.mcrs-catalog-entry')!.parentElement!;
    const lists = TestBed.inject(DragLists);

    await harness.navigateByUrl('/admin');

    expect(lists.dropListOf(container)).toBeUndefined();
  });
});
