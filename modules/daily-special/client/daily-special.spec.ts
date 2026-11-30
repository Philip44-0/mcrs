import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideClientModules } from '@mcrs/core-client';
import dailySpecial from './index';
import { SpecialCard } from './special-card';
import { SpecialSettings } from './special-settings';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setUp() {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([dailySpecial]),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  return TestBed.inject(HttpTestingController);
}

describe('the daily special card', () => {
  async function render(answer: object | null, status = 200) {
    const http = setUp();
    const fixture = TestBed.createComponent(SpecialCard);
    fixture.detectChanges();
    http
      .expectOne('/api/daily-special/today')
      .flush(answer, { status, statusText: status === 200 ? 'OK' : 'Error' });
    await settle();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows the dish and its price', async () => {
    const element = await render({ special: { dish: 'Schnitzel', priceCents: 1290 } });
    expect(element.querySelector('.mcrs-daily-special-label')!.textContent).toBe("Today's special");
    expect(element.querySelector('.mcrs-daily-special-dish')!.textContent).toBe('Schnitzel');
    expect(element.querySelector('.mcrs-daily-special-price')!.textContent).toBe('12.90');
  });

  it('shows nothing without a special, or when it cannot be loaded', async () => {
    expect((await render({ special: null })).textContent!.trim()).toBe('');
    TestBed.resetTestingModule();
    expect((await render(null, 500)).textContent!.trim()).toBe('');
  });
});

describe('the daily special settings', () => {
  it('loads the values and saves dish and price in cents', async () => {
    const http = setUp();
    const fixture = TestBed.createComponent(SpecialSettings);
    fixture.detectChanges();
    http.expectOne('/api/settings/daily-special').flush({
      moduleId: 'daily-special',
      values: { dish: 'Soup', priceCents: 550 },
      source: 'stored',
    });
    await settle();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const input = (name: string) =>
      element.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    expect(input('dish').value).toBe('Soup');
    expect(input('price').value).toBe('5.50');

    input('dish').value = ' Goulash ';
    input('dish').dispatchEvent(new Event('input'));
    input('price').value = '12,90';
    input('price').dispatchEvent(new Event('input'));
    element.querySelector('button')!.click();
    const save = http.expectOne('/api/settings/daily-special');
    expect(save.request.body).toEqual({ values: { dish: 'Goulash', priceCents: 1290 } });
    save.flush({ moduleId: 'daily-special', values: save.request.body.values, source: 'stored' });
    await settle();
    fixture.detectChanges();
    expect(element.querySelector('[role="status"]')!.textContent).toContain('Saved.');
  });
});
