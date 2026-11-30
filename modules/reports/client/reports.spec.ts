import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideClientModules } from '@mcrs/core-client';
import type { Report } from '@mcrs/shared';
import reports from './index';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const report: Report = {
  from: '',
  to: '',
  timeZone: 'UTC',
  bills: 2,
  pieces: 5,
  revenueCents: 2500,
  days: [{ key: '2026-11-30', name: '2026-11-30', pieces: 5, bills: 2, revenueCents: 2500 }],
  items: [
    { key: 'cola', name: 'Cola', pieces: 3, bills: 2, revenueCents: 1050 },
    { key: 'soup', name: 'Soup', pieces: 2, bills: 1, revenueCents: 1450 },
  ],
  categories: [],
  waiters: [{ key: 'u9', name: null, pieces: 5, bills: 2, revenueCents: 2500 }],
  tables: [],
};

async function open() {
  TestBed.configureTestingModule({
    providers: [provideClientModules([reports]), provideHttpClient(), provideHttpClientTesting()],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/admin/reports');
  const page = () => harness.routeNativeElement as HTMLElement;
  const answer = async (value: Report) => {
    const request = http.expectOne((r) => r.url.startsWith('/api/reports/summary'));
    request.flush({ report: value });
    await settle();
    harness.detectChanges();
    return new URL(request.request.urlWithParams, 'http://x').searchParams;
  };
  const rows = () =>
    [...page().querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent!.trim()),
    );
  const tab = (label: string) =>
    [...page().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (b) => b.textContent!.trim() === label,
    )!;
  return { http, harness, page, answer, rows, tab };
}

describe('the reports page', () => {
  it('shows today with totals and the items, from local midnight to the next', async () => {
    const { page, answer, rows } = await open();
    const params = await answer(report);

    const from = new Date(params.get('from')!);
    const to = new Date(params.get('to')!);
    expect([from.getHours(), from.getMinutes(), from.getDate()]).toEqual([
      0,
      0,
      new Date().getDate(),
    ]);
    expect(to.getTime() - from.getTime()).toBeGreaterThanOrEqual(23 * 3_600_000);
    expect(params.get('tz')).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(page().querySelector('.mcrs-reports-revenue')!.textContent).toBe('25.00');
    expect(page().querySelector('.mcrs-reports-bills')!.textContent).toBe('2');
    expect(rows()).toEqual([
      ['Cola', '3', '10.50'],
      ['Soup', '2', '14.50'],
    ]);
  });

  it('switches the grouping and names what is no longer known', async () => {
    const { harness, answer, rows, tab, page } = await open();
    await answer(report);

    tab('Waiter').click();
    harness.detectChanges();
    expect(rows()).toEqual([['Unknown user', '5', '25.00']]);

    tab('Table').click();
    harness.detectChanges();
    expect(page().querySelector('.mcrs-reports-empty')!.textContent).toContain('Nothing was paid');
  });

  it('loads again for another range, and offers the same range as CSV and JSON', async () => {
    const { harness, answer, page } = await open();
    await answer(report);

    const from = page().querySelector<HTMLInputElement>('input[name="from"]')!;
    from.value = '2026-11-01';
    from.dispatchEvent(new Event('change'));
    const params = await answer({ ...report, bills: 9 });

    expect(new Date(params.get('from')!).getDate()).toBe(1);
    expect(page().querySelector('.mcrs-reports-bills')!.textContent).toBe('9');
    const links = [...page().querySelectorAll<HTMLAnchorElement>('.mcrs-reports-export a')];
    expect(links.map((a) => new URL(a.href).searchParams.get('format'))).toEqual(['csv', 'json']);
    expect(new URL(links[0]!.href).searchParams.get('from')).toBe(params.get('from'));
    harness.detectChanges();
  });

  it('refuses an end before the start', async () => {
    const { http, harness, answer, page } = await open();
    await answer(report);

    const to = page().querySelector<HTMLInputElement>('input[name="to"]')!;
    to.value = '2000-01-01';
    to.dispatchEvent(new Event('change'));
    await settle();
    harness.detectChanges();

    http.expectNone((r) => r.url.startsWith('/api/reports/summary'));
    expect(page().querySelector('[role="alert"]')!.textContent).toContain(
      'The end date cannot be before the start date.',
    );
  });
});
