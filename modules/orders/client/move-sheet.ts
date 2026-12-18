import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import type { DialogRef, WaiterTable } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

export interface MoveSheetData {
  /** The table the bill is on now: it is not offered. */
  fromTableId: string;
}

/**
 * The sheet to pick the table a bill moves to (spec 13.3, step 8): the active tables as tiles, in
 * their order, like the table list. A table with an open bill says so (the bills are then joined).
 * Closes with the tapped table, or without an answer when it is dismissed.
 */
@Component({
  selector: 'mcrs-orders-move-sheet',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (failed()) {
      <p class="mcrs-orders-move-error" role="alert">{{ 'orders.loadFailed' | t }}</p>
      <button type="button" class="mcrs-orders-move-retry" (click)="load()">
        {{ 'orders.retry' | t }}
      </button>
    } @else if (others(); as list) {
      @if (list.length === 0) {
        <p class="mcrs-orders-move-hint">{{ 'orders.move.noOther' | t }}</p>
      } @else {
        <div class="mcrs-orders-move-tiles">
          @for (table of list; track table.id) {
            <button
              type="button"
              class="mcrs-orders-move-tile"
              [class.mcrs-orders-move-busy]="table.openBillId !== null"
              (click)="pick(table)"
            >
              <span class="mcrs-orders-move-label">{{ table.label }}</span>
              @if (table.openBillId !== null) {
                <span class="mcrs-orders-move-badge">{{ 'orders.openBill' | t }}</span>
              }
            </button>
          }
        </div>
      }
    } @else {
      <p class="mcrs-orders-move-hint">{{ 'orders.loading' | t }}</p>
    }
  `,
  styles: `
    .mcrs-orders-move-tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(7rem, 45%), 1fr));
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-move-tile {
      display: grid;
      align-content: center;
      justify-items: center;
      gap: var(--mcrs-space-1);
      min-height: 4.5rem;
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-orders-move-busy {
      border: 2px solid var(--mcrs-color-accent);
    }
    .mcrs-orders-move-label {
      font-size: 1.5rem;
      font-weight: 700;
    }
    .mcrs-orders-move-badge {
      padding: 0 var(--mcrs-space-2);
      border-radius: 999px;
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-size: 0.8125rem;
      font-weight: 600;
    }
    .mcrs-orders-move-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-orders-move-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-move-retry {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
  `,
})
export class MoveSheet {
  private readonly http = inject(HttpClient);
  private readonly data = inject(DIALOG_DATA) as MoveSheetData;
  private readonly ref = inject(DIALOG_REF) as DialogRef<WaiterTable>;
  private readonly tables = signal<WaiterTable[] | undefined>(undefined);
  protected readonly failed = signal(false);
  protected readonly others = computed(() =>
    this.tables()?.filter((table) => table.id !== this.data.fromTableId),
  );

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      const answer = await firstValueFrom(
        this.http.get<{ tables: WaiterTable[] }>('/api/orders/tables'),
      );
      this.tables.set(answer.tables);
    } catch {
      this.failed.set(true);
    }
  }

  protected pick(table: WaiterTable): void {
    this.ref.close(table);
  }
}
