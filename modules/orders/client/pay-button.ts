import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BILL_CONTEXT, TranslatePipe } from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';
import { formatCents } from './bill.store';
import { DraftService } from './draft.service';
import { MAX_NOTE_NAME, MAX_TIP_CENTS } from '@mcrs/shared';

/** Notes a guest often hands over, in whole units of the currency. */
const QUICK = [20, 50, 100];

/** "30", "30,5" or "30.50" in cents; null when empty, NaN when it is no amount. */
function parseAmount(text: string): number | null {
  const value = text.trim().replace(',', '.');
  if (value === '') return null;
  return /^\d{1,7}(\.\d{0,2})?$/.test(value) ? Math.round(Number(value) * 100) : NaN;
}

/**
 * "Pay" in the slot `bill.footer.actions` (spec 13.3, step 6): opens a panel with the total, two
 * optional amounts (what the guest pays with tip, and what was received) and the tip and change that
 * follow from them. "Paid" closes the bill (`POST /api/orders/bills/:billId/pay`); when there is
 * change it stays on screen until "Finished". Then back to the table selection, where the table is free
 * again. Shown only when the table has an open bill; not while an order is still unconfirmed. New
 * lines that were not sent are named in the panel and discarded.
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
    @if (done(); as done) {
      <div class="mcrs-orders-note-panel mcrs-orders-pay-done" role="status">
        <p class="mcrs-orders-pay-big">
          <span>{{ 'orders.pay.change' | t }}</span>
          <strong>{{ money(done.changeCents) }}</strong>
        </p>
        <div class="mcrs-orders-close">
          <button type="button" class="mcrs-orders-pay-finish" (click)="leave()">
            {{ 'orders.pay.done' | t }}
          </button>
        </div>
      </div>
    } @else if (bill.billId()) {
      <div class="mcrs-orders-close">
        <button
          type="button"
          class="mcrs-orders-pay"
          [attr.aria-expanded]="asking()"
          [disabled]="bill.pending() || paying()"
          (click)="open('pay')"
        >
          {{ (paying() ? 'orders.paying' : 'orders.pay') | t }}
        </button>
        <button
          type="button"
          class="mcrs-orders-note-open"
          [attr.aria-expanded]="noting()"
          [disabled]="bill.pending() || paying()"
          (click)="open('note')"
        >
          {{ 'orders.noteBill' | t }}
        </button>
      </div>
      @if (asking()) {
        <form
          class="mcrs-orders-note-panel mcrs-orders-pay-panel"
          (submit)="$event.preventDefault(); pay()"
        >
          <p class="mcrs-orders-pay-big mcrs-orders-pay-total">
            <span>{{ 'orders.pay.total' | t }}</span>
            <strong>{{ money(bill.sentCents()) }}</strong>
          </p>
          <label>
            <span>{{ 'orders.pay.agreed' | t }}</span>
            <input
              class="mcrs-orders-pay-agreed"
              inputmode="decimal"
              autocomplete="off"
              [value]="agreed()"
              (input)="agreed.set($any($event.target).value)"
            />
          </label>
          <label>
            <span>{{ 'orders.pay.received' | t }}</span>
            <input
              class="mcrs-orders-pay-received"
              inputmode="decimal"
              autocomplete="off"
              [value]="received()"
              (input)="received.set($any($event.target).value)"
            />
          </label>
          <div class="mcrs-orders-quick">
            <button type="button" (click)="received.set(money(amounts().dueCents))">
              {{ 'orders.pay.exact' | t }}
            </button>
            @for (value of quick; track value) {
              <button type="button" (click)="received.set('' + value)">{{ value }}</button>
            }
          </div>
          @if (amounts().error; as key) {
            <p class="mcrs-orders-pay-error" role="alert">{{ key | t }}</p>
          } @else {
            @if (amounts().tipCents > 0) {
              <p class="mcrs-orders-pay-big mcrs-orders-pay-tip">
                <span>{{ 'orders.pay.tip' | t }}</span>
                <strong>{{ money(amounts().tipCents) }}</strong>
              </p>
            }
            @if (amounts().changeCents !== null) {
              <p class="mcrs-orders-pay-big mcrs-orders-pay-change">
                <span>{{ 'orders.pay.change' | t }}</span>
                <strong>{{ money(amounts().changeCents!) }}</strong>
              </p>
            }
          }
          @if (bill.newCount() > 0) {
            <p class="mcrs-orders-pay-error">
              {{ 'orders.payUnsent' | t: { count: bill.newCount() } }}
            </p>
          }
          <div class="mcrs-orders-close">
            <button
              type="button"
              class="mcrs-orders-pay-confirm"
              (click)="pay()"
              [disabled]="amounts().error !== null || bill.pending() || paying()"
            >
              {{ 'orders.payConfirm' | t }}
            </button>
            <button type="button" class="mcrs-orders-pay-cancel" (click)="asking.set(false)">
              {{ 'orders.payCancel' | t }}
            </button>
          </div>
        </form>
      }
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
    .mcrs-orders-note-panel p.mcrs-orders-pay-big {
      display: flex;
      justify-content: space-between;
      color: var(--mcrs-color-text);
      font-size: 1.25rem;
    }
    .mcrs-orders-quick {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-quick button {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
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
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  protected readonly paying = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Whether the field for who will pay is open. */
  protected readonly noting = signal(false);
  protected readonly payer = signal('');
  protected readonly maxName = MAX_NOTE_NAME;
  /** Whether the panel for paying is open. */
  protected readonly asking = signal(false);
  protected readonly agreed = signal('');
  protected readonly received = signal('');
  /** After paying with change: what to give back. */
  protected readonly done = signal<{ changeCents: number } | null>(null);
  protected readonly quick = QUICK;
  protected readonly money = formatCents;

  /** Tip and change that follow from the two fields, or why they do not fit. */
  protected readonly amounts = computed(() => {
    const total = this.bill.sentCents();
    const agreed = parseAmount(this.agreed());
    const received = parseAmount(this.received());
    const due = agreed ?? total;
    const error =
      Number.isNaN(agreed) || Number.isNaN(received) || due - total > MAX_TIP_CENTS
        ? 'orders.pay.badAmount'
        : due < total
          ? 'orders.pay.agreedLow'
          : received !== null && received < due
            ? 'orders.pay.receivedLow'
            : null;
    return {
      error,
      dueCents: Number.isNaN(due) ? total : due,
      tipCents: error === null ? due - total : 0,
      changeCents: error === null && received !== null ? received - due : null,
    };
  });

  /** Opens or closes one of the two panels; the other one closes. */
  protected open(panel: 'pay' | 'note'): void {
    const [it, other] = panel === 'pay' ? [this.asking, this.noting] : [this.noting, this.asking];
    it.set(!it());
    other.set(false);
    this.agreed.set('');
    this.received.set('');
  }

  async pay(): Promise<void> {
    const billId = this.bill.billId();
    const { error, tipCents, changeCents } = this.amounts();
    if (billId === null || error !== null || this.bill.pending() || this.paying()) return;
    const body = tipCents > 0 ? { tipCents } : {};
    await this.closeBill(this.bill.tableId(), billId, 'pay', body, changeCents ?? 0);
  }

  protected async leave(): Promise<void> {
    await this.router.navigate(['/waiter/tables']);
  }

  async note(): Promise<void> {
    const billId = this.bill.billId();
    const name = this.payer().trim();
    if (billId === null || name === '' || this.bill.pending() || this.paying()) return;
    await this.closeBill(this.bill.tableId(), billId, 'note', { name });
  }

  /** Closes the bill on the server, forgets the draft and goes back, after showing any change. */
  private async closeBill(
    tableId: string,
    billId: string,
    how: 'pay' | 'note',
    body: object,
    changeCents = 0,
  ): Promise<void> {
    this.paying.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(
        this.http.post(`/api/orders/bills/${encodeURIComponent(billId)}/${how}`, body),
      );
      this.draft.clear(tableId);
      if (changeCents > 0) this.done.set({ changeCents });
      else await this.leave();
    } catch (error) {
      const code = error instanceof HttpErrorResponse ? error.error?.error?.code : undefined;
      this.error.set(code === 'orders.billPaid' ? 'orders.billPaidAlready' : 'orders.payFailed');
      this.noting.set(false);
      this.asking.set(false);
      await this.bill.reload();
    } finally {
      this.paying.set(false);
    }
  }
}
