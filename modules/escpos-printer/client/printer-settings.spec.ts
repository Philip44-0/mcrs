import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideClientModules } from '@mcrs/core-client';
import escposPrinter from './index';
import { PrinterSettingsSection } from './printer-settings';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const URL = '/api/settings/escpos-printer';

async function render(values: Record<string, unknown>) {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([escposPrinter]),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(PrinterSettingsSection);
  fixture.detectChanges();
  http.expectOne(URL).flush({ moduleId: 'escpos-printer', values, source: 'stored' });
  await settle();
  fixture.detectChanges();
  await fixture.whenStable();
  const element = fixture.nativeElement as HTMLElement;
  const input = (name: string) =>
    element.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)!;
  const notice = () => element.querySelector('.mcrs-printer-notice')?.textContent!.trim();
  const button = (label: string) =>
    [...element.querySelectorAll('button')].find((b) => b.textContent!.trim() === label)!;
  return { http, fixture, input, notice, button };
}

describe('the printer settings', () => {
  it('shows the saved settings and saves changes', async () => {
    const { http, fixture, input, notice, button } = await render({
      host: '192.168.1.50',
      port: 9100,
      paperWidth: 58,
      language: 'de',
    });

    expect(input('host').value).toBe('192.168.1.50');
    expect(input('port').value).toBe('9100');
    expect((input('paperWidth') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe(
      '58 mm',
    );
    expect(input('language').value).toBe('de');

    input('host').value = ' printer.local ';
    input('host').dispatchEvent(new Event('input'));
    button('Save').click();
    const save = http.expectOne(URL);
    expect(save.request.method).toBe('PUT');
    expect(save.request.body).toEqual({
      values: { host: 'printer.local', port: 9100, paperWidth: 58, language: 'de' },
    });
    save.flush({ moduleId: 'escpos-printer', values: save.request.body.values, source: 'stored' });
    await settle();
    fixture.detectChanges();

    expect(notice()).toBe('Saved.');
  });

  it('saves, then prints a test page and says why it failed', async () => {
    const { http, fixture, notice, button } = await render({ host: '10.0.0.9' });

    button('Test print').click();
    http.expectOne(URL).flush({ moduleId: 'escpos-printer', values: {}, source: 'stored' });
    await settle();
    http.expectOne('/api/escpos-printer/test').flush(
      {
        error: {
          code: 'escpos-printer.failed',
          message: 'printer 10.0.0.9:9100 is not reachable',
        },
      },
      { status: 502, statusText: 'Bad Gateway' },
    );
    await settle();
    fixture.detectChanges();

    expect(notice()).toBe('The test print failed: printer 10.0.0.9:9100 is not reachable');
  });
});
