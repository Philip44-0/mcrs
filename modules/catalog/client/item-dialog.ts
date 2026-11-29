import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import type { DialogRef } from '@mcrs/shared';
import { parsePrice } from './price';
import { CATALOG_FORM_STYLES } from './styles';

/**
 * Asks for the name and the price of a new item. Closes with `{ name, priceCents }`. The full item
 * form (fields of other modules, editing) comes with issue #38.
 */
@Component({
  selector: 'mcrs-catalog-item-dialog',
  imports: [ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: CATALOG_FORM_STYLES,
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      <label>
        {{ 'catalog.name' | t }}
        <input formControlName="name" autocomplete="off" enterkeyhint="next" />
      </label>
      <label>
        {{ 'catalog.price' | t }}
        <input formControlName="price" inputmode="decimal" autocomplete="off" enterkeyhint="done" />
      </label>
      @if (error(); as key) {
        <p class="mcrs-catalog-error" role="alert">{{ key | t }}</p>
      }
      <button type="submit">{{ 'catalog.create' | t }}</button>
    </form>
  `,
})
export class ItemDialog {
  private readonly ref = inject(DIALOG_REF) as DialogRef<{ name: string; priceCents: number }>;
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({ name: [''], price: [''] });

  save(): void {
    const { name, price } = this.form.getRawValue();
    if (name.trim() === '') return this.error.set('catalog.nameRequired');
    const priceCents = parsePrice(price);
    if (priceCents === null) return this.error.set('catalog.priceInvalid');
    this.ref.close({ name: name.trim(), priceCents });
  }
}
