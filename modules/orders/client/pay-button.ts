import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BILL_CONTEXT, DIALOG_SERVICE, TranslatePipe, TranslateService } from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';
import { formatCents } from './bill.store';
import { DraftService } from './draft.service';
import { MAX_NOTE_NAME } from '@mcrs/shared';

/**
 * "Pay" in the slot `bill.footer.actions` (spec 13.3, step 6): asks for a confirmation with the total,
 * then closes the bill (`POST /api/orders/bills/:billId/pay`) and returns to the table selection,
 * where the table is free again. Shown only when the table has an open bill; not while an order is
 * still unconfirmed. New lines that were not sent are named in the confirmation and discarded.
 *
 * Next to it, "Note" (step 7): a text field says who will pay, and the bill is closed under that name
 * without being paid (`POST …/note`).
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
      <div class="mcrs-orders-close">
        <button
          type="button"
          class="mcrs-orders-pay"
          [disabled]="bill.pending() || paying()"
          (click)="pay()"
        >
          {{ (paying() ? 'orders.paying' : 'orders.pay') | t }}
        </button>
        <button
          type="button"
          class="mcrs-orders-note-open"
          [attr.aria-expanded]="noting()"
          [disabled]="bill.pending() || paying()"
          (click)="noting.set(!noting())"
        >
          {{ 'orders.noteBill' | t }}
        </button>
      </div>
      @if (noting()) {
        <form class="mcrs-orders-note-panel" (submit)="$event.preventDefault(); note()">
          <label>
            <span>{{ 'orders.noteBill.who' | t }}</span>
            <input
              class="mcrs-orders-note-name"
              autocomplete="off"
              [maxLength]="maxName"
              [value]="payer()"
              (input)="payer.set($any($event.target).value)"
            />
          </label>
          <p>{{ 'orders.noteBill.hint' | t }}</p>
          @if (bill.newCount() > 0) {
            <p class="mcrs-orders-pay-error">
              {{ 'orders.payUnsent' | t: { count: bill.newCount() } }}
            </p>
          }
          <div class="mcrs-orders-close">
            <button
              type="button"
              class="mcrs-orders-note-confirm"
              [disabled]="payer().trim() === '' || bill.pending() || paying()"
              (click)="note()"
            >
              {{ 'orders.noteBill.confirm' | t }}
            </button>
            <button type="button" class="mcrs-orders-note-cancel" (click)="noting.set(false)">
              {{ 'orders.payCancel' | t }}
            </button>
          </div>
        </form>
      }
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-close {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-close button {
      min-height: calc(var(--mcrs-tap-target) + var(--mcrs-space-2));
      border: 2px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-accent);
      font: inherit;
      font-size: 1.125rem;
      font-weight: 700;
    }
    .mcrs-orders-close button:disabled {
      opacity: 0.5;
    }
    .mcrs-orders-note-panel {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-note-panel label {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 600;
    }
    .mcrs-orders-note-panel input {
      box-sizing: border-box;
      width: 100%;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: max(16px, var(--mcrs-font-size-base));
    }
    .mcrs-orders-note-panel p {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-orders-note-panel p.mcrs-orders-pay-error,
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
  /** Whether the field for who will pay is open. */
  protected readonly noting = signal(false);
  protected readonly payer = signal('');
  protected readonly maxName = MAX_NOTE_NAME;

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
    await this.closeBill(tableId, billId, 'pay', {});
  }

  async note(): Promise<void> {
    const billId = this.bill.billId();
    const name = this.payer().trim();
    if (billId === null || name === '' || this.bill.pending() || this.paying()) return;
    await this.closeBill(this.bill.tableId(), billId, 'note', { name });
  }

  /** Closes the bill on the server, forgets the draft and goes back to the tables. */
  private async closeBill(
    tableId: string,
    billId: string,
    how: 'pay' | 'note',
    body: object,
  ): Promise<void> {
    this.paying.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(
        this.http.post(`/api/orders/bills/${encodeURIComponent(billId)}/${how}`, body),
      );
      this.draft.clear(tableId);
      await this.router.navigate(['/waiter/tables']);
    } catch (error) {
      const code = error instanceof HttpErrorResponse ? error.error?.error?.code : undefined;
      this.error.set(code === 'orders.billPaid' ? 'orders.billPaidAlready' : 'orders.payFailed');
      this.noting.set(false);
      await this.bill.reload();
    } finally {
      this.paying.set(false);
    }
  }
}
