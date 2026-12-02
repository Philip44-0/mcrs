import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { DIALOG_SERVICE, provideClientModules } from '@mcrs/core-client';
import type { ConfirmOptions, DialogService, NotedBillSummary } from '@mcrs/shared';
import orders from './index';

const bill: NotedBillSummary = {
  id: 'b1',
  tableId: 't1',
  tableLabel: 'B1',
  name: 'Fire brigade',
  totalCents: 700,
  notedAt: '2026-11-30T12:00:00.000Z',
};

async function start() {
  const confirmed: ConfirmOptions[] = [];
  const answers = { confirm: true };
  const dialogs: DialogService = {
    open: <R>() => ({ closed: Promise.resolve(undefined as R), close() {} }),
    confirm: async (options) => {
      confirmed.push(options);
      return answers.confirm;
    },
    close() {},
  };
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideLocationMocks(),
      { provide: DIALOG_SERVICE, useValue: dialogs },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/admin/noted');
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  };
  const list = async (bills: NotedBillSummary[]) => {
    http.expectOne('/api/orders/noted').flush({ bills });
    await settle();
  };
  const page = () => harness.routeNativeElement as HTMLElement;
  const mark = () => page().querySelector<HTMLButtonElement>('.mcrs-noted-paid')!;
  return { http, settle, list, page, mark, confirmed, answers };
}

describe('the noted bills (#179)', () => {
  it('lists who has to pay what, and says when nobody has to', async () => {
    const { list, page } = await start();
    await list([bill]);
    const row = page().querySelector('.mcrs-noted-bill')!;
    expect(row.textContent).toContain('Fire brigade');
    expect(row.textContent).toContain('7.00');
    expect(row.textContent).toContain('B1');
  });

  it('shows the empty list', async () => {
    const { list, page } = await start();
    await list([]);
    expect(page().querySelector('.mcrs-noted-empty')).not.toBeNull();
  });

  it('marks a bill paid after asking, and loads the list again', async () => {
    const { http, list, mark, settle, page, confirmed } = await start();
    await list([bill]);

    mark().click();
    await settle();
    expect(confirmed[0]!.title).toContain('Fire brigade');
    const request = http.expectOne('/api/orders/noted/b1/settle');
    expect(request.request.method).toBe('POST');
    request.flush({ bill: { id: 'b1' } });
    await settle();
    await list([]);
    expect(page().querySelector('.mcrs-noted-bill')).toBeNull();
  });

  it('changes nothing when the admin cancels', async () => {
    const { http, list, mark, settle, answers } = await start();
    await list([bill]);
    answers.confirm = false;
    mark().click();
    await settle();
    http.expectNone('/api/orders/noted/b1/settle');
  });
});
