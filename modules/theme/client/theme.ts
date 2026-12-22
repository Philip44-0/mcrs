import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DeviceSettings, TranslatePipe } from '@mcrs/core-client';

/** `system` follows the device (prefers-color-scheme); `light` and `dark` override it. */
export type ThemeMode = 'system' | 'light' | 'dark';

const MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

/**
 * The appearance chosen by the person (spec 11.4): kept in the device settings of the module `theme`
 * (`mcrs.settings.theme`, `{ mode }`, and saved per user on the server, #237) and applied as `data-theme` on `<html>`, which the design tokens
 * read. The module's boot script (`client/boot.js`, in `/boot.js`) applies the saved choice before
 * the app starts.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly settings = inject(DeviceSettings);
  private readonly document = inject(DOCUMENT);
  readonly mode = signal<ThemeMode>(this.saved());

  constructor() {
    // The copy of this device is replaced when the person logs in, or changes it on another phone (#237).
    this.settings.changes.pipe(takeUntilDestroyed()).subscribe((id) => {
      if (id !== 'theme') return;
      const saved = this.saved();
      if (saved === this.mode()) return;
      this.mode.set(saved);
      this.apply();
    });
  }

  /** Applies the saved choice (also when the boot script did not run). */
  apply(): void {
    const mode = this.mode();
    const html = this.document.documentElement;
    if (mode === 'system') html.removeAttribute('data-theme');
    else html.setAttribute('data-theme', mode);
  }

  /** Chooses an appearance: applied at once and kept on this device. */
  choose(mode: ThemeMode): void {
    this.mode.set(mode);
    this.apply();
    this.settings.set('theme', { mode });
  }

  private saved(): ThemeMode {
    const mode = this.settings.get<{ mode?: unknown }>('theme')?.mode;
    return MODES.includes(mode as ThemeMode) ? (mode as ThemeMode) : 'system';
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
