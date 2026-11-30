import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideClientModules } from '@mcrs/core-client';
import stock from './index';
import { StockSettingsSection } from './stock-settings';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const URL = '/api/settings/stock';

async function render(values: Record<string, unknown>) {
  TestBed.configureTestingModule({
    providers: [provideClientModules([stock]), provideHttpClient(), provideHttpClientTesting()],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(StockSettingsSection);
  fixture.detectChanges();
  http.expectOne(URL).flush({ moduleId: 'stock', values, source: 'config' });
  await settle();
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const box = () => element.querySelector<HTMLInputElement>('input[name="restockOnCancel"]')!;
  return { http, fixture, element, box };
}

describe('the stock settings', () => {
  it('shows restocking on by default and saves it off', async () => {
    const { http, fixture, box } = await render({ restockOnCancel: true });
    expect(box().checked).toBe(true);

    box().click();
    const save = http.expectOne(URL);
    expect(save.request.method).toBe('PUT');
    expect(save.request.body).toEqual({ values: { restockOnCancel: false } });
    save.flush({ moduleId: 'stock', values: { restockOnCancel: false }, source: 'stored' });
    await settle();
    fixture.detectChanges();

    expect(box().checked).toBe(false);
  });

  it('turns the box back and says so when saving fails', async () => {
    const { http, fixture, element, box } = await render({ restockOnCancel: false });
    expect(box().checked).toBe(false);

    box().click();
    http.expectOne(URL).flush(null, { status: 500, statusText: 'Server Error' });
    await settle();
    fixture.detectChanges();

    expect(box().checked).toBe(false);
    expect(element.querySelector('[role="alert"]')!.textContent).toContain('could not be saved');
  });
});
