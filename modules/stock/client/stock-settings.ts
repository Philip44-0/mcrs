import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { GlobalSettings, TranslatePipe } from '@mcrs/core-client';

/**
 * The stock section on the settings page (global, admins): whether cancelled pieces go back into
 * the stock (`restockOnCancel`, spec 13.4). Saved at once.
 */
@Component({
  selector: 'mcrs-stock-settings',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="mcrs-stock-option">
      <input
        type="checkbox"
        name="restockOnCancel"
        [checked]="restock()"
        [disabled]="busy()"
        (change)="save($any($event.target))"
      />
      <span>{{ 'stock.restockOnCancel' | t }}</span>
    </label>
    <p class="mcrs-stock-hint">{{ 'stock.restockHint' | t }}</p>
    @if (notice(); as key) {
      <p class="mcrs-stock-notice" role="alert">{{ key | t }}</p>
    }
  `,
  styles: `
    .mcrs-stock-option {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
      font-weight: 600;
    }
    .mcrs-stock-option input {
      width: 1.25rem;
      height: 1.25rem;
    }
    .mcrs-stock-hint {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    .mcrs-stock-notice {
      margin: var(--mcrs-space-2) 0 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class StockSettingsSection implements OnInit {
  private readonly settings = inject(GlobalSettings);
  protected readonly restock = signal(true);
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    try {
      const answer = await this.settings.get('stock');
      this.restock.set(answer.values['restockOnCancel'] !== false);
    } catch {
      this.notice.set('stock.settingsFailed');
    }
  }

  protected async save(box: HTMLInputElement): Promise<void> {
    const restockOnCancel = box.checked;
    this.busy.set(true);
    this.notice.set(null);
    try {
      const answer = await this.settings.save('stock', { restockOnCancel });
      this.restock.set(answer.values['restockOnCancel'] !== false);
    } catch {
      // The signal still holds the old value, so the binding would not touch the box: turn it back.
      box.checked = !restockOnCancel;
      this.restock.set(!restockOnCancel);
      this.notice.set('stock.settingsFailed');
    } finally {
      this.busy.set(false);
    }
  }
}
