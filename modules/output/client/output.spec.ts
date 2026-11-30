import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { LiveService, provideClientModules } from '@mcrs/core-client';
import type { OutputDelivery } from '@mcrs/shared';
import { Subject, filter } from 'rxjs';
import output from './index';

class FakeLive {
  readonly messages = new Subject<string>();
  changes(...topics: string[]) {
    return this.messages.pipe(filter((topic) => topic === 'live.reset' || topics.includes(topic)));
  }
}

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

const delivery = (extra: Partial<OutputDelivery>): OutputDelivery => ({
  jobId: 'j1',
  type: 'order-ticket',
  target: 'bar',
  tableLabel: 'B1',
  lineCount: 2,
  createdAt: '2026-11-30T12:00:00.000Z',
  status: 'sent',
  ...extra,
});

async function open() {
  const live = new FakeLive();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([output]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: LiveService, useValue: live },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/admin/output');
  http.expectOne('/api/output/targets').flush({
    targets: [
      { id: 'bar', kind: 'printer', accepts: ['order-ticket'] },
      { id: 'till', kind: 'printer', accepts: ['receipt'] },
    ],
  });
  http.expectOne('/api/settings/output').flush({
    moduleId: 'output',
    values: { rules: [{ target: 'bar', job: 'order-ticket', category: 'Drinks' }] },
    source: 'stored',
  });
  await settle();
  http
    .expectOne('/api/output/deliveries')
    .flush({ deliveries: [delivery({ status: 'failed', error: 'printer offline' })] });
  await settle();
  harness.detectChanges();
  const page = harness.routeNativeElement as HTMLElement;
  const texts = (selector: string) =>
    [...page.querySelectorAll(selector)].map((e) => e.textContent!.replace(/\s+/g, ' ').trim());
  return { http, harness, page, texts, live };
}

describe('the output page', () => {
  it('is on the admin home page', async () => {
    TestBed.configureTestingModule({
      providers: [provideClientModules([output]), provideHttpClient(), provideHttpClientTesting()],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin');
    const entry = (harness.routeNativeElement as HTMLElement).querySelector('.mcrs-output-entry');
    expect(entry?.getAttribute('href')).toBe('/admin/output');
  });

  it('shows the targets, the rules and the deliveries with their failures', async () => {
    const { texts, page } = await open();

    expect(
      [...page.querySelectorAll('.mcrs-output-target')].map((li) =>
        [...li.children].map((part) => part.textContent!.trim()).join(' '),
      ),
    ).toEqual(['bar printer: Order ticket', 'till printer: Receipt']);
    expect(texts('.mcrs-output-rule span')).toEqual(['Order ticket: Drinks to bar']);
    expect(texts('.mcrs-output-delivery')[0]).toContain('Order ticket for table B1 to bar');
    expect(page.querySelector('.mcrs-output-failed')?.textContent).toContain(
      'Failed: printer offline',
    );
  });

  it('adds and removes rules through the global settings', async () => {
    const { http, harness, page, texts } = await open();
    const $ = <T extends Element>(selector: string) => page.querySelector<T>(selector)!;

    const job = $<HTMLSelectElement>('.mcrs-output-new select');
    job.value = 'receipt';
    job.dispatchEvent(new Event('change'));
    const target = page.querySelectorAll<HTMLSelectElement>('.mcrs-output-new select')[1]!;
    target.value = 'till';
    target.dispatchEvent(new Event('change'));
    harness.detectChanges();
    $<HTMLButtonElement>('.mcrs-output-button').click();

    const save = http.expectOne('/api/settings/output');
    expect(save.request.method).toBe('PUT');
    const rules = [
      { target: 'bar', job: 'order-ticket', category: 'Drinks' },
      { target: 'till', job: 'receipt' },
    ];
    expect(save.request.body).toEqual({ values: { rules } });
    save.flush({ moduleId: 'output', values: { rules }, source: 'stored' });
    await settle();
    harness.detectChanges();
    expect(texts('.mcrs-output-rule span')).toEqual([
      'Order ticket: Drinks to bar',
      'Receipt: everything to till',
    ]);

    $<HTMLButtonElement>('.mcrs-output-remove').click();
    const removal = http.expectOne('/api/settings/output');
    expect(removal.request.body).toEqual({ values: { rules: [rules[1]] } });
  });

  it('loads the deliveries again when the server says something was sent', async () => {
    const { http, harness, live, texts } = await open();

    live.messages.next('output.changed');
    await settle(200);
    http.expectOne('/api/output/deliveries').flush({
      deliveries: [delivery({ jobId: 'j2', type: 'receipt', target: 'till', tableLabel: '7' })],
    });
    await settle();
    harness.detectChanges();

    expect(texts('.mcrs-output-delivery')[0]).toContain('Receipt for table 7 to till');
  });
});
