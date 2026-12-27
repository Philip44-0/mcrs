import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AdminDefaults, DEFAULTS_KEY } from './admin-defaults';

const settle = () => new Promise((resolve) => setTimeout(resolve));

function start() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  return {
    defaults: TestBed.inject(AdminDefaults),
    http: TestBed.inject(HttpTestingController),
  };
}

describe('the defaults of the admin (#245)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('are loaded from the server and kept for the next start', async () => {
    const { defaults, http } = start();
    let ready = false;
    void defaults.ensure().then(() => (ready = true));
    await settle();
    expect(ready).toBe(false); // the first start waits, so nothing is painted twice

    http.expectOne('/api/settings/_public').flush({ modules: { theme: { allowChoice: false } } });
    await settle();

    expect(ready).toBe(true);
    expect(defaults.allowsChoice('theme')).toBe(false);
    expect(defaults.allowsChoice('i18n')).toBe(true);
    expect(JSON.parse(localStorage.getItem(DEFAULTS_KEY)!)).toEqual({
      theme: { allowChoice: false },
    });
  });

  it('use the kept copy at once and refresh it behind', async () => {
    localStorage.setItem(DEFAULTS_KEY, JSON.stringify({ i18n: { defaultLanguage: 'de' } }));
    const { defaults, http } = start();

    await defaults.ensure();

    expect(defaults.of('i18n')).toEqual({ defaultLanguage: 'de' });
    http.expectOne('/api/settings/_public').flush({ modules: {} });
    await settle();
    expect(defaults.of('i18n')).toEqual({});
  });

  it('keep what they had when the server does not answer (or has no settings module)', async () => {
    const { defaults, http } = start();
    const ready = defaults.ensure();

    http.expectOne('/api/settings/_public').flush({}, { status: 404, statusText: 'Not Found' });
    await ready;

    expect(defaults.of('theme')).toEqual({});
    expect(defaults.allowsChoice('theme')).toBe(true);
  });
});
