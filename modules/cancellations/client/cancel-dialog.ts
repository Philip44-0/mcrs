import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe, TranslateService } from '@mcrs/core-client';
import { MAX_CANCEL_REASON, type DialogRef } from '@mcrs/shared';

export interface CancelDialogData {
  name: string;
  /** How many pieces the row has. */
  qty: number;
  /** Free text is switched off. */
  onlyQuickReasons?: boolean;
  /** The admin's list; null or absent: the four translated reasons. */
  quickReasons?: string[] | null;
}

export interface CancelDialogResult {
  qty: number;
  reason: string;
}

/** The quick reasons (translation keys) while the admin saved no list of their own. */
export const QUICK_REASONS = [
  'cancellations.reason.wrongItem',
  'cancellations.reason.wrongTable',
  'cancellations.reason.changedMind',
  'cancellations.reason.complaint',
] as const;

/**
 * Asks how many pieces to cancel and why (spec 13.7). Closes with `{ qty, reason }`; dismissing it
 * cancels nothing.
 */
@Component({
  selector: 'mcrs-cancel-dialog',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form (submit)="$event.preventDefault(); confirm()">
      @if (data.qty > 1) {
        <div class="mcrs-cancel-qty">
          <span>{{ 'cancellations.howMany' | t }}</span>
          <div class="mcrs-cancel-stepper">
            <button
              type="button"
              [attr.aria-label]="'cancellations.less' | t"
              [disabled]="qty() <= 1"
              (click)="qty.set(qty() - 1)"
            >
              −
            </button>
            <output class="mcrs-cancel-count">{{ qty() }}</output>
            <button
              type="button"
              [attr.aria-label]="'cancellations.more' | t"
              [disabled]="qty() >= data.qty"
              (click)="qty.set(qty() + 1)"
            >
              +
            </button>
          </div>
        </div>
      }
      @if (data.onlyQuickReasons) {
        <span class="mcrs-cancel-why">{{ 'cancellations.why' | t }}</span>
      } @else {
        <label class="mcrs-cancel-reason">
          {{ 'cancellations.why' | t }}
          <input
            name="reason"
            autocomplete="off"
            enterkeyhint="done"
            [attr.maxlength]="max"
            [value]="reason()"
            (input)="reason.set($any($event.target).value)"
          />
        </label>
      }
      <div class="mcrs-cancel-quick">
        @for (text of quick; track $index) {
          <button
            type="button"
            class="mcrs-cancel-chip"
            [attr.aria-pressed]="reason() === text"
            (click)="reason.set(text)"
          >
            {{ text }}
          </button>
        }
      </div>
      <button type="submit" class="mcrs-cancel-confirm" [disabled]="!ready()">
        {{ 'cancellations.confirm' | t: { count: qty() } }}
      </button>
    </form>
  `,
  styles: `
    form {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    .mcrs-cancel-qty {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--mcrs-space-2);
      font-weight: 500;
    }
    .mcrs-cancel-stepper {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
    }
    .mcrs-cancel-stepper button {
      min-width: var(--mcrs-tap-target);
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: 1.25rem;
    }
    .mcrs-cancel-count {
      min-width: 2rem;
      text-align: center;
      font-weight: 700;
    }
    .mcrs-cancel-reason {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 500;
    }
    .mcrs-cancel-reason input {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: max(16px, var(--mcrs-font-size-base));
    }
    .mcrs-cancel-quick {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-2);
    }
    .mcrs-cancel-chip {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-cancel-chip[aria-pressed='true'] {
      border-color: var(--mcrs-color-accent);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
    }
    .mcrs-cancel-why {
      font-weight: 500;
    }
    .mcrs-cancel-confirm {
      width: 100%;
      min-height: var(--mcrs-tap-target);
      border: 0;
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-danger);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-cancel-confirm:disabled {
      opacity: 0.5;
    }
  `,
})
export class CancelDialog {
  private readonly ref = inject(DIALOG_REF) as DialogRef<CancelDialogResult>;
  protected readonly data = inject(DIALOG_DATA) as CancelDialogData;
  protected readonly max = MAX_CANCEL_REASON;
  protected readonly qty = signal(1);
  protected readonly reason = signal('');
  protected readonly ready = computed(() => this.reason().trim() !== '');
  private readonly translate = inject(TranslateService);
  protected readonly quick: string[] =
    this.data.quickReasons ?? QUICK_REASONS.map((key) => this.translate.t(key));

  confirm(): void {
    if (!this.ready()) return;
    this.ref.close({ qty: this.qty(), reason: this.reason().trim() });
  }
}
