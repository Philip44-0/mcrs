import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { GlobalSettings, TranslatePipe } from '@mcrs/core-client';

/**
 * The section "Daily special" on the settings page (scope `global`, admins). The values are the
 * module's global settings: the server checks them against `configSchema` in module.json.
 */
@Component({
  selector: 'mcrs-daily-special-settings',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="mcrs-daily-special-form" (submit)="$event.preventDefault(); save()">
      <label>
        <span>{{ 'daily-special.dish' | t }}</span>
        <input
          name="dish"
          maxlength="80"
          [value]="dish()"
          (input)="dish.set($any($event.target).value)"
        />
      </label>
      <label>
        <span>{{ 'daily-special.price' | t }}</span>
        <input
          name="price"
          inputmode="decimal"
          [value]="price()"
          (input)="price.set($any($event.target).value)"
        />
      </label>
      @if (notice(); as key) {
        <p class="mcrs-daily-special-notice" role="status">{{ key | t }}</p>
      }
      <button type="submit">{{ 'daily-special.save' | t }}</button>
    </form>
  `,
  styles: `
    .mcrs-daily-special-form {
      display: grid;
      gap: var(--mcrs-space-2);
    }
    label {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 600;
    }
    input {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-daily-special-notice {
      margin: 0;
      color: var(--mcrs-color-muted);
    }
    button {
      justify-self: start;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 0;
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font: inherit;
      font-weight: 600;
    }
  `,
})
export class SpecialSettings implements OnInit {
  private readonly settings = inject(GlobalSettings);
  protected readonly dish = signal('');
  /** The price as typed, for example "12.90" or "12,90"; empty for none. */
  protected readonly price = signal('');
  protected readonly notice = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    const answer = await this.settings.get('daily-special').catch(() => null);
    if (answer === null) return;
    this.dish.set(String(answer.values['dish'] ?? ''));
    const cents = Number(answer.values['priceCents'] ?? 0);
    this.price.set(cents > 0 ? (cents / 100).toFixed(2) : '');
  }

  protected async save(): Promise<void> {
    const text = this.price().trim().replace(',', '.');
    const cents = text === '' ? 0 : Math.round(Number(text) * 100);
    if (!Number.isFinite(cents) || cents < 0) {
      this.notice.set('daily-special.badPrice');
      return;
    }
    try {
      await this.settings.save('daily-special', { dish: this.dish().trim(), priceCents: cents });
      this.notice.set('daily-special.saved');
    } catch {
      this.notice.set('daily-special.saveFailed');
    }
  }
}
