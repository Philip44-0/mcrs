import { Component, Injector, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideClientModules } from './client-module';
import { LIST_ROW, listRowInjector, moved, type ListRow } from './list-row';
import { SlotOutlet } from './slots';

@Component({
  selector: 'test-row-controls',
  template: `<span class="pos">{{ row.index + 1 }}/{{ row.count }} {{ row.id }}</span>`,
})
class RowControls {
  readonly row = inject(LIST_ROW);
}

@Component({
  imports: [SlotOutlet],
  template: `
    @for (row of rows; track row.id) {
      <div class="row"><mcrs-slot name="list.row.controls" [injector]="injectorFor(row)" /></div>
    }
  `,
})
class List {
  private readonly parent = inject(Injector);
  readonly rows: ListRow[] = ['a', 'b'].map((id, index) => ({
    id,
    index,
    count: 2,
    move: () => Promise.resolve(),
  }));
  injectorFor(row: ListRow) {
    return listRowInjector(row, this.parent);
  }
}

describe('list rows', () => {
  it('give the components in list.row.controls their own row', () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([
          { id: 'reorder', slots: [{ slot: 'list.row.controls', component: RowControls }] },
        ]),
      ],
    });

    const fixture = TestBed.createComponent(List);
    fixture.detectChanges();

    const texts = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.pos')].map(
      (e) => e.textContent,
    );
    expect(texts).toEqual(['1/2 a', '2/2 b']);
  });

  it('leave the slot empty without a contributing module', () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([])] });

    const fixture = TestBed.createComponent(List);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.pos')).toHaveLength(0);
  });

  it('compute the new order of a move', () => {
    expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a', 'b', 'c'], 1, 9)).toEqual(['a', 'c', 'b']); // clamped
    expect(moved(['a', 'b', 'c'], 1, -3)).toEqual(['b', 'a', 'c']);
  });
});
