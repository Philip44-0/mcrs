import {
  ChangeDetectionStrategy,
  Component,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AdminDefaults,
  CLIENT_MODULES,
  GlobalSettings,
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

  private readonly defaults = inject(AdminDefaults);

  constructor() {
    // The copy of this device is replaced when the person logs in, or changes it on another phone
    // (#237); the admin's default arrives, or changes (spec 11.5).
    this.settings.changes.pipe(takeUntilDestroyed()).subscribe((id) => {
      if (id === 'i18n') this.follow();
    });
    effect(() => {
      this.defaults.of('i18n');
      untracked(() => this.follow());
    });
  }

  /** The choice of the person while the admin allows one, else the admin's default, else English. */
  private wanted(): string {
    const saved = this.settings.get<{ language?: unknown }>('i18n')?.language;
    const choice = this.defaults.allowsChoice('i18n') ? saved : undefined;
    const language = choice ?? this.defaults.of('i18n')['defaultLanguage'];
    return typeof language === 'string' && language in LANGUAGES ? language : 'en';
  }

  private follow(): void {
    const wanted = this.wanted();
    if (wanted !== this.language()) void this.show(wanted);
  }

  /** Shows the language when the app starts (English after a short wait at most). */
  async start(): Promise<void> {
    await this.defaults.ensure();
    const wanted = this.wanted();
    if (wanted === 'en' || wanted === this.language()) return;
    await Promise.race([
      this.show(wanted),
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

/** The admin's section: the language of phones that did not choose, and whether they may. */
@Component({
  selector: 'mcrs-i18n-default-section',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="mcrs-i18n-field">
      {{ 'i18n.defaultLanguage' | t }}
      <select
        class="mcrs-i18n-default"
        (change)="save({ defaultLanguage: $any($event.target).value })"
      >
        @for (entry of languages; track entry.code) {
          <option [value]="entry.code" [selected]="entry.code === defaultLanguage()">
            {{ entry.name }}
          </option>
        }
      </select>
    </label>
    <label class="mcrs-i18n-check">
      <input
        type="checkbox"
        class="mcrs-i18n-allow"
        [checked]="allowChoice()"
        (change)="save({ allowChoice: $any($event.target).checked })"
      />
      {{ 'i18n.allowChoice' | t }}
    </label>
    @if (failed()) {
      <p class="mcrs-i18n-error" role="alert">{{ 'i18n.saveFailed' | t }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    .mcrs-i18n-field {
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
    .mcrs-i18n-check {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
    }
    .mcrs-i18n-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
  `,
})
export class LanguageDefaultSection {
  private readonly settings = inject(GlobalSettings);
  private readonly defaults = inject(AdminDefaults);
  protected readonly languages = Object.entries(LANGUAGES).map(([code, name]) => ({ code, name }));
  protected readonly failed = signal(false);
  protected readonly defaultLanguage = signal('en');
  protected readonly allowChoice = signal(true);

  constructor() {
    void this.settings.get('i18n').then(
      ({ values }) => this.show(values),
      () => this.failed.set(true),
    );
  }

  private show(values: Record<string, unknown>): void {
    const language = values['defaultLanguage'];
    this.defaultLanguage.set(typeof language === 'string' ? language : 'en');
    this.allowChoice.set(values['allowChoice'] !== false);
  }

  protected async save(change: { defaultLanguage?: string; allowChoice?: boolean }): Promise<void> {
    this.failed.set(false);
    try {
      const answer = await this.settings.save('i18n', {
        defaultLanguage: this.defaultLanguage(),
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
