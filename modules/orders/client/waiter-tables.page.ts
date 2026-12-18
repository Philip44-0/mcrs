import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { FeatureFlags, LiveService, TranslatePipe } from '@mcrs/core-client';
import type { WaiterTable } from '@mcrs/shared';
import { debounceTime, firstValueFrom } from 'rxjs';
import { DraftService } from './draft.service';

/**
 * `/waiter/tables` (spec 13.2, 13.3): the active tables as big tiles in their order. A table with an
 * open bill is highlighted. Tapping a table opens its category list (`/waiter/t/:tableId`).
 */
@Component({
  selector: 'mcrs-waiter-tables',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-orders-tables" data-mcrs-module="orders">
      <h1>{{ 'orders.pickTable' | t }}</h1>
      @if (failed()) {
        <p class="mcrs-orders-error" role="alert">{{ 'orders.loadFailed' | t }}</p>
        <button type="button" class="mcrs-orders-retry" (click)="load()">
          {{ 'orders.retry' | t }}
        </button>
      } @else if (list(); as list) {
        @if (list.length === 0) {
          <p class="mcrs-orders-empty">{{ 'orders.noTables' | t }}</p>
        } @else {
          <nav class="mcrs-orders-tiles" [attr.aria-label]="'orders.tables' | t">
            @for (table of list; track table.id) {
              <a
                class="mcrs-orders-table"
                [class.mcrs-orders-busy]="table.openBillId !== null"
                [routerLink]="['/waiter/t', table.id]"
              >
                <span class="mcrs-orders-label">{{ table.label }}</span>
                @if (table.openBillId !== null) {
                  <span class="mcrs-orders-badge">{{ 'orders.openBill' | t }}</span>
                }
                @if (flags.on('orders.unsentMarker') && draft.count(table.id) > 0) {
                  <span class="mcrs-orders-badge mcrs-orders-unsent">{{
                    'orders.unsent' | t
                  }}</span>
                }
              </a>
            }
          </nav>
        }
      } @else {
        <p class="mcrs-orders-loading">{{ 'orders.loading' | t }}</p>
      }
    </div>
  `,
  styles: `
    .mcrs-orders-tables {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    h1 {
      margin: 0;
      font-size: 1.5rem;
    }
    .mcrs-orders-tiles {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(8rem, 45%), 1fr));
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-table {
      display: grid;
      align-content: center;
      justify-items: center;
      gap: var(--mcrs-space-1);
      min-height: 5.5rem;
      padding: var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      text-decoration: none;
    }
    .mcrs-orders-label {
      font-size: 1.75rem;
      font-weight: 700;
    }
    .mcrs-orders-busy {
      border: 2px solid var(--mcrs-color-accent);
      background: color-mix(in srgb, var(--mcrs-color-accent) 12%, var(--mcrs-color-surface));
    }
    .mcrs-orders-badge {
      padding: 0 var(--mcrs-space-2);
      border-radius: 999px;
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-size: 0.8125rem;
      font-weight: 600;
    }
    .mcrs-orders-unsent {
      background: transparent;
      border: 1px solid var(--mcrs-color-accent);
      color: var(--mcrs-color-accent);
    }
    .mcrs-orders-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-orders-retry {
      justify-self: start;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-orders-empty,
    .mcrs-orders-loading {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
  `,
})
export class WaiterTablesPage implements OnInit {
  private readonly http = inject(HttpClient);
  /** This phone's own drafts: the marker needs no request and works offline. */
  protected readonly draft = inject(DraftService);
  protected readonly flags = inject(FeatureFlags);
  protected readonly list = signal<WaiterTable[] | undefined>(undefined);
  protected readonly failed = signal(false);

  constructor() {
    // Live updates (spec 10): a table was added, renamed or switched off; the list follows quietly.
    inject(LiveService)
      .changes('tables.changed')
      .pipe(debounceTime(150), takeUntilDestroyed())
      .subscribe(() => void this.load(true));
  }

  ngOnInit(): void {
    void this.load();
  }

  /** `quietly`: keep showing the old list until the new one is there, and say nothing on an error. */
  async load(quietly = false): Promise<void> {
    if (!quietly) {
      this.failed.set(false);
      this.list.set(undefined);
    }
    try {
      const answer = await firstValueFrom(
        this.http.get<{ tables: WaiterTable[] }>('/api/orders/tables'),
      );
      this.list.set(answer.tables);
    } catch {
      if (!quietly) this.failed.set(true);
    }
  }
}
