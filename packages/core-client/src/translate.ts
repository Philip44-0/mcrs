import {
  Injectable,
  InjectionToken,
  Pipe,
  inject,
  type PipeTransform,
  type Provider,
} from '@angular/core';

/**
 * Translation abstraction (spec 11.5). Every user-visible text goes through a key with the module's id
 * as prefix (`settings.title`). Modules register their English texts with `provideTranslations()` in
 * their providers. Without the i18n module (M08) the English text is used; the i18n module will
 * replace `TranslateService` and add other languages. A key without a text is shown as it is.
 */

export type Translations = Readonly<Record<string, string>>;
export type TranslateParams = Readonly<Record<string, string | number>>;

export const TRANSLATIONS = new InjectionToken<Translations[]>('mcrs translations');

/** Registers English texts, for example `provideTranslations({ 'settings.title': 'Settings' })`. */
export function provideTranslations(texts: Translations): Provider {
  return { provide: TRANSLATIONS, useValue: texts, multi: true };
}

@Injectable({ providedIn: 'root' })
export class TranslateService {
  private readonly texts: Translations = Object.assign(
    {},
    ...(inject(TRANSLATIONS, { optional: true }) ?? []),
  );

  /** The text of a key with `{name}` placeholders filled in, or the key when there is no text. */
  t(key: string, params?: TranslateParams): string {
    const text = this.texts[key] ?? key;
    if (params === undefined) return text;
    return text.replace(/\{(\w+)\}/g, (match, name: string) =>
      Object.hasOwn(params, name) ? String(params[name]) : match,
    );
  }
}

/** `{{ 'settings.title' | t }}` or `{{ 'demo.hello' | t: { name } }}` in templates. */
@Pipe({ name: 't' })
export class TranslatePipe implements PipeTransform {
  private readonly translate = inject(TranslateService);

  transform(key: string, params?: TranslateParams): string {
    return this.translate.t(key, params);
  }
}
