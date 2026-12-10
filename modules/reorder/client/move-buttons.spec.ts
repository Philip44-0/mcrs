import { Component, Injector, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  LIST_ROW,
  SlotOutlet,
  listRowInjector,
  moved,
  provideClientModules,
  type ClientModule,
  type ListRow,
} from '@mcrs/core-client';
import { DragLists } from './drag-lists';
import reorder from './index';
import { MoveButtons } from './move-buttons';

/** The whole new order of every move the stand-in list saved. */
let saved: string[][] = [];

/**
 * A stand-in for an admin list of another module (catalog, tables), which this module never
 * imports: tiles in a grid, each with the slot `list.row.controls` and its own `LIST_ROW` (spec
 * 11.2). `move()` saves the whole new order, as the list's own module does, and shows it.
 */
@Component({
  selector: 'mcrs-test-things',
  imports: [SlotOutlet],
  template: `
    <div class="things">
      @for (thing of things(); track thing; let index = $index) {
        <div class="thing">
          <span class="name">{{ thing }}</span>
          <mcrs-slot
            name="list.row.controls"
            [injector]="rowInjector(thing, index, things().length)"
          />
        </div>
      }
    </div>
  `,
})
class ThingsPage {
  protected readonly things = signal(['Drinks', 'Food', 'Wine']);
  private readonly parent = inject(Injector);
  private readonly injectors = new Map<string, Injector>();

  /** One injector per row and place, so the contributed components are made once. */
  protected rowInjector(id: string, index: number, count: number): Injector {
    const key = `${id}:${index}:${count}`;
    let injector = this.injectors.get(key);
    if (injector === undefined) {
      const move = async (to: number) => {
        const next = moved(this.things(), index, to);
        saved.push(next);
        this.things.set(next);
      };
      injector = listRowInjector({ id, index, count, move }, this.parent);
      this.injectors.set(key, injector);
    }
    return injector;
  }
}

/** The module of the stand-in list: its page at /admin/things. */
const things: ClientModule = {
  id: 'things',
  routes: [{ area: 'admin', path: 'things', loadComponent: () => Promise.resolve(ThingsPage) }],
};

async function openList() {
  saved = [];
  TestBed.configureTestingModule({
    providers: [provideClientModules([things, reorder])],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/admin/things');
  harness.detectChanges();
  await new Promise((resolve) => setTimeout(resolve)); // afterNextRender
  const page = harness.routeNativeElement as HTMLElement;
  const names = () => [...page.querySelectorAll('.thing .name')].map((e) => e.textContent!.trim());
  return { harness, page, names };
}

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

describe('the reorder buttons in a list', () => {
  it('save the new order through the list and show it', async () => {
    const { page, harness, names } = await openList();

    expect(page.querySelectorAll('.thing mcrs-slot .mcrs-reorder-later')).toHaveLength(3);
    page.querySelector<HTMLButtonElement>('.mcrs-reorder-later')!.click(); // Drinks one later
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();

    expect(saved).toEqual([['Food', 'Drinks', 'Wine']]);
    expect(names()).toEqual(['Food', 'Drinks', 'Wine']);
  });
});

describe('a list in one column', () => {
  it('keeps the left and right arrows for tiles in a grid', async () => {
    const { fixture } = render({});

    expect(fixture.nativeElement.querySelector('.mcrs-reorder-earlier')?.textContent).toContain(
      '◀',
    );
    expect(fixture.nativeElement.querySelector('.mcrs-reorder-later')?.textContent).toContain('▶');
  });

  it('has arrows that point up and down', async () => {
    const { fixture } = render({ vertical: true });

    expect(fixture.nativeElement.querySelector('.mcrs-reorder-earlier')?.textContent).toContain(
      '▲',
    );
    expect(fixture.nativeElement.querySelector('.mcrs-reorder-later')?.textContent).toContain('▼');
  });
});

describe('dragging in a list', () => {
  it('gives every tile a grip and connects the tiles to one drop list', async () => {
    const { page } = await openList();
    const tiles = [...page.querySelectorAll<HTMLElement>('.thing')];
    const lists = TestBed.inject(DragLists);

    expect(page.querySelectorAll('.mcrs-reorder-grip')).toHaveLength(3);
    expect(lists.dropListOf(tiles[0]!.parentElement!)).toBeDefined();
    for (const tile of tiles) expect(lists.dragOf(tile)).toBeDefined();
    // The buttons stay, for the keyboard.
    expect(page.querySelectorAll('.mcrs-reorder-later')).toHaveLength(3);
  });

  it('saves a drop at once with the whole new order', async () => {
    const { page } = await openList();
    const tiles = [...page.querySelectorAll<HTMLElement>('.thing')];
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

    expect(saved).toEqual([['Wine', 'Drinks', 'Food']]);
  });

  it('has the grip on touch screens too, which must not scroll the page while it is dragged', async () => {
    const { page } = await openList();
    const grip = page.querySelector<HTMLElement>('.mcrs-reorder-grip')!;

    expect(grip).not.toBeNull();
    expect(grip.style.touchAction).toBe('none');
    expect(page.querySelectorAll('.mcrs-reorder-earlier')).toHaveLength(3);
  });

  it('puts the grip to the right of the arrows, where the thumb is (#218)', async () => {
    const { page } = await openList();
    const parts = [...page.querySelector('mcrs-reorder-move')!.children].map((child) =>
      child.classList.contains('mcrs-reorder-grip')
        ? 'grip'
        : child.classList.contains('mcrs-reorder-earlier')
          ? 'earlier'
          : 'later',
    );
    expect(parts).toEqual(['earlier', 'later', 'grip']);
  });

  it('lets go of the list when the page closes', async () => {
    const { page, harness } = await openList();
    const container = page.querySelector<HTMLElement>('.thing')!.parentElement!;
    const lists = TestBed.inject(DragLists);

    await harness.navigateByUrl('/admin');

    expect(lists.dropListOf(container)).toBeUndefined();
  });
});
