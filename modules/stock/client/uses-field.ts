import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FORM_FIELD_HOST, TranslatePipe, type FormFieldHost } from '@mcrs/core-client';
import type { CatalogItem } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

interface Target {
  id: string;
  name: string;
}

/**
 * "Also uses" in the form of an item or a choice (spec 13.4): ordering a piece takes one of the
 * chosen item too, for example chips as a side. Shown only when some item has a remaining quantity.
 * Saved after the form saved the item (`PUT /api/stock/uses/:itemId`), only when it changed.
 */
@Component({
  selector: 'mcrs-stock-uses-field',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (options().length > 0) {
      <label class="mcrs-stock-uses">
        {{ 'stock.uses' | t }}
        <select (change)="selected.set($any($event.target).value)">
          <option value="" [selected]="selected() === ''">{{ 'stock.usesNothing' | t }}</option>
          @for (target of options(); track target.id) {
            <option [value]="target.id" [selected]="selected() === target.id">
              {{ target.name }}
            </option>
          }
        </select>
        <span class="mcrs-stock-hint">{{ 'stock.usesHint' | t }}</span>
      </label>
    }
  `,
  styles: `
    .mcrs-stock-uses {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 500;
    }
    select {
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
export class UsesField {
  private readonly host = inject(FORM_FIELD_HOST) as FormFieldHost<CatalogItem>;
  private readonly http = inject(HttpClient);
  private readonly targets = signal<Target[]>([]);
  protected readonly selected = signal('');
  /** What the item used when the form opened ('' for nothing). */
  private loaded = '';

  /** Neither the item itself nor, for a choice, its item (that is counted already). */
  protected readonly options = computed(() => {
    const item = this.host.record();
    return this.targets().filter((t) => t.id !== item?.id && t.id !== item?.parentId);
  });

  constructor() {
    void this.load(this.host.record()?.id);
    this.host.onSave(async (saved) => {
      const usesId = this.selected();
      if (usesId === this.loaded) return;
      await firstValueFrom(
        this.http.put(`/api/stock/uses/${encodeURIComponent(saved.id)}`, {
          usesId: usesId || null,
        }),
      );
      this.loaded = usesId;
    });
  }

  private async load(itemId: string | undefined): Promise<void> {
    try {
      const { targets } = await firstValueFrom(
        this.http.get<{ targets: Target[] }>('/api/stock/targets'),
      );
      if (itemId !== undefined) {
        const { usesId } = await firstValueFrom(
          this.http.get<{ usesId: string | null }>(`/api/stock/uses/${encodeURIComponent(itemId)}`),
        );
        this.loaded = usesId ?? '';
        this.selected.set(this.loaded);
      }
      this.targets.set(targets);
    } catch {
      // Not loaded: no field, and saving leaves the setting as it is.
    }
  }
}
