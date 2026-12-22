import { ChangeDetectionStrategy, Component, Injectable, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  CLIENT_MODULES,
  DeviceSettings,
  TranslatePipe,
  TranslateService,
  type Translations,
} from '@mcrs/core-client';
import languages from '../languages.json';

/** The languages there are texts for: code → name in that language (`languages.json`). */
export const LANGUAGES: Readonly<Record<string, string>> = languages;

/** Where the build serves the texts of a module: `i18n/<module>/<language>.json`. */
export const textsUrl = (moduleId: string, language: string): string =>
  `i18n/${encodeURIComponent(moduleId)}/${encodeURIComponent(language)}.json`;

/** How the files are fetched; tests give a fake. */
export const fetchTexts = {
  load: async (url: string): Promise<Translations | null> => {
    const response = await fetch(url);
    return response.ok ? ((await response.json()) as Translations) : null;
  },
};

/** How long the app waits for a language when it starts before it shows English. */
const START_WAIT_MS = 3000;

/**
 * The language of this device (spec 11.5). English is built in; for another language the texts of
 * every installed module are loaded (its `i18n/<language>.json`, served as
 * `i18n/<module>/<language>.json`; a module without such a file stays English) and put over the
 * English ones. The choice is kept in the device settings of `i18n` (`mcrs.settings.i18n`,
 * `{ language }`).
 */
@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly translate = inject(TranslateService);
  private readonly settings = inject(DeviceSettings);
  private readonly modules = inject(CLIENT_MODULES, { optional: true }) ?? [];
  readonly language = signal('en');
  readonly loading = signal(false);

  constructor() {
    // The copy of this device is replaced when the person logs in, or changes it on another phone
    // (#237): the language follows it, and no copy means English.
    this.settings.changes.pipe(takeUntilDestroyed()).subscribe((id) => {
      if (id !== 'i18n') return;
      const saved = this.settings.get<{ language?: unknown }>('i18n')?.language;
      const wanted = typeof saved === 'string' && saved in LANGUAGES ? saved : 'en';
      if (wanted !== this.language()) void this.show(wanted);
    });
  }

  /** Shows the saved language when the app starts (English after a short wait at most). */
  async start(): Promise<void> {
    const saved = this.settings.get<{ language?: unknown }>('i18n')?.language;
    if (typeof saved !== 'string' || saved === 'en' || !(saved in LANGUAGES)) return;
    await Promise.race([
      this.show(saved),
      new Promise<void>((resolve) => setTimeout(resolve, START_WAIT_MS)),
    ]);
  }

  /** Chooses a language for this device: loaded, shown and kept. */
  async choose(language: string): Promise<void> {
    if (!(language in LANGUAGES)) return;
    await this.show(language);
    this.settings.set('i18n', { language });
  }

  private async show(language: string): Promise<void> {
    if (language === 'en') {
      this.translate.use('en');
      this.language.set('en');
      return;
    }
    this.loading.set(true);
    try {
      const files = await Promise.all(
        ['_core', ...this.modules.map((module) => module.id)].map((id) =>
          fetchTexts.load(textsUrl(id, language)).catch(() => null),
        ),
      );
      this.translate.use(language, Object.assign({}, ...files.filter((f) => f !== null)));
      this.language.set(language);
    } finally {
      this.loading.set(false);
    }
  }
}

/** The settings section "Language": one button per language, in its own name. */
@Component({
  selector: 'mcrs-i18n-section',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-i18n-choices" role="radiogroup" [attr.aria-label]="'i18n.title' | t">
      @for (entry of languages; track entry.code) {
        <button
          type="button"
          role="radio"
          class="mcrs-i18n-choice"
          [attr.lang]="entry.code"
          [attr.aria-checked]="service.language() === entry.code"
          [disabled]="service.loading()"
          (click)="service.choose(entry.code)"
        >
          {{ entry.name }}
        </button>
      }
    </div>
  `,
  styles: `
    .mcrs-i18n-choices {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
      gap: var(--mcrs-space-2);
    }
    .mcrs-i18n-choice {
      padding: var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
    }
    .mcrs-i18n-choice[aria-checked='true'] {
      border: 2px solid var(--mcrs-color-accent);
      font-weight: 600;
    }
  `,
})
export class LanguageSection {
  protected readonly service = inject(LanguageService);
  protected readonly languages = Object.entries(LANGUAGES).map(([code, name]) => ({ code, name }));
}
