import { TestBed } from '@angular/core/testing';
import { DeviceSettings, provideClientModules } from '@mcrs/core-client';
// The Angular build reads files as text this way (esbuild's text loader). TypeScript sees a .js
// file without types; it is text here.
// @ts-expect-error TS7016: no declaration for a plain script imported as text
import boot from './boot.js' with { loader: 'text' };
import theme from './index';
import { ThemeSection, ThemeService } from './theme';

const KEY = 'mcrs.settings.theme';
const html = () => document.documentElement;

function render() {
  TestBed.configureTestingModule({ providers: [provideClientModules([theme])] });
  const fixture = TestBed.createComponent(ThemeSection); // runs the app initializers too
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const radios = () => [...element.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  return { fixture, element, radios, service: TestBed.inject(ThemeService) };
}

describe('the theme module', () => {
  afterEach(() => {
    localStorage.clear();
    html().removeAttribute('data-theme');
  });

  it('follows the device until something is chosen', () => {
    const { radios } = render();

    expect(html().hasAttribute('data-theme')).toBe(false);
    expect(radios().map((r) => [r.textContent!.trim(), r.getAttribute('aria-checked')])).toEqual([
      ['System', 'true'],
      ['Light', 'false'],
      ['Dark', 'false'],
    ]);
  });

  it('applies a choice at once with data-theme and keeps it on this device', () => {
    const { radios, fixture } = render();

    radios()[2]!.click();
    fixture.detectChanges();

    expect(html().getAttribute('data-theme')).toBe('dark');
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ mode: 'dark' });
    expect(radios()[2]!.getAttribute('aria-checked')).toBe('true');

    radios()[0]!.click();
    expect(html().hasAttribute('data-theme')).toBe(false);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ mode: 'system' });
  });

  it('applies the saved choice when the app starts', () => {
    localStorage.setItem(KEY, JSON.stringify({ mode: 'light' }));

    const { service } = render();

    expect(service.mode()).toBe('light');
    expect(html().getAttribute('data-theme')).toBe('light');
  });

  it('ignores a damaged saved value', () => {
    localStorage.setItem(KEY, JSON.stringify({ mode: 'purple' }));

    const { service } = render();

    expect(service.mode()).toBe('system');
    expect(html().hasAttribute('data-theme')).toBe(false);
  });

  it('has a boot script that applies the saved choice before the app starts', () => {
    const run = () => new Function(boot)();

    localStorage.setItem(KEY, JSON.stringify({ mode: 'dark' }));
    run();
    expect(html().getAttribute('data-theme')).toBe('dark');

    html().removeAttribute('data-theme');
    for (const saved of [
      JSON.stringify({ mode: 'system' }),
      'not json',
      JSON.stringify({ mode: 'x' }),
    ]) {
      localStorage.setItem(KEY, saved);
      run();
      expect(html().hasAttribute('data-theme')).toBe(false);
    }
  });

  it('follows a copy that replaces the choice (login on another phone, a change made there) (#237)', () => {
    const { service, radios, fixture } = render();
    const device = TestBed.inject(DeviceSettings);

    device.set('theme', { mode: 'dark' });
    fixture.detectChanges();
    expect(service.mode()).toBe('dark');
    expect(html().getAttribute('data-theme')).toBe('dark');
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);

    device.remove('theme');
    fixture.detectChanges();
    expect(service.mode()).toBe('system');
    expect(html().hasAttribute('data-theme')).toBe(false);
  });

  it('is a personal setting: the section follows the person, the key stays the same (#237)', () => {
    const section = theme.providers!.flat(Infinity as 1) as Array<{
      useValue?: { id?: string; scope?: string };
    }>;
    const entry = section.find((p) => p.useValue?.id === 'theme.mode');

    expect(entry?.useValue?.scope).toBe('user');
  });
});

describe('the admin default of the appearance (#245)', () => {
  afterEach(() => {
    localStorage.clear();
    html().removeAttribute('data-theme');
  });

  const set = (values: object) =>
    localStorage.setItem('mcrs.defaults', JSON.stringify({ theme: values }));

  it('applies to a phone that chose nothing', () => {
    set({ defaultMode: 'dark' });
    const { radios } = render();

    expect(html().getAttribute('data-theme')).toBe('dark');
    expect(radios().map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
  });

  it('gives way to the choice of the phone while choosing is allowed', () => {
    set({ defaultMode: 'dark' });
    localStorage.setItem(KEY, JSON.stringify({ mode: 'light' }));
    render();

    expect(html().getAttribute('data-theme')).toBe('light');
  });

  it('wins over the choice when choosing is not allowed', () => {
    set({ defaultMode: 'dark', allowChoice: false });
    localStorage.setItem(KEY, JSON.stringify({ mode: 'light' }));
    render();

    expect(html().getAttribute('data-theme')).toBe('dark');
  });

  it('is applied by the boot script before the app starts, in all these cases', () => {
    const run = (values: object, choice?: string) => {
      html().removeAttribute('data-theme');
      localStorage.clear();
      set(values);
      if (choice) localStorage.setItem(KEY, JSON.stringify({ mode: choice }));
      new Function(boot)();
      return html().getAttribute('data-theme');
    };

    expect(run({ defaultMode: 'dark' })).toBe('dark');
    expect(run({ defaultMode: 'dark' }, 'light')).toBe('light');
    expect(run({ defaultMode: 'dark' }, 'system')).toBeNull();
    expect(run({ defaultMode: 'dark', allowChoice: false }, 'light')).toBe('dark');
    expect(run({ allowChoice: false }, 'light')).toBeNull();
  });
});
