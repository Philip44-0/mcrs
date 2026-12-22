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
import { CancelDialog, type CancelDialogData, type CancelDialogResult } from './cancel-dialog';
import { CancelSettings } from './cancel-settings';

/** Server error codes and the message shown for them. */
const MESSAGES: Record<string, string> = {
  'orders.billPaid': 'cancellations.error.paid',
  'orders.lineNotFound': 'cancellations.error.changed',
  'orders.cancelTooMany': 'cancellations.error.changed',
  'cancellations.tooLate': 'cancellations.error.tooLate',
  'cancellations.notAllowed': 'cancellations.error.notAllowed',
  'features.off': 'cancellations.error.notAllowed',
};

/**
 * The cancel action of a sent line (slot `bill.line.actions`, spec 13.7): asks how many pieces and
 * why, cancels them on the server and loads the bill again.
 */
@Component({
  selector: 'mcrs-cancel-button',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (error(); as key) {
      <span class="mcrs-cancel-error" role="alert">{{ key | t }}</span>
    }
    <!-- A discount is taken back with Remove (spec 13.11), not cancelled. -->
    @if (line.kind !== 'discount' && settings.available()) {
      <button
        type="button"
        class="mcrs-cancel-button"
        [attr.aria-label]="'cancellations.cancelLabel' | t: { name: line.name }"
        [disabled]="busy()"
        (click)="cancel()"
      >
        {{ 'cancellations.cancel' | t }}
      </button>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    .mcrs-cancel-button {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 0;
      background: transparent;
      color: var(--mcrs-color-danger);
      font: inherit;
      cursor: pointer;
    }
    .mcrs-cancel-error {
      align-self: center;
      color: var(--mcrs-color-danger);
      font-size: 0.875rem;
    }
  `,
})
export class CancelButton {
  private readonly http = inject(HttpClient);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly translate = inject(TranslateService);
  private readonly bill = inject(BILL_CONTEXT);
  protected readonly settings = inject(CancelSettings);
  protected readonly line = inject(BILL_LINE);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    void this.settings.ensure();
  }

  async cancel(): Promise<void> {
    this.error.set(null);
    const result = await this.dialogs.open<CancelDialogResult, CancelDialogData>(CancelDialog, {
      title: this.translate.t('cancellations.title', {
        qty: this.line.qty,
        name: this.line.name,
      }),
      size: 'small',
      data: {
        name: this.line.name,
        qty: this.line.qty,
        onlyQuickReasons: this.settings.config()?.onlyQuickReasons ?? false,
        quickReasons: this.settings.config()?.quickReasons ?? null,
      },
    }).closed;
    if (result === undefined) return;
    this.busy.set(true);
    try {
      await firstValueFrom(
        this.http.post('/api/cancellations', {
          lineIds: this.line.lineIds,
          qty: result.qty,
          reason: result.reason,
        }),
      );
      await this.bill.reload();
    } catch (failure) {
      const code =
        failure instanceof HttpErrorResponse
          ? (failure.error?.error?.code as string | undefined)
          : undefined;
      // No reload here: it would rebuild this row and the message with it. The message says what
      // happened; the bill shows the news when it is opened again.
      this.error.set(
        (code === undefined ? undefined : MESSAGES[code]) ?? 'cancellations.error.failed',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
