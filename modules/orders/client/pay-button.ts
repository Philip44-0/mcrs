import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BILL_CONTEXT, DIALOG_SERVICE, TranslatePipe, TranslateService } from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';
import { formatCents } from './bill.store';
import { DraftService } from './draft.service';

/**
 * "Pay" in the slot `bill.footer.actions` (spec 13.3, step 6): asks for a confirmation with the total,
 * then closes the bill (`POST /api/orders/bills/:billId/pay`) and returns to the table selection,
 * where the table is free again. Shown only when the table has an open bill; not while an order is
 * still unconfirmed. New lines that were not sent are named in the confirmation and discarded.
 */
@Component({
  selector: 'mcrs-orders-pay-button',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as key) {
      <p class="mcrs-orders-pay-error" role="alert">{{ key | t }}</p>
    }
    @if (bill.billId()) {
      <button
        type="button"
        class="mcrs-orders-pay"
        [disabled]="bill.pending() || paying()"
        (click)="pay()"
      >
        {{ (paying() ? 'orders.paying' : 'orders.pay') | t }}
      </button>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-pay {
      min-height: calc(var(--mcrs-tap-target) + var(--mcrs-space-2));
      border: 2px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-accent);
      font: inherit;
      font-size: 1.125rem;
      font-weight: 700;
    }
    .mcrs-orders-pay:disabled {
      opacity: 0.5;
    }
    .mcrs-orders-pay-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class PayButton {
  protected readonly bill = inject(BILL_CONTEXT);
  private readonly draft = inject(DraftService);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  protected readonly paying = signal(false);
  protected readonly error = signal<string | null>(null);

  async pay(): Promise<void> {
    const billId = this.bill.billId();
    if (billId === null || this.bill.pending() || this.paying()) return;
    const tableId = this.bill.tableId();
    const unsent = this.bill.newCount();
    const t = (key: string, params?: Record<string, string | number>) =>
      this.translate.t(key, params);
    const total = t('orders.payTotal', { total: formatCents(this.bill.sentCents()) });
    const ok = await this.dialogs.confirm({
      title: t('orders.payTitle', { label: this.bill.tableLabel() }),
      message: unsent > 0 ? `${total} ${t('orders.payUnsent', { count: unsent })}` : total,
      confirmLabel: t('orders.payConfirm'),
      cancelLabel: t('orders.payCancel'),
      danger: unsent > 0,
    });
    if (!ok) return;
    this.paying.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(
        this.http.post(`/api/orders/bills/${encodeURIComponent(billId)}/pay`, {}),
      );
      this.draft.clear(tableId);
      await this.router.navigate(['/waiter/tables']);
    } catch (error) {
      const code = error instanceof HttpErrorResponse ? error.error?.error?.code : undefined;
      this.error.set(code === 'orders.billPaid' ? 'orders.billPaidAlready' : 'orders.payFailed');
      await this.bill.reload();
    } finally {
      this.paying.set(false);
    }
  }
}
