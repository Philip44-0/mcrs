import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslations, TranslatePipe, TranslateService } from './translate';

describe('translations', () => {
  it('give the English text of a key, from all modules', () => {
    TestBed.configureTestingModule({
      providers: [
        provideTranslations({ 'settings.title': 'Settings' }),
        provideTranslations({ 'auth.logout': 'Log out' }),
      ],
    });
    const translate = TestBed.inject(TranslateService);

    expect(translate.t('settings.title')).toBe('Settings');
    expect(translate.t('auth.logout')).toBe('Log out');
  });

  it('fill in parameters, and show the key when there is no text', () => {
    TestBed.configureTestingModule({
      providers: [
        provideTranslations({ 'demo.hello': 'Hello, {name}! {name} has {count} tables.' }),
      ],
    });
    const translate = TestBed.inject(TranslateService);

    expect(translate.t('demo.hello', { name: 'Anna', count: 3 })).toBe(
      'Hello, Anna! Anna has 3 tables.',
    );
    expect(translate.t('demo.missing')).toBe('demo.missing');
  });

  it('work in templates with the t pipe', () => {
    @Component({
      imports: [TranslatePipe],
      template: `<p>{{ 'demo.hello' | t: { name: 'Bert' } }}</p>`,
    })
    class Host {}
    TestBed.configureTestingModule({
      providers: [provideTranslations({ 'demo.hello': 'Hi {name}' })],
    });

    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Hi Bert');
  });
});
