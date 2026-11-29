import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import type { DialogRef } from '@mcrs/shared';

/** Asks for a table's label (empty for a new table, `data.label` to rename). Closes with `{ label }`. */
@Component({
  selector: 'mcrs-tables-label-dialog',
  imports: [ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      <label>
        {{ 'tables.label' | t }}
        <input
          formControlName="label"
          autocomplete="off"
          autocapitalize="characters"
          enterkeyhint="done"
        />
      </label>
      @if (error()) {
        <p class="mcrs-tables-error" role="alert">{{ 'tables.labelRequired' | t }}</p>
      }
      <button type="submit">{{ (current ? 'tables.save' : 'tables.create') | t }}</button>
    </form>
  `,
  styles: `
    form {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    label {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 500;
    }
    input {
      width: 100%;
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font-size: max(16px, var(--mcrs-font-size-base));
    }
    button {
      width: 100%;
      border: 1px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-weight: 600;
    }
    .mcrs-tables-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class LabelDialog {
  private readonly ref = inject(DIALOG_REF) as DialogRef<{ label: string }>;
  protected readonly current =
    (inject(DIALOG_DATA, { optional: true }) as { label?: string } | null)?.label ?? null;
  protected readonly error = signal(false);
  protected readonly form = inject(NonNullableFormBuilder).group({ label: [this.current ?? ''] });

  save(): void {
    const label = this.form.getRawValue().label.trim();
    if (label === '' || [...label].length > 20) return this.error.set(true);
    this.ref.close({ label });
  }
}
