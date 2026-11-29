import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { LIST_ROW, TranslatePipe } from '@mcrs/core-client';

/**
 * Two buttons on every row of a sortable list (slot `list.row.controls`, spec 11.2): one place
 * earlier, one place later. The list saves the new order through its own module (`move()` calls the
 * catalog's or the tables' reorder endpoint), and the live update shows it to waiters at once. The
 * lists are grids of tiles read left to right, hence the arrows to the left and right.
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
      <span aria-hidden="true">◀</span>
    </button>
    <button
      type="button"
      class="mcrs-reorder-button mcrs-reorder-later"
      [attr.aria-label]="'reorder.later' | t: { position: row.index + 1, count: row.count }"
      [title]="'reorder.later' | t: { position: row.index + 1, count: row.count }"
      [disabled]="row.index === row.count - 1 || moving()"
      (click)="move(1)"
    >
      <span aria-hidden="true">▶</span>
    </button>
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
