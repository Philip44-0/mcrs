import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import { MAX_DISCOUNT_REASON, type DialogRef, type DiscountConfig } from '@mcrs/shared';

export interface DiscountDialogData {
  /** What is discounted: the name of a row, or the table of the bill. */
  name: string;
  /** For a row: the price of one piece; null for the whole bill. */
  unitCents: number | null;
  /** For a row: how many pieces it has; 1 for the whole bill. */
  maxQty: number;
  /** What the bill comes to now (the base of a discount on the whole bill, and for the new total). */
  billCents: number | null;
  config: DiscountConfig;
}

/** What the waiter chose: pieces (a row only), a percent or an amount, and why. */
export interface DiscountDialogResult {
  qty?: number;
  percent?: number;
  amountCents?: number;
  reason: string;
}

const money = (cents: number): string => (cents / 100).toFixed(2);
/** Rounds half up, like the server. */
const percentOf = (cents: number, percent: number): number =>
  Math.floor((cents * percent) / 100 + 0.5);

/** "3.5", "3,50" and "3" become 350, 350 and 300; anything else is null. */
function parseAmount(text: string): number | null {
  const match = /^\s*(\d{1,6})(?:[.,](\d{1,2}))?\s*$/.exec(text);
  return match === null ? null : Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/**
 * Asks for a discount (spec 13.11): how many pieces (a row), a percent or an amount, and why. It shows
 * what the discount comes to and the new total, and does not accept more than the pieces cost or, for
 * a waiter, more than the admin's limit. Closes with `{ qty?, percent? | amountCents?, reason }`.
 */
@Component({
  selector: 'mcrs-discount-dialog',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="$event.preventDefault(); confirm()">
      @if (data.maxQty > 1) {
        <div class="mcrs-discount-qty">
          <span>{{ 'discounts.howMany' | t }}</span>
          <div class="mcrs-discount-stepper">
            <button
              type="button"
              class="mcrs-discount-less"
              [attr.aria-label]="'discounts.less' | t"
              [disabled]="qty() <= 1"
              (click)="qty.set(qty() - 1)"
            >
              −
            </button>
            <output class="mcrs-discount-count">{{ qty() }}</output>
            <button
              type="button"
              class="mcrs-discount-more"
              [attr.aria-label]="'discounts.more' | t"
              [disabled]="qty() >= data.maxQty"
              (click)="qty.set(qty() + 1)"
            >
              +
            </button>
          </div>
        </div>
      }
      <div class="mcrs-discount-kinds" role="group" [attr.aria-label]="'discounts.kind' | t">
        <button
          type="button"
          class="mcrs-discount-kind-percent"
          [attr.aria-pressed]="kind() === 'percent'"
          (click)="setKind('percent')"
        >
          {{ 'discounts.percent' | t }}
        </button>
        <button
          type="button"
          class="mcrs-discount-kind-amount"
          [attr.aria-pressed]="kind() === 'amount'"
          (click)="setKind('amount')"
        >
          {{ 'discounts.amount' | t }}
        </button>
      </div>
      <label class="mcrs-discount-field">
        {{ (kind() === 'percent' ? 'discounts.percentValue' : 'discounts.amountValue') | t }}
        <input
          class="mcrs-discount-value"
          inputmode="decimal"
          autocomplete="off"
          [attr.aria-invalid]="error() !== null"
          [value]="value()"
          (input)="value.set($any($event.target).value)"
        />
      </label>
      @if (error(); as key) {
        <p class="mcrs-discount-error" role="alert">
          {{ key | t: { max: data.config.maxPercent ?? 100 } }}
        </p>
      }
      <p class="mcrs-discount-preview">
        {{
          'discounts.preview' | t: { discount: '-' + money(cents() ?? 0), total: money(newTotal()) }
        }}
      </p>
      @if (!data.config.onlyQuickReasons) {
        <label class="mcrs-discount-field">
          {{ 'discounts.why' | t }}
          <input
            class="mcrs-discount-reason"
            autocomplete="off"
            enterkeyhint="done"
            [attr.maxlength]="maxReason"
            [value]="reason()"
            (input)="reason.set($any($event.target).value)"
          />
        </label>
      } @else {
        <span class="mcrs-discount-why">{{ 'discounts.why' | t }}</span>
      }
      <div class="mcrs-discount-quick">
        @for (text of data.config.quickReasons; track text) {
          <button
            type="button"
            class="mcrs-discount-chip"
            [attr.aria-pressed]="reason() === text"
            (click)="pick(text)"
          >
            {{ text }}
          </button>
        }
      </div>
      <button type="submit" class="mcrs-discount-confirm" [disabled]="!ready()">
        {{ 'discounts.confirm' | t }}
      </button>
    </form>
  `,
  styles: `
    form {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    .mcrs-discount-qty {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-weight: 500;
    }
    .mcrs-discount-stepper,
    .mcrs-discount-kinds,
    .mcrs-discount-quick {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--mcrs-space-2);
    }
    .mcrs-discount-stepper button,
    .mcrs-discount-kinds button,
    .mcrs-discount-chip {
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-discount-kinds button {
      flex: 1;
    }
    .mcrs-discount-kinds button[aria-pressed='true'],
    .mcrs-discount-chip[aria-pressed='true'] {
      border-color: var(--mcrs-color-accent);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
    }
    .mcrs-discount-count {
      min-width: 2rem;
      text-align: center;
      font-weight: 700;
    }
    .mcrs-discount-field {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 500;
    }
    .mcrs-discount-field input {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: max(16px, var(--mcrs-font-size-base));
    }
    .mcrs-discount-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-discount-preview {
      margin: 0;
      font-weight: 600;
    }
    .mcrs-discount-why {
      font-weight: 500;
    }
    .mcrs-discount-confirm {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-discount-confirm:disabled {
      opacity: 0.5;
    }
  `,
})
export class DiscountDialog {
  protected readonly data = inject(DIALOG_DATA) as DiscountDialogData;
  private readonly ref = inject(DIALOG_REF) as DialogRef<DiscountDialogResult>;
  protected readonly maxReason = MAX_DISCOUNT_REASON;
  protected readonly money = money;
  protected readonly qty = signal(this.data.maxQty);
  protected readonly kind = signal<'percent' | 'amount'>('percent');
  protected readonly value = signal('');
  protected readonly reason = signal('');

  /** What the discount is taken from: the chosen pieces, or the bill as it is. */
  private readonly base = computed(() =>
    this.data.unitCents === null ? (this.data.billCents ?? 0) : this.data.unitCents * this.qty(),
  );
  /** The most this user may give: the base, or a part of it for a waiter with a limit. */
  private readonly limit = computed(() =>
    this.data.config.maxPercent === null
      ? this.base()
      : percentOf(this.base(), this.data.config.maxPercent),
  );

  /** The discount in cents for what is typed; null while it is no valid number. */
  protected readonly cents = computed((): number | null => {
    const text = this.value().trim();
    if (text === '') return null;
    if (this.kind() === 'percent') {
      const percent = /^\d{1,3}$/.test(text) ? Number(text) : NaN;
      return percent >= 1 && percent <= 100 ? percentOf(this.base(), percent) : null;
    }
    return parseAmount(text);
  });
  protected readonly newTotal = computed(() => {
    return (this.data.billCents ?? this.base()) - (this.cents() ?? 0);
  });
  /** What is wrong with the number (a translation key), or null. */
  protected readonly error = computed((): string | null => {
    const text = this.value().trim();
    if (text === '') return null;
    const cents = this.cents();
    if (cents === null || cents < 1) return 'discounts.invalid';
    if (cents > this.base()) return 'discounts.tooMuch';
    if (cents > this.limit()) return 'discounts.limit';
    return null;
  });
  protected readonly ready = computed(() => {
    const reason = this.reason().trim();
    const reasonOk =
      reason !== '' &&
      (!this.data.config.onlyQuickReasons || this.data.config.quickReasons.includes(reason));
    return this.cents() !== null && this.error() === null && reasonOk;
  });

  protected setKind(kind: 'percent' | 'amount'): void {
    this.kind.set(kind);
    this.value.set('');
  }

  protected pick(text: string): void {
    this.reason.set(this.reason() === text ? '' : text);
  }

  protected confirm(): void {
    if (!this.ready()) return;
    const typed = this.value().trim();
    this.ref.close({
      ...(this.data.unitCents === null ? {} : { qty: this.qty() }),
      ...(this.kind() === 'percent'
        ? { percent: Number(typed) }
        : { amountCents: parseAmount(typed)! }),
      reason: this.reason().trim(),
    });
  }
}
