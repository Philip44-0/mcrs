import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { TILL_CLOSING, provideClientModules } from '@mcrs/core-client';
import type { Report, TillClosing } from '@mcrs/shared';
import { ClosingReportLink } from './closing-link';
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
  noted: [{ name: 'Fire brigade', bills: 1, totalCents: 700 }],
  tables: [],
  tips: { totalCents: 450, waiters: [{ key: 'u9', name: 'Bert', tipCents: 450 }] },
  discounts: {
    totalCents: 600,
    reasons: [
      { reason: 'Staff', count: 2, cents: 400 },
      { reason: 'Helper', count: 1, cents: 200 },
    ],
  },
};

async function open(url = '/admin/reports') {
  TestBed.configureTestingModule({
    providers: [provideClientModules([reports]), provideHttpClient(), provideHttpClientTesting()],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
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
  it('shows the tips with their sum and per waiter (#188)', async () => {
    const { page, answer } = await open();
    await answer(report);

    const tips = page().querySelector('.mcrs-reports-tips')!;
    expect(tips.querySelector('h2')!.textContent).toContain('4.50');
    expect(tips.querySelector('li')!.textContent!.replace(/\s+/g, ' ')).toContain('Bert');
  });

  it('shows the discounts with their sum and per reason, and says what they are not taken from (#228)', async () => {
    const { page, answer } = await open();
    await answer(report);

    const discounts = page().querySelector('.mcrs-reports-discounts')!;
    expect(discounts.querySelector('h2')!.textContent).toContain('6.00');
    expect(
      [...discounts.querySelectorAll('li')].map((li) =>
        [...li.querySelectorAll('span')].map((span) => span.textContent!.trim()).join(' '),
      ),
    ).toEqual(['Staff (2) 4.00', 'Helper (1) 2.00']);
    expect(discounts.textContent).toContain('before discounts');
  });

  it('shows no discounts when there were none', async () => {
    const { page, answer } = await open();
    await answer({ ...report, discounts: { totalCents: 0, reasons: [] } });

    expect(page().querySelector('.mcrs-reports-discounts')).toBeNull();
  });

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

  it('shows an exact period from the address (a closing of the till), and goes back to days', async () => {
    const from = '2026-11-30T17:00:00.000Z';
    const to = '2026-11-30T22:40:00.000Z';
    const { page, answer, harness } = await open(
      `/admin/reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    );
    const params = await answer(report);

    expect([params.get('from'), params.get('to')]).toEqual([from, to]);
    expect(page().querySelector('input[name="from"]')).toBeNull();
    const shown = page().querySelector('.mcrs-reports-period')!.textContent!;
    const time = (iso: string) =>
      new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    expect(shown).toContain(time(from));
    expect(shown).toContain(time(to));
    expect(page().querySelector('.mcrs-reports-export a')!.getAttribute('href')).toContain(
      encodeURIComponent(from),
    );

    [...page().querySelectorAll('button')]
      .find((button) => button.textContent!.trim() === 'Choose days')!
      .click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    await answer(report);
    expect(page().querySelector('input[name="from"]')).not.toBeNull();
  });

  it('ignores a broken period in the address and shows today', async () => {
    const { page, answer } = await open('/admin/reports?from=nonsense&to=2026-11-30T22:40:00.000Z');
    await answer(report);
    expect(page().querySelector('input[name="from"]')).not.toBeNull();
  });
});

describe('the report link on a closing of the till (slot till.closing.links)', () => {
  function link(from: string | null, to: string): URL {
    const closing: TillClosing = {
      id: 'c1',
      from,
      to,
      closedBy: { id: '1', name: 'Anna' },
      openBills: 0,
      backup: null,
      figures: {},
    };
    TestBed.configureTestingModule({
      providers: [provideClientModules([reports]), { provide: TILL_CLOSING, useValue: closing }],
    });
    const fixture = TestBed.createComponent(ClosingReportLink);
    fixture.detectChanges();
    const anchor = (fixture.nativeElement as HTMLElement).querySelector('a')!;
    expect(anchor.textContent!.trim()).toBe('Report');
    return new URL(anchor.getAttribute('href')!, 'http://x');
  }

  it('is what the module puts on every closing', () => {
    expect(reports.slots).toContainEqual(
      expect.objectContaining({ slot: 'till.closing.links', component: ClosingReportLink }),
    );
  });

  it('opens the report of exactly the period of the closing', () => {
    const url = link('2026-11-29T22:00:00.000Z', '2026-11-30T22:40:00.000Z');

    expect(url.pathname).toBe('/admin/reports');
    expect(url.searchParams.get('from')).toBe('2026-11-29T22:00:00.000Z');
    expect(url.searchParams.get('to')).toBe('2026-11-30T22:40:00.000Z');
  });

  it('covers the year before the first closing, which has no start', () => {
    const url = link(null, '2026-11-29T22:00:00.000Z');

    const back = new Date('2026-11-29T22:00:00.000Z').getTime() - 365 * 86_400_000;
    expect(url.searchParams.get('from')).toBe(new Date(back).toISOString());
    expect(url.searchParams.get('to')).toBe('2026-11-29T22:00:00.000Z');
  });
});
