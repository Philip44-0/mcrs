import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { DIALOG_SERVICE, TranslatePipe, TranslateService } from '@mcrs/core-client';
import type { NotedBillSummary } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { formatCents } from './bill.store';

/**
 * `/admin/noted` (spec 13.3, step 7): the noted bills that are not paid yet, oldest first, each with
 * who will pay, table, time and total, and "Mark as paid" (asks first).
 */
@Component({
  selector: 'mcrs-orders-noted',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-noted" data-mcrs-module="orders">
      <h1>{{ 'orders.noted.title' | t }}</h1>
      @if (error(); as key) {
        <p class="mcrs-noted-error" role="alert">{{ key | t }}</p>
      }
      @if (bills(); as bills) {
        @if (bills.length === 0) {
          <p class="mcrs-noted-empty">{{ 'orders.noted.empty' | t }}</p>
        } @else {
          <ul class="mcrs-noted-list">
            @for (bill of bills; track bill.id) {
              <li class="mcrs-noted-bill">
                <span class="mcrs-noted-name">{{ bill.name }}</span>
                <span class="mcrs-noted-total">{{ money(bill.totalCents) }}</span>
                <span class="mcrs-noted-when">
                  @if (bill.tableLabel; as label) {
                    {{ label }} ·
                  }
                  {{ time(bill.notedAt) }}
                </span>
                <button
                  type="button"
                  class="mcrs-noted-paid"
                  [disabled]="busy()"
                  (click)="markPaid(bill)"
                >
                  {{ 'orders.noted.markPaid' | t }}
                </button>
              </li>
            }
          </ul>
        }
      }
    </div>
  `,
  styles: `
    .mcrs-noted {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-3);
    }
    .mcrs-noted h1,
    .mcrs-noted p {
      margin: 0;
    }
    .mcrs-noted-error {
      color: var(--mcrs-color-danger);
    }
    .mcrs-noted-empty,
    .mcrs-noted-when {
      color: var(--mcrs-color-muted);
    }
    .mcrs-noted-list {
      display: flex;
      flex-direction: column;
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-noted-bill {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: var(--mcrs-space-1) var(--mcrs-space-2);
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
    }
    .mcrs-noted-name {
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .mcrs-noted-total {
      font-weight: 600;
    }
    .mcrs-noted-when {
      grid-column: 1 / -1;
      font-size: 0.875rem;
    }
    .mcrs-noted-paid {
      grid-column: 1 / -1;
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-noted-paid:disabled {
      opacity: 0.5;
    }
  `,
})
export class NotedPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly translate = inject(TranslateService);
  /** Null until loaded. */
  protected readonly bills = signal<NotedBillSummary[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly money = formatCents;

  ngOnInit(): Promise<void> {
    return this.load();
  }

  protected time(iso: string): string {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  }

  protected async markPaid(bill: NotedBillSummary): Promise<void> {
    const t = (key: string, params?: Record<string, string>) => this.translate.t(key, params);
    const ok = await this.dialogs.confirm({
      title: t('orders.noted.confirmTitle', { name: bill.name }),
      message: t('orders.payTotal', { total: formatCents(bill.totalCents) }),
      confirmLabel: t('orders.payConfirm'),
      cancelLabel: t('orders.payCancel'),
    });
    if (!ok) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(
        this.http.post(`/api/orders/noted/${encodeURIComponent(bill.id)}/settle`, {}),
      );
    } catch {
      this.error.set('orders.noted.failed');
    }
    // Also after a failure: somebody else may have marked it meanwhile.
    await this.load();
    this.busy.set(false);
  }

  private async load(): Promise<void> {
    try {
      const answer = await firstValueFrom(
        this.http.get<{ bills: NotedBillSummary[] }>('/api/orders/noted'),
      );
      this.bills.set(answer.bills);
    } catch {
      this.error.set('orders.noted.loadFailed');
    }
  }
}
