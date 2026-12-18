import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  BILL_CONTEXT,
  BILL_LINE,
  DIALOG_SERVICE,
  TranslatePipe,
  TranslateService,
} from '@mcrs/core-client';
import { firstValueFrom } from 'rxjs';
import {
  DiscountDialog,
  type DiscountDialogData,
  type DiscountDialogResult,
} from './discount-dialog';
import { DiscountSettings } from './discount-settings';

/** Server error codes and the message shown for them. */
const MESSAGES: Record<string, string> = {
  'orders.billPaid': 'discounts.error.paid',
  'orders.lineNotFound': 'discounts.error.changed',
  'orders.discountTooMany': 'discounts.error.changed',
  'orders.discountNotFound': 'discounts.error.changed',
  'orders.discountTooHigh': 'discounts.error.tooHigh',
  'discounts.notAllowed': 'discounts.error.notAllowed',
  'discounts.reasonNotAllowed': 'discounts.error.reason',
  'features.off': 'discounts.error.off',
};

/** The key of the message for a failed request. */
function messageOf(failure: unknown): string {
  const code =
    failure instanceof HttpErrorResponse
      ? (failure.error?.error?.code as string | undefined)
      : undefined;
  return (code === undefined ? undefined : MESSAGES[code]) ?? 'discounts.error.failed';
}

const STYLES = `
  :host {
    display: contents;
  }
  .mcrs-discount-action {
    min-height: var(--mcrs-tap-target);
    padding: 0 var(--mcrs-space-2);
    border: 0;
    background: transparent;
    color: var(--mcrs-color-accent);
    font: inherit;
    cursor: pointer;
  }
  .mcrs-discount-bill {
    width: 100%;
    border: 1px solid var(--mcrs-color-border);
    border-radius: var(--mcrs-radius);
    background: var(--mcrs-color-surface);
  }
  .mcrs-discount-action:disabled {
    opacity: 0.5;
  }
  .mcrs-discount-failed {
    align-self: center;
    color: var(--mcrs-color-danger);
    font-size: 0.875rem;
  }
`;

/**
 * The discount actions of a sent row (slot `bill.line.actions`, spec 13.11): **Discount** on an item
 * row, **Remove** on a discount row. Not shown while the feature `discounts.use` is off or the user
 * may not give discounts.
 */
@Component({
  selector: 'mcrs-discount-line-action',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: STYLES,
  template: `
    @if (settings.available()) {
      @if (error(); as key) {
        <span class="mcrs-discount-failed" role="alert">{{ key | t }}</span>
      }
      @if (line.kind === 'discount') {
        <button
          type="button"
          class="mcrs-discount-action mcrs-discount-remove"
          [attr.aria-label]="'discounts.removeLabel' | t: { name: line.name }"
          [disabled]="busy()"
          (click)="remove()"
        >
          {{ 'discounts.remove' | t }}
        </button>
      } @else {
        <button
          type="button"
          class="mcrs-discount-action mcrs-discount-give"
          [attr.aria-label]="'discounts.giveLabel' | t: { name: line.name }"
          [disabled]="busy()"
          (click)="give()"
        >
          {{ 'discounts.give' | t }}
        </button>
      }
    }
  `,
})
export class DiscountLineAction {
  protected readonly settings = inject(DiscountSettings);
  protected readonly line = inject(BILL_LINE);
  private readonly bill = inject(BILL_CONTEXT);
  private readonly http = inject(HttpClient);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly translate = inject(TranslateService);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.settings.ensure();
  }

  protected async give(): Promise<void> {
    const config = this.settings.config();
    const billId = this.bill.billId();
    if (config === null || billId === null) return;
    this.error.set(null);
    const result = await this.dialogs.open<DiscountDialogResult, DiscountDialogData>(
      DiscountDialog,
      {
        title: this.translate.t('discounts.title', { name: this.line.name }),
        size: 'small',
        data: {
          name: this.line.name,
          unitCents: this.line.priceCents,
          maxQty: this.line.qty,
          billCents: this.bill.sentCents(),
          config,
        },
      },
    ).closed;
    if (result === undefined) return;
    await this.send(() =>
      this.http.post('/api/discounts', { billId, lineIds: this.line.lineIds, ...result }),
    );
  }

  protected async remove(): Promise<void> {
    const id = this.line.discountId;
    if (id === undefined) return;
    this.error.set(null);
    const t = (key: string, params?: Record<string, string>) => this.translate.t(key, params);
    const ok = await this.dialogs.confirm({
      title: t('discounts.removeTitle'),
      message: t('discounts.removeMessage', {
        reason: this.line.name,
        amount: (-this.line.priceCents / 100).toFixed(2),
      }),
      confirmLabel: t('discounts.remove'),
      danger: true,
    });
    if (!ok) return;
    await this.send(() => this.http.delete(`/api/discounts/${id}`));
  }

  private async send(request: () => import('rxjs').Observable<unknown>): Promise<void> {
    this.busy.set(true);
    try {
      await firstValueFrom(request());
      await this.bill.reload();
    } catch (failure) {
      // No reload here: it would rebuild this row and the message with it.
      this.error.set(messageOf(failure));
    } finally {
      this.busy.set(false);
    }
  }
}

/**
 * **Discount on the bill** (slot `bill.footer.actions`, spec 13.11): a percent or an amount off what
 * the bill comes to now. Shown while the bill has sent lines.
 */
@Component({
  selector: 'mcrs-discount-bill-action',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: STYLES,
  template: `
    @if (settings.available() && bill.billId() !== null && bill.sentCents() > 0) {
      <button
        type="button"
        class="mcrs-discount-action mcrs-discount-bill"
        [disabled]="busy() || bill.pending()"
        (click)="give()"
      >
        {{ 'discounts.giveBill' | t }}
      </button>
      @if (error(); as key) {
        <p class="mcrs-discount-failed" role="alert">{{ key | t }}</p>
      }
    }
  `,
})
export class DiscountBillAction {
  protected readonly settings = inject(DiscountSettings);
  protected readonly bill = inject(BILL_CONTEXT);
  private readonly http = inject(HttpClient);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly translate = inject(TranslateService);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.settings.ensure();
  }

  protected async give(): Promise<void> {
    const config = this.settings.config();
    const billId = this.bill.billId();
    if (config === null || billId === null) return;
    this.error.set(null);
    const label = this.bill.tableLabel();
    const result = await this.dialogs.open<DiscountDialogResult, DiscountDialogData>(
      DiscountDialog,
      {
        title: this.translate.t('discounts.titleBill', { name: label }),
        size: 'small',
        data: { name: label, unitCents: null, maxQty: 1, billCents: this.bill.sentCents(), config },
      },
    ).closed;
    if (result === undefined) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post('/api/discounts', { billId, ...result }));
      await this.bill.reload();
    } catch (failure) {
      this.error.set(messageOf(failure));
    } finally {
      this.busy.set(false);
    }
  }
}
