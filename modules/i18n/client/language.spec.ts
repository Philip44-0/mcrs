import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  TranslatePipe,
  TranslateService,
  provideClientModules,
  provideTranslations,
  type ClientModule,
  type Translations,
} from '@mcrs/core-client';
import i18n from './index';
import { LANGUAGES, LanguageSection, LanguageService, fetchTexts, textsUrl } from './language';

/** A page of another module whose text changes with the language, in an OnPush-like way. */
@Component({
  imports: [TranslatePipe],
  template: `<p class="greeting">{{ 'demo.hello' | t: { name: 'Ana' } }}</p>`,
})
class Greeting {}

const demo: ClientModule = {
  id: 'demo',
  providers: [provideTranslations({ 'demo.hello': 'Hello {name}', 'demo.bye': 'Bye' })],
};
const quiet: ClientModule = { id: 'quiet' }; // has no German file

/** German files as the build would serve them. */
const files: Record<string, Translations> = {
  [textsUrl('demo', 'de')]: { 'demo.hello': 'Hallo {name}' }, // 'demo.bye' is missing
  [textsUrl('i18n', 'de')]: { 'i18n.title': 'Sprache' },
};

describe('the i18n module', () => {
  const realLoad = fetchTexts.load;
  const requested: string[] = [];

  beforeEach(() => {
    (LANGUAGES as Record<string, string>)['de'] = 'Deutsch'; // until #63 adds German
    requested.length = 0;
    fetchTexts.load = async (url) => {
      requested.push(url);
      return files[url] ?? null;
    };
  });
  afterEach(() => {
    delete (LANGUAGES as Record<string, string>)['de'];
    fetchTexts.load = realLoad;
    localStorage.clear();
    document.documentElement.removeAttribute('lang');
  });

  function start() {
    TestBed.configureTestingModule({ providers: [provideClientModules([demo, quiet, i18n])] });
    const page = TestBed.createComponent(Greeting); // runs the app initializers
    page.detectChanges();
    return {
      page,
      text: () => (page.nativeElement as HTMLElement).textContent!.trim(),
      service: TestBed.inject(LanguageService),
      translate: TestBed.inject(TranslateService),
    };
  }

  it('is English by default, without loading anything', () => {
    const { text, translate } = start();

    expect(text()).toBe('Hello Ana');
    expect(translate.language()).toBe('en');
    expect(requested).toEqual([]);
  });

  it('loads the texts of every installed module, shows them at once and keeps the choice', async () => {
    const { page, text, service, translate } = start();

    await service.choose('de');
    page.detectChanges();

    expect(requested.sort()).toEqual(
      [textsUrl('demo', 'de'), textsUrl('i18n', 'de'), textsUrl('quiet', 'de')].sort(),
    );
    expect(text()).toBe('Hallo Ana');
    expect(translate.t('demo.bye')).toBe('Bye'); // missing in German: English
    expect(translate.t('i18n.title')).toBe('Sprache');
    expect(document.documentElement.lang).toBe('de');
    expect(JSON.parse(localStorage.getItem('mcrs.settings.i18n')!)).toEqual({ language: 'de' });

    await service.choose('en');
    page.detectChanges();
    expect(text()).toBe('Hello Ana');
  });

  it('shows the saved language when the app starts', async () => {
    localStorage.setItem('mcrs.settings.i18n', JSON.stringify({ language: 'de' }));

    const { page, text } = start();
    await TestBed.inject(LanguageService).start(); // what the initializer waits for
    page.detectChanges();

    expect(text()).toBe('Hallo Ana');
  });

  it('ignores an unknown saved language and files that cannot be loaded', async () => {
    localStorage.setItem('mcrs.settings.i18n', JSON.stringify({ language: 'xx' }));
    fetchTexts.load = async () => {
      throw new Error('offline');
    };

    const { text, service } = start();
    expect(text()).toBe('Hello Ana');

    await service.choose('de'); // every file fails: German without texts, so English everywhere
    expect(TestBed.inject(TranslateService).t('demo.hello', { name: 'Ana' })).toBe('Hello Ana');
    await service.choose('xx'); // not a language there is
    expect(service.language()).toBe('de');
  });

  it('offers the languages in their own names in the settings', () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([i18n])] });
    const section = TestBed.createComponent(LanguageSection);
    section.detectChanges();

    const choices = [...(section.nativeElement as HTMLElement).querySelectorAll('[role="radio"]')];
    expect(choices.map((c) => [c.textContent!.trim(), c.getAttribute('aria-checked')])).toEqual([
      ['English', 'true'],
      ['Deutsch', 'false'],
    ]);
  });
});
