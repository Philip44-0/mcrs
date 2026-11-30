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
  return { http, fixture, input, notice, button, element };
}

describe('the printer settings', () => {
  it('shows the saved printers and saves changes', async () => {
    const { http, fixture, input, notice, button } = await render({
      printers: [
        { name: 'bar', host: '192.168.1.50', port: 9100, paperWidth: 58, language: 'de' },
        { name: 'kitchen', host: '192.168.1.51', port: 9100, paperWidth: 80, language: 'en' },
      ],
    });

    expect(input('name-0').value).toBe('bar');
    expect(input('host-0').value).toBe('192.168.1.50');
    expect(input('port-0').value).toBe('9100');
    expect((input('paperWidth-0') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe(
      '58 mm',
    );
    expect(input('language-0').value).toBe('de');
    expect(input('name-1').value).toBe('kitchen');

    input('host-1').value = ' printer.local ';
    input('host-1').dispatchEvent(new Event('input'));
    button('Save').click();
    const save = http.expectOne(URL);
    expect(save.request.method).toBe('PUT');
    expect(save.request.body).toEqual({
      values: {
        printers: [
          { name: 'bar', host: '192.168.1.50', port: 9100, paperWidth: 58, language: 'de' },
          { name: 'kitchen', host: 'printer.local', port: 9100, paperWidth: 80, language: 'en' },
        ],
      },
    });
    save.flush({ moduleId: 'escpos-printer', values: save.request.body.values, source: 'stored' });
    await settle();
    fixture.detectChanges();

    expect(notice()).toBe('Saved.');
  });

  it('shows the earlier single printer as the printer "printer"', async () => {
    const { input } = await render({ host: '10.0.0.9', port: 9101 });
    expect(input('name-0').value).toBe('printer');
    expect(input('host-0').value).toBe('10.0.0.9');
    expect(input('port-0').value).toBe('9101');
  });

  it('adds and removes printers, and refuses two printers with the same name', async () => {
    const { http, fixture, input, notice, button, element } = await render({});
    expect(input('name-0').value).toBe('printer'); // a first, empty printer to fill in

    button('Add a printer').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(input('name-1').value).toBe('printer-2');

    input('name-1').value = 'printer';
    input('name-1').dispatchEvent(new Event('input'));
    button('Save').click();
    fixture.detectChanges();
    http.expectNone(URL);
    expect(notice()).toBe('Every printer needs its own name: letters, digits and "-", up to 32.');

    element.querySelectorAll<HTMLButtonElement>('.mcrs-printer-remove')[0]!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelectorAll('.mcrs-printer-card')).toHaveLength(1);
    button('Save').click();
    expect(http.expectOne(URL).request.body.values.printers).toEqual([
      { name: 'printer', host: '', port: 9100, paperWidth: 80, language: 'en' },
    ]);
  });

  it('saves, then prints a test page on that printer and says why it failed', async () => {
    const { http, fixture, notice, element } = await render({
      printers: [
        { name: 'bar', host: '10.0.0.8' },
        { name: 'kitchen', host: '10.0.0.9' },
      ],
    });

    element.querySelectorAll<HTMLButtonElement>('.mcrs-printer-test')[1]!.click();
    http.expectOne(URL).flush({ moduleId: 'escpos-printer', values: {}, source: 'stored' });
    await settle();
    http.expectOne('/api/escpos-printer/test/kitchen').flush(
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
