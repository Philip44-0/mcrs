import { Injectable, InjectionToken, Injector, inject } from '@angular/core';
import {
  createDragRef,
  createDropListRef,
  type DragRef,
  type DropListRef,
} from '@angular/cdk/drag-drop';
import type { ListRow } from '@mcrs/core-client';

/** Whether this device drags with a mouse or a pen (`pointer: fine`). Touch keeps the buttons. */
export const CAN_DRAG = new InjectionToken<boolean>('mcrs reorder can drag', {
  providedIn: 'root',
  factory: () => typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches,
});

interface List {
  drop: DropListRef;
  rows: Map<DragRef, ListRow>;
}

/**
 * Drag and drop for the admin lists (spec 11.2), with the Angular CDK. The lists belong to other
 * modules, so there are no `cdkDropList` directives: the element around a row's `list.row.controls`
 * slot is the row (a tile), its parent is the list, and this service connects them with the CDK's
 * `createDropListRef` and `createDragRef`. A drop moves the row with `move()` of its `LIST_ROW`, which
 * saves the whole new order in one request.
 */
@Injectable({ providedIn: 'root' })
export class DragLists {
  private readonly injector = inject(Injector);
  private readonly lists = new Map<HTMLElement, List>();

  /** Makes `rowElement` draggable by `handle` inside `container`. Returns how to undo it. */
  add(
    container: HTMLElement,
    rowElement: HTMLElement,
    handle: HTMLElement,
    row: ListRow,
  ): () => void {
    let list = this.lists.get(container);
    if (list === undefined) {
      const created: List = {
        // mixed: the lists are grids of tiles that wrap
        drop: createDropListRef(this.injector, container).withOrientation('mixed'),
        rows: new Map(),
      };
      created.drop.dropped.subscribe(({ item, previousIndex, currentIndex }) => {
        const moved = created.rows.get(item);
        if (moved !== undefined && currentIndex !== previousIndex) void moved.move(currentIndex);
      });
      this.lists.set(container, created);
      list = created;
    }
    const drag = createDragRef(this.injector, rowElement).withHandles([handle]);
    list.rows.set(drag, row);
    this.refresh(list);

    const current = list;
    return () => {
      current.rows.delete(drag);
      drag.dispose();
      if (current.rows.size > 0) this.refresh(current);
      else {
        current.drop.dispose();
        this.lists.delete(container);
      }
    };
  }

  /** The rows of a list in their order, as the CDK counts the drop position. */
  private refresh(list: List): void {
    const ordered = [...list.rows].sort(([, a], [, b]) => a.index - b.index).map(([drag]) => drag);
    list.drop.withItems(ordered);
  }

  /** For tests: the drop list of a container. */
  dropListOf(container: HTMLElement): DropListRef | undefined {
    return this.lists.get(container)?.drop;
  }

  /** For tests: the drag of a row element. */
  dragOf(rowElement: HTMLElement): DragRef | undefined {
    for (const list of this.lists.values())
      for (const drag of list.rows.keys()) if (drag.getRootElement() === rowElement) return drag;
    return undefined;
  }
}
