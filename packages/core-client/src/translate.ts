import {
  Injectable,
  InjectionToken,
  Pipe,
  inject,
  signal,
  type PipeTransform,
  type Provider,
} from '@angular/core';

/**
 * Translation abstraction (spec 11.5). Every user-visible text goes through a key with the module's id
 * as prefix (`settings.title`). Modules keep their English texts in `i18n/en.json` and register them
 * with `provideTranslations(en)` in their providers, so English works without anything else. The i18n
 * module loads other languages (`i18n/<lang>.json` of every module) and puts them over the English
 * texts with `use()`; a key the language does not have falls back to English, and a key without any
 * text is shown as it is.
 */

export type Translations = Readonly<Record<string, string>>;
export type TranslateParams = Readonly<Record<string, string | number>>;

export const TRANSLATIONS = new InjectionToken<Translations[]>('mcrs translations');

/** Registers English texts, for example `provideTranslations(en)` with the module's `i18n/en.json`. */
export function provideTranslations(texts: Translations): Provider {
  return { provide: TRANSLATIONS, useValue: texts, multi: true };
}

@Injectable({ providedIn: 'root' })
export class TranslateService {
  private readonly english: Translations = Object.assign(
    {},
    ...(inject(TRANSLATIONS, { optional: true }) ?? []),
  );
  private readonly texts = signal<Translations>({});

  /** The language shown, as a code such as `en` or `de`. */
  readonly language = signal('en');

  /**
   * Shows another language: `texts` are its texts of every module (keys it lacks stay English).
   * `use('en')` goes back to English only.
   */
  use(language: string, texts: Translations = {}): void {
    this.texts.set(language === 'en' ? {} : texts);
    this.language.set(language);
    if (typeof document !== 'undefined') document.documentElement.lang = language;
  }

  /** The text of a key with `{name}` placeholders filled in, or the key when there is no text. */
  t(key: string, params?: TranslateParams): string {
    const text = this.texts()[key] ?? this.english[key] ?? key;
    if (params === undefined) return text;
    return text.replace(/\{(\w+)\}/g, (match, name: string) =>
      Object.hasOwn(params, name) ? String(params[name]) : match,
    );
  }
}

/**
 * `{{ 'settings.title' | t }}` or `{{ 'demo.hello' | t: { name } }}` in templates. Not pure: it reads
 * the language (a signal), so the text changes when the language does, also in OnPush components.
 */
@Pipe({ name: 't', pure: false })
export class TranslatePipe implements PipeTransform {
  private readonly translate = inject(TranslateService);

  transform(key: string, params?: TranslateParams): string {
    return this.translate.t(key, params);
  }
}
