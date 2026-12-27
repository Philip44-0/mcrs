import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  DeviceSettings,
  TranslatePipe,
  TranslateService,
  provideClientModules,
  provideTranslations,
  type ClientModule,
  type Translations,
} from '@mcrs/core-client';
import i18n from './index';
import { LanguageSection, LanguageService, fetchTexts, textsUrl } from './language';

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
    requested.length = 0;
    fetchTexts.load = async (url) => {
      requested.push(url);
      return files[url] ?? null;
    };
  });
  afterEach(() => {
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
      [
        textsUrl('_core', 'de'),
        textsUrl('demo', 'de'),
        textsUrl('i18n', 'de'),
        textsUrl('quiet', 'de'),
      ].sort(),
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

  it('follows a copy that replaces the choice, and goes back to English when it is removed (#237)', async () => {
    const { page, text, service } = start();
    const device = TestBed.inject(DeviceSettings);

    device.set('i18n', { language: 'de' });
    await new Promise((resolve) => setTimeout(resolve));
    page.detectChanges();
    expect(service.language()).toBe('de');
    expect(text()).toBe('Hallo Ana');

    device.remove('i18n');
    await new Promise((resolve) => setTimeout(resolve));
    page.detectChanges();
    expect(service.language()).toBe('en');
    expect(text()).toBe('Hello Ana');
  });

  it('does not load the texts again for the choice it just made itself (#237)', async () => {
    const { service } = start();

    await service.choose('de');
    await new Promise((resolve) => setTimeout(resolve));

    expect(requested.filter((url) => url === textsUrl('demo', 'de'))).toHaveLength(1);
  });

  it('is a personal setting: the section follows the person (#237)', () => {
    const entries = i18n.providers!.flat(Infinity as 1) as Array<{
      useValue?: { id?: string; scope?: string };
    }>;
    expect(entries.find((p) => p.useValue?.id === 'i18n.language')?.useValue?.scope).toBe('user');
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

  describe('the admin default of the language (#245)', () => {
    const set = (values: object) =>
      localStorage.setItem('mcrs.defaults', JSON.stringify({ i18n: values }));
    const shown = async (choice?: string) => {
      if (choice) localStorage.setItem('mcrs.settings.i18n', JSON.stringify({ language: choice }));
      const { service } = start();
      await service.start();
      return service.language();
    };

    it('is shown on a phone that chose nothing', async () => {
      set({ defaultLanguage: 'de' });
      expect(await shown()).toBe('de');
    });

    it('gives way to the choice of the phone while choosing is allowed', async () => {
      set({ defaultLanguage: 'de' });
      expect(await shown('en')).toBe('en');
    });

    it('wins over the choice when choosing is not allowed', async () => {
      set({ defaultLanguage: 'de', allowChoice: false });
      expect(await shown('en')).toBe('de');
    });

    it('is English when there are no texts for it', async () => {
      set({ defaultLanguage: 'xx' });
      expect(await shown()).toBe('en');
    });
  });
});
