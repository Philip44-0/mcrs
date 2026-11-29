import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import type { DialogRef } from '@mcrs/shared';
import { CATALOG_FORM_STYLES } from './styles';

/**
 * Asks for the name of a category or sub-category: a new one, or a new name (`data.name` is the
 * current one). Closes with `{ name }`.
 */
@Component({
  selector: 'mcrs-catalog-name-dialog',
  imports: [ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: CATALOG_FORM_STYLES,
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      <label>
        {{ 'catalog.name' | t }}
        <input formControlName="name" autocomplete="off" enterkeyhint="done" />
      </label>
      @if (error()) {
        <p class="mcrs-catalog-error" role="alert">{{ 'catalog.nameRequired' | t }}</p>
      }
      <button type="submit">{{ (current ? 'catalog.save' : 'catalog.create') | t }}</button>
    </form>
  `,
})
export class NameDialog {
  private readonly ref = inject(DIALOG_REF) as DialogRef<{ name: string }>;
  protected readonly error = signal(false);
  protected readonly current =
    (inject(DIALOG_DATA, { optional: true }) as { name?: string } | null)?.name ?? null;
  protected readonly form = inject(NonNullableFormBuilder).group({ name: [this.current ?? ''] });

  save(): void {
    const name = this.form.getRawValue().name.trim();
    if (name === '') return this.error.set(true);
    this.ref.close({ name });
  }
}
