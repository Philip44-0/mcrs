import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import type { ConfirmOptions, DialogRef } from '@mcrs/shared';

/** The content of `confirm()`: the message and Cancel / confirm buttons. */
@Component({
  selector: 'mcrs-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    @if (options.message) {
      <p class="mcrs-dialog-message">{{ options.message }}</p>
    }
    <div class="mcrs-dialog-actions">
      <button type="button" (click)="ref.close(false)">
        {{ options.cancelLabel ?? ('dialogs.cancel' | t) }}
      </button>
      <button
        type="button"
        class="mcrs-dialog-primary"
        [class.mcrs-dialog-danger]="options.danger"
        (click)="ref.close(true)"
      >
        {{ options.confirmLabel ?? ('dialogs.ok' | t) }}
      </button>
    </div>
  `,
})
export class ConfirmDialog {
  protected readonly options = inject(DIALOG_DATA) as ConfirmOptions;
  protected readonly ref = inject(DIALOG_REF) as DialogRef<boolean>;
}
