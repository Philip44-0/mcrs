import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideClientModules } from './client-module';
import { LIST_ROW } from './list-row';
import { SHELL_TOPBAR_LEFT, SHELL_TOPBAR_RIGHT, SlotOutlet, slotToken } from './slots';

@Component({ selector: 'test-back', template: '<button>back</button>' })
class Back {}

@Component({ selector: 'test-cog', template: '<button>cog</button>' })
class Cog {}

@Component({ selector: 'test-help', template: '<button>help</button>' })
class Help {}

@Component({
  imports: [SlotOutlet],
  template: `<mcrs-slot name="shell.topbar.right" /><mcrs-slot name="nobody.uses.this" />`,
})
class Host {}

function render() {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('slots', () => {
  it('are injection tokens with multi providers, one per name', () => {
    expect(slotToken('shell.topbar.left')).toBe(SHELL_TOPBAR_LEFT);
    expect(slotToken('shell.topbar.right')).toBe(SHELL_TOPBAR_RIGHT);
    expect(slotToken('area.menu.admin')).toBe(slotToken('area.menu.admin'));
    expect(String(slotToken('area.menu.admin'))).toContain('area.menu.admin');
  });

  it('render what the modules contribute, in their order', () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([
          { id: 'settings', slots: [{ slot: 'shell.topbar.right', component: Cog, order: 20 }] },
          {
            id: 'help',
            slots: [
              { slot: 'shell.topbar.right', component: Help, order: 10 },
              { slot: 'shell.topbar.left', component: Back },
            ],
          },
        ]),
      ],
    });

    const element = render();

    const buttons = [...element.querySelectorAll('mcrs-slot[name="shell.topbar.right"] button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['help', 'cog']);
    expect(element.textContent).not.toContain('back'); // contributed to another slot
  });

  it('put every contribution into the scope of its module (data-mcrs-module)', () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([
          { id: 'settings', slots: [{ slot: 'shell.topbar.right', component: Cog }] },
          { id: 'help', slots: [{ slot: 'shell.topbar.right', component: Help }] },
        ]),
      ],
    });

    const element = render();

    const scoped = [...element.querySelectorAll('mcrs-slot [data-mcrs-module]')].map((e) => [
      e.getAttribute('data-mcrs-module'),
      e.textContent,
    ]);
    expect(scoped).toEqual([
      ['settings', 'cog'],
      ['help', 'help'],
    ]);
  });

  it('render nothing for a slot that no installed module contributes to', () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([])] });

    const element = render();

    expect(element.querySelector('mcrs-slot[name="nobody.uses.this"]')?.children).toHaveLength(0);
  });
});

@Component({ selector: 'test-first', template: '<a>First</a>' })
class First {}
@Component({ selector: 'test-second', template: '<a>Second</a>' })
class Second {}
@Component({ selector: 'test-third', template: '<a>Third</a>' })
class Third {}

/** A stand-in for the reorder module: one button per row that moves the entry one place later. */
@Component({
  selector: 'test-later',
  template: `<button class="later" (click)="row.move(row.index + 1)">later</button>`,
})
class Later {
  protected readonly row = inject(LIST_ROW);
}

@Component({
  imports: [SlotOutlet],
  template: `<mcrs-slot name="area.menu.admin" sortable="admin" />`,
})
class SortableHost {}

const menu = [
  { id: 'a', slots: [{ slot: 'area.menu.admin', component: First, order: 10 }] },
  { id: 'b', slots: [{ slot: 'area.menu.admin', component: Second, order: 20 }] },
  { id: 'c', slots: [{ slot: 'area.menu.admin', component: Third, order: 30 }] },
];
const reorderer = { id: 'reorder', slots: [{ slot: 'list.row.controls', component: Later }] };

function renderMenu(modules: Parameters<typeof provideClientModules>[0]) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [provideClientModules(modules)] });
  const fixture = TestBed.createComponent(SortableHost);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const names = () =>
    [...element.querySelectorAll('mcrs-slot[name="area.menu.admin"] a')].map((a) => a.textContent);
  return { fixture, element, names };
}

describe('a sortable slot', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the order of the modules and gives every entry a row with controls', () => {
    const { element, names } = renderMenu([...menu, reorderer]);

    expect(names()).toEqual(['First', 'Second', 'Third']);
    expect(element.querySelectorAll('.mcrs-slot-row button.later')).toHaveLength(3);
  });

  it('moves an entry, shows it at once and keeps the order in this browser', () => {
    const { fixture, element, names } = renderMenu([...menu, reorderer]);

    element.querySelector<HTMLButtonElement>('.mcrs-slot-row button.later')!.click(); // First
    fixture.detectChanges();

    expect(names()).toEqual(['Second', 'First', 'Third']);
    // A new visit (a new page) starts with the saved order.
    expect(renderMenu([...menu, reorderer]).names()).toEqual(['Second', 'First', 'Third']);
  });

  it('puts entries that the saved order does not know last, and forgets entries that are gone', () => {
    localStorage.setItem(
      'mcrs.settings.core-slot-order',
      JSON.stringify({ admin: ['c:0', 'gone:0', 'a:0'] }),
    );

    expect(renderMenu([...menu, reorderer]).names()).toEqual(['Third', 'First', 'Second']);
  });

  it('shows the order of the modules when no module offers controls', () => {
    localStorage.setItem(
      'mcrs.settings.core-slot-order',
      JSON.stringify({ admin: ['c:0', 'b:0', 'a:0'] }),
    );

    const { element, names } = renderMenu(menu);

    expect(names()).toEqual(['First', 'Second', 'Third']);
    expect(element.querySelector('button')).toBeNull();
  });

  it('survives storage that is not allowed', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { fixture, element, names } = renderMenu([...menu, reorderer]);

    element.querySelector<HTMLButtonElement>('.mcrs-slot-row button.later')!.click();
    fixture.detectChanges();

    expect(names()).toEqual(['Second', 'First', 'Third']); // for this visit
    vi.restoreAllMocks();
  });
});
