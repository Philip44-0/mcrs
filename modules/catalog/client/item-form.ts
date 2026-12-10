import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import {
  DIALOG_DATA,
  DIALOG_REF,
  FORM_FIELD_HOST,
  FormFields,
  SlotOutlet,
  TranslatePipe,
  TranslateService,
} from '@mcrs/core-client';
import type { CatalogItem, DialogRef } from '@mcrs/shared';
import { CatalogApi } from './catalog-api';
import { formatPrice, parsePrice } from './price';
import { CATALOG_FORM_STYLES } from './styles';

/**
 * What the item form is opened with: the sub-category, and the item when it is edited. For a new
 * choice also its item and how its name starts.
 */
export interface ItemFormData {
  categoryId: string;
  item?: CatalogItem;
  parentId?: string;
  name?: string;
  /** For a choice: the price of its item (null: it has none); an empty price then means this one. */
  parentPriceCents?: number | null;
}

/** Server error codes and the translation key shown at a field. */
const FIELD_ERRORS: Record<string, { field: 'name' | 'price'; key: string }> = {
  'catalog.invalidName': { field: 'name', key: 'catalog.nameInvalid' },
  'catalog.invalidPrice': { field: 'price', key: 'catalog.priceInvalid' },
};

const MAX_NAME = 100;

/**
 * The item form (spec 13.1), for a new item and for editing one. The name is required; the price is
 * optional (empty is no price, 0 is free; a choice without a price uses the price of its item). It is typed with up to two decimals and stored as cents. Other modules add fields through the
 * slot `catalog.item.form.field`: they get a FormFieldHost (`FORM_FIELD_HOST`) to see the item, to stop
 * the save with a message and to save their own data after the item was saved. Messages are
 * translation keys. Closes with the saved item.
 */
@Component({
  selector: 'mcrs-catalog-item-form',
  imports: [ReactiveFormsModule, SlotOutlet, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: FormFields,
      useFactory: () =>
        new FormFields<CatalogItem>((inject(DIALOG_DATA) as ItemFormData).item ?? null),
    },
    { provide: FORM_FIELD_HOST, useExisting: FormFields },
  ],
  styles: CATALOG_FORM_STYLES,
  template: `
    <form [formGroup]="form" (ngSubmit)="save()" novalidate>
      <label>
        {{ 'catalog.name' | t }}
        <input
          formControlName="name"
          autocomplete="off"
          enterkeyhint="next"
          [attr.aria-invalid]="nameError() !== null"
          aria-describedby="mcrs-item-name-error"
        />
        @if (nameError(); as key) {
          <span id="mcrs-item-name-error" class="mcrs-catalog-field-error">{{ key | t }}</span>
        }
      </label>
      <label>
        {{ 'catalog.price' | t }}
        <input
          formControlName="price"
          inputmode="decimal"
          autocomplete="off"
          enterkeyhint="done"
          [attr.aria-invalid]="priceError() !== null"
          aria-describedby="mcrs-item-price-error"
        />
        @if (priceError(); as key) {
          <span id="mcrs-item-price-error" class="mcrs-catalog-field-error">{{ key | t }}</span>
        }
        <span class="mcrs-catalog-hint">{{ priceHint() }}</span>
      </label>

      <!-- A choice has a slot of its own: most fields belong to its item (its quantity). -->
      @if (!choice) {
        <mcrs-slot class="mcrs-catalog-fields" name="catalog.item.form.field" />
      } @else {
        <mcrs-slot class="mcrs-catalog-fields" name="catalog.choice.form.field" />
      }

      @if (formError(); as key) {
        <p class="mcrs-catalog-error" role="alert">{{ key | t }}</p>
      }
      <button type="submit" [disabled]="busy()">
        {{ (saved === null ? 'catalog.create' : 'catalog.save') | t }}
      </button>
    </form>
  `,
})
export class ItemForm {
  private readonly data = inject(DIALOG_DATA) as ItemFormData;
  private readonly ref = inject(DIALOG_REF) as DialogRef<CatalogItem>;
  private readonly api = inject(CatalogApi);
  private readonly translate = inject(TranslateService);
  private readonly fields = inject(FormFields) as FormFields<CatalogItem>;

  /** The item as the server has it: the edited one, or the new one once it was created. */
  protected saved: CatalogItem | null = this.data.item ?? null;

  protected readonly choice = !!(this.data.parentId ?? this.data.item?.parentId);

  protected readonly nameError = signal<string | null>(null);
  protected readonly priceError = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);
  protected readonly busy = signal(false);

  /** What an empty price means, said under the field. */
  protected priceHint(): string {
    if (!this.choice) return this.translate.t('catalog.price.optional');
    const parent = this.data.parentPriceCents;
    return parent === undefined || parent === null
      ? this.translate.t('catalog.price.noItemPrice')
      : this.translate.t('catalog.price.itemHint', { price: formatPrice(parent) });
  }

  protected readonly form = inject(NonNullableFormBuilder).group({
    name: [this.data.item?.name ?? this.data.name ?? ''],
    price: [this.data.item?.priceCents == null ? '' : formatPrice(this.data.item.priceCents)],
  });

  async save(): Promise<void> {
    const { name: typed, price } = this.form.getRawValue();
    const name = typed.trim();
    // Empty is no price; anything else has to be a price.
    const priceCents = price.trim() === '' ? null : parsePrice(price);
    const priceWrong = price.trim() !== '' && priceCents === null;
    this.nameError.set(
      name === ''
        ? 'catalog.nameRequired'
        : [...name].length > MAX_NAME
          ? 'catalog.nameInvalid'
          : null,
    );
    this.priceError.set(priceWrong ? 'catalog.priceInvalid' : null);
    this.formError.set(this.fields.validate());
    if (this.nameError() || this.priceError() || this.formError()) return;

    this.busy.set(true);
    try {
      let item: CatalogItem;
      try {
        item =
          this.saved === null
            ? await this.api.createItem(this.data.categoryId, name, priceCents, this.data.parentId)
            : await this.api.updateItem(this.saved.id, this.changes(this.saved, name, priceCents));
      } catch (failure) {
        this.showServerError(failure);
        return;
      }
      this.saved = item;
      try {
        await this.fields.save(item);
      } catch {
        this.formError.set('catalog.fieldsFailed');
        return;
      }
      this.ref.close(item);
    } finally {
      this.busy.set(false);
    }
  }

  /** Only what changed. */
  private changes(item: CatalogItem, name: string, priceCents: number | null) {
    return {
      ...(name !== item.name ? { name } : {}),
      ...(priceCents !== item.priceCents ? { priceCents } : {}),
      ifRev: item.rev,
    };
  }

  private showServerError(failure: unknown): void {
    const code =
      failure instanceof HttpErrorResponse
        ? (failure.error as { error?: { code?: string } } | null)?.error?.code
        : undefined;
    const known = code === undefined ? undefined : FIELD_ERRORS[code];
    if (known?.field === 'name') this.nameError.set(known.key);
    else if (known?.field === 'price') this.priceError.set(known.key);
    else if (code === 'catalog.conflict') this.formError.set('catalog.conflictInForm');
    else this.formError.set('catalog.saveFailed');
  }
}
