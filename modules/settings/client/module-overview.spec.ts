import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { ModuleOverview } from '@mcrs/shared';
import { ModuleOverviewSection } from './module-overview';
import settings from './index';

const overview: ModuleOverview = {
  fingerprint: 'c01d8e5a3b92'.padEnd(64, 'a'),
  clientFingerprint: '9f2c41aa07be'.padEnd(64, 'b'),
  modules: [
    {
      id: 'storage-sqlite',
      name: 'SQLite storage',
      version: '1.0.0',
      parts: ['server'],
      provides: ['storage@1'],
      requires: [],
      optional: [],
    },
    {
      id: 'auth',
      name: 'Authentication',
      version: '1.2.0',
      parts: ['server', 'client'],
      provides: ['auth@1'],
      requires: ['storage@1'],
      optional: ['settings@1'],
    },
  ],
};

async function render(answer: ModuleOverview | 'error' = overview) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      ...(settings.providers ?? []), // the module's texts
    ],
  });
  const fixture = TestBed.createComponent(ModuleOverviewSection);
  fixture.detectChanges();
  const request = TestBed.inject(HttpTestingController).expectOne('/api/settings/_modules');
  expect(request.request.method).toBe('GET');
  if (answer === 'error') request.flush('no', { status: 500, statusText: 'Error' });
  else request.flush(answer);
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, element: fixture.nativeElement as HTMLElement };
}

describe('the module overview (settings section "Modules")', () => {
  it('is a table with id, version, parts, provides and requires of every module', async () => {
    const { element } = await render();

    const headers = [...element.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headers).toEqual(['Module', 'Version', 'Parts', 'Provides', 'Requires']);
    const auth = element.querySelector('tr[data-module="auth"]')!;
    const cells = [...auth.querySelectorAll('th, td')].map((cell) =>
      cell.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(cells).toEqual([
      'auth Authentication',
      '1.2.0',
      'server, client',
      'auth@1',
      'storage@1 (optional: settings@1)',
    ]);
    expect(element.querySelectorAll('tbody tr')).toHaveLength(2);
  });

  it('shows both fingerprints (12 characters) and copies them in full', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: write },
      configurable: true,
    });
    const { element, fixture } = await render();

    const codes = [...element.querySelectorAll('.mcrs-fingerprints code')].map(
      (code) => code.textContent,
    );
    expect(codes).toEqual(['c01d8e5a3b92', '9f2c41aa07be']);

    const buttons = element.querySelectorAll<HTMLButtonElement>('.mcrs-fingerprints button');
    buttons[1]!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(write).toHaveBeenCalledWith(overview.clientFingerprint);
    expect(buttons[1]!.textContent?.trim()).toBe('Copied');
    expect(buttons[0]!.textContent?.trim()).toBe('Copy');
  });

  it('copies on plain HTTP too, where the browser has no clipboard API', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    const exec = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
    const { element, fixture } = await render();

    element.querySelector<HTMLButtonElement>('.mcrs-fingerprints button')!.click();
    await fixture.whenStable();

    expect(exec).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull(); // the helper field is gone again
  });

  it('is read-only: nothing to type, select or toggle', async () => {
    const { element } = await render();

    expect(element.querySelectorAll('input, select, textarea, form')).toHaveLength(0);
    for (const button of element.querySelectorAll('button'))
      expect(button.textContent).toMatch(/Copy/);
  });

  it('says so when the list cannot be loaded', async () => {
    const { element } = await render('error');

    expect(element.querySelector('[role="alert"]')?.textContent).toContain('could not be loaded');
  });

  it('is a global section for admins only', () => {
    const section = (settings.providers ?? [])
      .map((provider) => (provider as { useValue?: { id?: string } }).useValue)
      .find((value) => value?.id === 'settings.modules');

    expect(section).toMatchObject({
      scope: 'global',
      roles: ['admin'],
      titleKey: 'settings.modules',
    });
  });
});
