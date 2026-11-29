import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FORM_FIELD_HOST, TranslatePipe, type FormFieldHost } from '@mcrs/core-client';
import { MAX_STOCK, type CatalogItem, type StockLevel } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** The field's text as a quantity: null for blank (unlimited), a number, or undefined when invalid. */
export function parseQuantityText(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d+$/.test(trimmed)) return undefined;
  const quantity = Number(trimmed);
  return quantity <= MAX_STOCK ? quantity : undefined;
}

/**
 * The remaining quantity in the item form (slot `catalog.item.form.field`, spec 11.2 and 13.4). The
 * catalog knows nothing about it: the field reads the level of the item being edited, checks the
 * input before the form saves, and saves the level after the form saved the item
 * (`PUT /api/stock/levels/:itemId`). Blank means unlimited.
 */
@Component({
  selector: 'mcrs-stock-quantity-field',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="mcrs-stock-field">
      {{ 'stock.quantity' | t }}
      <input
        class="mcrs-stock-quantity"
        inputmode="numeric"
        autocomplete="off"
        [placeholder]="'stock.unlimited' | t"
        [value]="text()"
        [disabled]="loading()"
        (input)="text.set($any($event.target).value)"
      />
      <span class="mcrs-stock-hint">{{ 'stock.quantityHint' | t }}</span>
    </label>
  `,
  styles: `
    .mcrs-stock-field {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 500;
    }
    input {
      width: 100%;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font-size: max(16px, var(--mcrs-font-size-base));
    }
    .mcrs-stock-hint {
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
      font-weight: 400;
    }
  `,
})
export class QuantityField {
  private readonly host = inject(FORM_FIELD_HOST) as FormFieldHost<CatalogItem>;
  private readonly http = inject(HttpClient);
  protected readonly text = signal('');
  protected readonly loading = signal(false);
  /** The quantity the item had when the form opened (null: unlimited). */
  private loaded: number | null = null;

  constructor() {
    const item = this.host.record();
    if (item !== null) void this.load(item.id);
    this.host.onValidate(() =>
      parseQuantityText(this.text()) === undefined ? 'stock.quantityInvalid' : null,
    );
    this.host.onSave(async (saved) => {
      const quantity = parseQuantityText(this.text());
      if (quantity === undefined) return; // stopped by the validation already
      // Nothing to do when nothing changed (a new item without a quantity is unlimited anyway).
      if (quantity === this.loaded) return;
      await firstValueFrom(
        this.http.put(`/api/stock/levels/${encodeURIComponent(saved.id)}`, { quantity }),
      );
      this.loaded = quantity;
    });
  }

  private async load(itemId: string): Promise<void> {
    this.loading.set(true);
    try {
      const { level } = await firstValueFrom(
        this.http.get<{ level: StockLevel }>(`/api/stock/levels/${encodeURIComponent(itemId)}`),
      );
      this.loaded = level.quantity;
      this.text.set(level.quantity === null ? '' : String(level.quantity));
    } catch {
      // Not loaded: the field stays empty. Left empty, saving keeps the level as it is (it equals
      // `loaded`, null); a number typed in is saved.
    } finally {
      this.loading.set(false);
    }
  }
}
