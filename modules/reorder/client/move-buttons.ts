import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { LIST_ROW, TranslatePipe } from '@mcrs/core-client';
import { DragLists } from './drag-lists';

/**
 * Two buttons on every row of a sortable list (slot `list.row.controls`, spec 11.2): one place
 * earlier, one place later. The list saves the new order through its own module (`move()` calls the
 * catalog's or the tables' reorder endpoint), and the live update shows it to waiters at once. The
 * lists are grids of tiles read left to right, hence the arrows to the left and right; in a single
 * column (`row.vertical`) they point up and down.
 *
 * There is also a grip (right of the arrows, under the thumb), with a mouse, a pen or a finger: the whole tile can be dragged to its new
 * place (Angular CDK, see DragLists). The grip does not scroll the page (`touch-action: none`); the
 * rest of the tile does. The buttons stay for the keyboard and for anybody who prefers them.
 */
@Component({
  selector: 'mcrs-reorder-move',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="mcrs-reorder-button mcrs-reorder-earlier"
      [attr.aria-label]="'reorder.earlier' | t: { position: row.index + 1, count: row.count }"
      [title]="'reorder.earlier' | t: { position: row.index + 1, count: row.count }"
      [disabled]="row.index === 0 || moving()"
      (click)="move(-1)"
    >
      <span aria-hidden="true">{{ row.vertical ? '▲' : '◀' }}</span>
    </button>
    <button
      type="button"
      class="mcrs-reorder-button mcrs-reorder-later"
      [attr.aria-label]="'reorder.later' | t: { position: row.index + 1, count: row.count }"
      [title]="'reorder.later' | t: { position: row.index + 1, count: row.count }"
      [disabled]="row.index === row.count - 1 || moving()"
      (click)="move(1)"
    >
      <span aria-hidden="true">{{ row.vertical ? '▼' : '▶' }}</span>
    </button>
    <span
      #grip
      class="mcrs-reorder-grip"
      style="touch-action: none"
      role="img"
      [attr.aria-label]="'reorder.drag' | t"
      [title]="'reorder.drag' | t"
      >⠿</span
    >
  `,
  styles: `
    :host {
      display: flex;
      flex: 1;
    }
    .mcrs-reorder-button {
      flex: 1;
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      border: 0;
      background: transparent;
      color: var(--mcrs-color-accent);
      font: inherit;
      font-size: 1rem;
    }
    .mcrs-reorder-grip {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: var(--mcrs-tap-target);
      border-left: 1px solid var(--mcrs-color-border);
      color: var(--mcrs-color-muted);
      font-size: 1.25rem;
      cursor: grab;
      user-select: none;
    }
    .mcrs-reorder-grip:active {
      cursor: grabbing;
    }
    .mcrs-reorder-later {
      border-left: 1px solid var(--mcrs-color-border);
    }
    .mcrs-reorder-button:disabled {
      color: var(--mcrs-color-border);
    }
  `,
})
export class MoveButtons {
  protected readonly row = inject(LIST_ROW);
  protected readonly moving = signal(false);
  private readonly grip = viewChild<ElementRef<HTMLElement>>('grip');

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const lists = inject(DragLists);
    let undo: (() => void) | undefined;
    afterNextRender(() => {
      const grip = this.grip()?.nativeElement;
      // The row is the element around the slot (the tile); the list is the row's parent.
      const rowElement = host.closest('mcrs-slot')?.parentElement;
      const container = rowElement?.parentElement;
      if (grip && rowElement && container) undo = lists.add(container, rowElement, grip, this.row);
    });
    inject(DestroyRef).onDestroy(() => undo?.());
  }

  protected async move(step: -1 | 1): Promise<void> {
    if (this.moving()) return;
    this.moving.set(true);
    try {
      await this.row.move(this.row.index + step);
    } finally {
      this.moving.set(false);
    }
  }
}
