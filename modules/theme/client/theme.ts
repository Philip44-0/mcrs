import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Injectable,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AdminDefaults, DeviceSettings, GlobalSettings, TranslatePipe } from '@mcrs/core-client';

/** `system` follows the device (prefers-color-scheme); `light` and `dark` override it. */
export type ThemeMode = 'system' | 'light' | 'dark';

const MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];
const isMode = (value: unknown): value is ThemeMode => MODES.includes(value as ThemeMode);

/**
 * The appearance chosen by the person (spec 11.4): kept in the device settings of the module `theme`
 * (`mcrs.settings.theme`, `{ mode }`, and saved per user on the server, #237) and applied as `data-theme` on `<html>`, which the design tokens
 * read. The module's boot script (`client/boot.js`, in `/boot.js`) applies the saved choice before
 * the app starts.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly settings = inject(DeviceSettings);
  private readonly defaults = inject(AdminDefaults);
  private readonly document = inject(DOCUMENT);
  private readonly choice = signal<ThemeMode | null>(this.saved());
  /** The choice of the person while the admin allows one, else the admin's default (spec 11.4). */
  readonly mode = computed<ThemeMode>(() => {
    const choice = this.defaults.allowsChoice('theme') ? this.choice() : null;
    const fallback = this.defaults.of('theme')['defaultMode'];
    return choice ?? (isMode(fallback) ? fallback : 'system');
  });

  constructor() {
    // The copy of this device is replaced when the person logs in, or changes it on another phone (#237).
    this.settings.changes.pipe(takeUntilDestroyed()).subscribe((id) => {
      if (id !== 'theme') return;
      this.choice.set(this.saved());
      this.apply();
    });
    // The admin's default arrives, or changes.
    effect(() => this.apply());
  }

  /** Applies what counts now (also when the boot script did not run). */
  apply(): void {
    const mode = this.mode();
    const html = this.document.documentElement;
    if (mode === 'system') html.removeAttribute('data-theme');
    else html.setAttribute('data-theme', mode);
  }

  /** Chooses an appearance: applied at once and kept on this device. */
  choose(mode: ThemeMode): void {
    this.choice.set(mode);
    this.apply();
    this.settings.set('theme', { mode });
  }

  private saved(): ThemeMode | null {
    const mode = this.settings.get<{ mode?: unknown }>('theme')?.mode;
    return isMode(mode) ? mode : null;
  }
}

/** The settings section "Appearance": like the device, light or dark (a radio group of big buttons). */
@Component({
  selector: 'mcrs-theme-section',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-theme-choices" role="radiogroup" [attr.aria-label]="'theme.title' | t">
      @for (mode of modes; track mode) {
        <button
          type="button"
          role="radio"
          class="mcrs-theme-choice"
          [attr.aria-checked]="theme.mode() === mode"
          (click)="theme.choose(mode)"
        >
          <span class="mcrs-theme-swatch" [attr.data-mode]="mode" aria-hidden="true"></span>
          {{ 'theme.' + mode | t }}
        </button>
      }
    </div>
  `,
  styles: `
    .mcrs-theme-choices {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: var(--mcrs-space-2);
    }
    .mcrs-theme-choice {
      display: grid;
      justify-items: center;
      gap: var(--mcrs-space-1);
      padding: var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-theme-choice[aria-checked='true'] {
      border: 2px solid var(--mcrs-color-accent);
      font-weight: 600;
    }
    .mcrs-theme-swatch {
      width: 2rem;
      height: 2rem;
      border: 1px solid var(--mcrs-color-border);
      border-radius: 50%;
    }
    /*
     * Pictures of the two palettes. They must look the same in either theme, so they are tokens of
     * this module (the page backgrounds of tokens.css), not the core's tokens.
     */
    :host {
      --theme-light-bg: #f6f7f9;
      --theme-dark-bg: #111418;
    }
    .mcrs-theme-swatch[data-mode='light'] {
      background: var(--theme-light-bg);
    }
    .mcrs-theme-swatch[data-mode='dark'] {
      background: var(--theme-dark-bg);
    }
    .mcrs-theme-swatch[data-mode='system'] {
      background: linear-gradient(135deg, var(--theme-light-bg) 50%, var(--theme-dark-bg) 50%);
    }
  `,
})
export class ThemeSection {
  protected readonly theme = inject(ThemeService);
  protected readonly modes = MODES;
}

/** The admin's section: the appearance of phones that did not choose, and whether they may. */
@Component({
  selector: 'mcrs-theme-default-section',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="mcrs-theme-field">
      {{ 'theme.defaultMode' | t }}
      <select
        class="mcrs-theme-default"
        (change)="save({ defaultMode: $any($event.target).value })"
      >
        @for (mode of modes; track mode) {
          <option [value]="mode" [selected]="mode === defaultMode()">
            {{ 'theme.' + mode | t }}
          </option>
        }
      </select>
    </label>
    <label class="mcrs-theme-check">
      <input
        type="checkbox"
        class="mcrs-theme-allow"
        [checked]="allowChoice()"
        (change)="save({ allowChoice: $any($event.target).checked })"
      />
      {{ 'theme.allowChoice' | t }}
    </label>
    @if (failed()) {
      <p class="mcrs-theme-error" role="alert">{{ 'theme.saveFailed' | t }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    .mcrs-theme-field {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 600;
    }
    select {
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-theme-check {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
    }
    .mcrs-theme-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class ThemeDefaultSection {
  private readonly settings = inject(GlobalSettings);
  private readonly defaults = inject(AdminDefaults);
  protected readonly modes = MODES;
  protected readonly failed = signal(false);
  protected readonly defaultMode = signal<ThemeMode>('system');
  protected readonly allowChoice = signal(true);

  constructor() {
    void this.settings.get('theme').then(
      ({ values }) => this.show(values),
      () => this.failed.set(true),
    );
  }

  private show(values: Record<string, unknown>): void {
    this.defaultMode.set(isMode(values['defaultMode']) ? values['defaultMode'] : 'system');
    this.allowChoice.set(values['allowChoice'] !== false);
  }

  protected async save(change: { defaultMode?: ThemeMode; allowChoice?: boolean }): Promise<void> {
    this.failed.set(false);
    try {
      const answer = await this.settings.save('theme', {
        defaultMode: this.defaultMode(),
        allowChoice: this.allowChoice(),
        ...change,
      });
      this.show(answer.values);
      await this.defaults.load();
    } catch {
      this.failed.set(true);
    }
  }
}
