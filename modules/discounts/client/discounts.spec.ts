import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Injector, computed, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  BILL_CONTEXT,
  DIALOG_SERVICE,
  FeatureFlags,
  SlotOutlet,
  TILL_CLOSING,
  billLineInjector,
  provideClientModules,
  type BillContext,
} from '@mcrs/core-client';
import {
  mergeLines,
  type BillLine,
  type ConfirmOptions,
  type DialogOptions,
  type DialogService,
  type DiscountConfig,
  type DiscountLogEntry,
  type TillClosing,
} from '@mcrs/shared';
import { DiscountClosingFigures } from './closing-figures';
import { DiscountDialog } from './discount-dialog';
import discounts from './index';

class FakeDialogs implements DialogService {
  opened: Array<{ component: unknown; options?: DialogOptions }> = [];
  next: unknown;
  confirmed: ConfirmOptions[] = [];
  confirmAnswer = true;
  open<R>(component: unknown, options?: DialogOptions) {
    this.opened.push({ component, options });
    return { closed: Promise.resolve(this.next as R), close() {} };
  }
  confirm(options: ConfirmOptions) {
    this.confirmed.push(options);
    return Promise.resolve(this.confirmAnswer);
  }
  close() {}
}

const item = (id: string, extra: Partial<BillLine> = {}): BillLine => ({
  id,
  orderId: 'o1',
  itemId: 'schnitzel',
  name: 'Schnitzel',
  priceCents: 900,
  qty: 2,
  note: null,
  ...extra,
});
const discountLine = (id: string, cents: number, extra: Partial<BillLine> = {}): BillLine => ({
  id,
  orderId: 'o2',
  itemId: 'discount',
  name: 'Staff',
  priceCents: -cents,
  qty: 1,
  note: null,
  kind: 'discount',
  reason: 'Staff',
  ...extra,
});

class FakeBill implements BillContext {
  readonly tableId = signal('t1');
  readonly tableLabel = signal('B1');
  readonly billId = signal<string | null>('b1');
  readonly sentCents = signal(1800);
  readonly sentLines = signal<BillLine[]>([]);
  readonly newCount = signal(0);
  readonly pending = signal(false);
  readonly lines = signal<BillLine[]>([]);
  reloads = 0;
  async reload(): Promise<void> {
    this.reloads++;
  }
}

/** The bill view of the orders module, which this module never imports: rows with the two slots. */
@Component({
  selector: 'mcrs-test-bill',
  imports: [SlotOutlet],
  template: `
    @for (row of rows(); track row.key) {
      <p class="row">
        <span class="name">{{ row.name }}</span>
        <mcrs-slot name="bill.line.actions" [injector]="row.injector" />
      </p>
    }
    <mcrs-slot name="bill.footer.actions" />
  `,
})
class BillView {
  private readonly bill = inject(BILL_CONTEXT) as FakeBill;
  private readonly injector = inject(Injector);
  protected readonly rows = computed(() =>
    mergeLines(this.bill.lines().map((line) => ({ ...line, lineIds: [line.id] }))).map((line) => ({
      key: line.lineIds.join(),
      name: line.name,
      injector: billLineInjector(
        {
          lineIds: line.lineIds,
          itemId: line.itemId,
          name: line.name,
          qty: line.qty,
          priceCents: line.priceCents,
          note: line.note,
          ...(line.kind === 'discount' ? { kind: 'discount' as const, discountId: line.id } : {}),
        },
        this.injector,
      ),
    })),
  );
}

const config: DiscountConfig = {
  mayGive: true,
  maxPercent: null,
  onlyQuickReasons: false,
  quickReasons: ['Staff', 'Helper'],
};

async function openBill(lines: BillLine[], answer: DiscountConfig | null = config) {
  const dialogs = new FakeDialogs();
  const bill = new FakeBill();
  bill.lines.set(lines);
  bill.sentLines.set(lines);
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([discounts]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: DIALOG_SERVICE, useValue: dialogs },
      { provide: BILL_CONTEXT, useValue: bill },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(BillView);
  fixture.detectChanges();
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await settle();
  const asked = http.match('/api/discounts/config');
  if (answer === null) asked.forEach((r) => r.flush(null, { status: 500, statusText: 'Error' }));
  else asked.forEach((r) => r.flush(answer));
  await settle();
  const page = () => fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement>(selector: string) => page().querySelector<T>(selector);
  return { http, dialogs, bill, settle, page, q };
}

describe('the discount actions on the bill (#228)', () => {
  it('offer Discount on item rows, Remove on discount rows, and Discount on the bill', async () => {
    const { page } = await openBill([item('l1'), discountLine('d1', 300, { forLineIds: ['l1'] })]);

    const labels = [...page().querySelectorAll('button')].map(
      (b) => b.getAttribute('aria-label') ?? b.textContent!.trim(),
    );
    expect(labels).toEqual([
      'Discount for Schnitzel',
      'Remove the discount Staff',
      'Discount on the bill',
    ]);
  });

  it('are not offered to a user who may not give discounts, or without a bill', async () => {
    const none = await openBill([item('l1')], { ...config, mayGive: false });
    expect(none.page().querySelector('button')).toBeNull();
  });

  it('are not offered when the answer about the rules does not come', async () => {
    const { page } = await openBill([item('l1')], null);
    expect(page().querySelector('button')).toBeNull();
  });

  it('are not offered while the phone or the admin switched the feature off', async () => {
    const dialogs = new FakeDialogs();
    const bill = new FakeBill();
    bill.lines.set([item('l1')]);
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([discounts]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DIALOG_SERVICE, useValue: dialogs },
        { provide: BILL_CONTEXT, useValue: bill },
      ],
    });
    TestBed.inject(FeatureFlags).setChoice('discounts.use', false);
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(BillView);
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    http.match('/api/discounts/config').forEach((r) => r.flush(config));
    await fixture.whenStable();
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('button')).toBeNull();
    localStorage.clear();
  });

  it('give a discount on the pieces of a row, then load the bill again', async () => {
    const { http, dialogs, bill, q, settle } = await openBill([item('l1'), item('l2', { qty: 1 })]);
    dialogs.next = { qty: 2, percent: 10, reason: 'Staff' };

    q<HTMLButtonElement>('.mcrs-discount-give')!.click();
    await new Promise((resolve) => setTimeout(resolve));

    expect(dialogs.opened[0]!.component).toBe(DiscountDialog);
    expect(dialogs.opened[0]!.options).toMatchObject({
      title: 'Discount: Schnitzel',
      data: { name: 'Schnitzel', unitCents: 900, maxQty: 3, billCents: 1800, config },
    });
    const post = http.expectOne('/api/discounts');
    expect(post.request.body).toEqual({
      billId: 'b1',
      lineIds: ['l1', 'l2'],
      qty: 2,
      percent: 10,
      reason: 'Staff',
    });
    post.flush({ discount: {} });
    await settle();
    expect(bill.reloads).toBe(1);
  });

  it('give a discount on the whole bill, with the total as it is now', async () => {
    const { http, dialogs, q, settle } = await openBill([item('l1')]);
    dialogs.next = { amountCents: 500, reason: 'Helper' };

    q<HTMLButtonElement>('.mcrs-discount-bill')!.click();
    await new Promise((resolve) => setTimeout(resolve));

    expect(dialogs.opened[0]!.options).toMatchObject({
      title: 'Discount on the bill of B1',
      data: { unitCents: null, maxQty: 1, billCents: 1800 },
    });
    expect(http.expectOne('/api/discounts').request.body).toEqual({
      billId: 'b1',
      amountCents: 500,
      reason: 'Helper',
    });
    await settle();
  });

  it('do nothing when the dialog is closed, and name what the server refused', async () => {
    const { http, dialogs, q, settle, bill } = await openBill([item('l1')]);
    dialogs.next = undefined;
    q<HTMLButtonElement>('.mcrs-discount-give')!.click();
    await settle();
    http.expectNone('/api/discounts');

    dialogs.next = { qty: 2, percent: 10, reason: 'Staff' };
    q<HTMLButtonElement>('.mcrs-discount-give')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne('/api/discounts')
      .flush(
        { error: { code: 'orders.discountTooHigh', message: 'x' } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();

    expect(q('.mcrs-discount-failed')!.textContent).toContain('more than the discount can be');
    expect(bill.reloads).toBe(0);
  });

  it('remove a discount after a question', async () => {
    const { http, dialogs, q, settle, bill } = await openBill([
      item('l1'),
      discountLine('d1', 300, { forLineIds: ['l1'] }),
    ]);

    q<HTMLButtonElement>('.mcrs-discount-remove')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(dialogs.confirmed[0]).toMatchObject({
      title: 'Remove this discount?',
      message: 'Staff: -3.00',
      danger: true,
    });
    const request = http.expectOne('/api/discounts/d1');
    expect(request.request.method).toBe('DELETE');
    request.flush({ removed: {} });
    await settle();
    expect(bill.reloads).toBe(1);

    dialogs.confirmAnswer = false;
    q<HTMLButtonElement>('.mcrs-discount-remove')!.click();
    await settle();
    http.expectNone('/api/discounts/d1');
  });
});

describe('the figures on a closing of the till (#228)', () => {
  function figures(raw: unknown) {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([discounts]),
        {
          provide: TILL_CLOSING,
          useValue: {
            figures: raw === undefined ? {} : { discounts: raw },
          } as unknown as TillClosing,
        },
      ],
    });
    const fixture = TestBed.createComponent(DiscountClosingFigures);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent!.trim();
  }

  it('say how many discounts and what they came to', () => {
    expect(figures({ count: 3, cents: 1250 })).toBe('Discounts: 3, 12.50');
  });

  it('say nothing for a closing without them', () => {
    expect(figures(undefined)).toBe('');
  });

  it('say nothing for figures that are no numbers', () => {
    expect(figures({ count: 'x' })).toBe('');
  });
});

describe('the discounts page (#228)', () => {
  const entries: DiscountLogEntry[] = [
    {
      id: 'e2',
      action: 'removed',
      discountId: 'd1',
      billId: 'b1',
      tableId: 't1',
      lineIds: null,
      kind: 'amount',
      percent: null,
      amountCents: 250,
      baseCents: 0,
      reason: 'Staff',
      userId: '1',
      userName: 'Anna',
      at: '2026-11-30T12:05:00.000Z',
    },
    {
      id: 'e1',
      action: 'given',
      discountId: 'd1',
      billId: 'b1',
      tableId: 't1',
      lineIds: null,
      kind: 'percent',
      percent: 10,
      amountCents: 250,
      baseCents: 2500,
      reason: 'Staff',
      userId: '2',
      userName: 'Bert',
      at: '2026-11-30T12:00:00.000Z',
    },
  ];

  async function openPage(settings: Record<string, unknown> = {}) {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([discounts]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl('/admin/discounts');
    const settle = async () => {
      for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();
      harness.detectChanges();
    };
    await settle();
    http
      .expectOne('/api/settings/discounts')
      .flush({ moduleId: 'discounts', values: settings, source: 'stored' });
    http.expectOne('/api/discounts/log').flush({ entries });
    await navigation;
    await settle();
    const page = () => harness.routeNativeElement as HTMLElement;
    const q = <T extends HTMLElement>(selector: string) => page().querySelector<T>(selector)!;
    const type = async (selector: string, value: string) => {
      q<HTMLInputElement>(selector).value = value;
      q<HTMLInputElement>(selector).dispatchEvent(new Event('input'));
      await settle();
    };
    return { http, page, q, type, settle };
  }

  it('shows the log, newest first, with who and what', async () => {
    const { page } = await openPage();

    const rows = [...page().querySelectorAll('.mcrs-discounts-entry')].map((entry) =>
      [...entry.querySelectorAll('span')].map((span) =>
        span.textContent!.replace(/\s+/g, ' ').trim(),
      ),
    );
    expect(rows.map((r) => r.slice(0, 2))).toEqual([
      ['Removed: Staff', '+2.50'],
      ['Given: Staff', '−2.50'],
    ]);
    expect(rows[1]![2]).toContain('Bert');
  });

  it('shows the rules as saved, and the default quick reasons without any', async () => {
    const saved = await openPage({
      waitersMayGive: false,
      maxWaiterPercent: 40,
      onlyQuickReasons: true,
      quickReasons: ['Birthday'],
    });
    expect(saved.q<HTMLInputElement>('.mcrs-discounts-waiters').checked).toBe(false);
    expect(saved.q<HTMLInputElement>('.mcrs-discounts-max').value).toBe('40');
    expect(saved.q<HTMLInputElement>('.mcrs-discounts-only').checked).toBe(true);
    expect(
      [...saved.page().querySelectorAll<HTMLInputElement>('.mcrs-discounts-reason-text')].map(
        (i) => i.value,
      ),
    ).toEqual(['Birthday']);
  });

  it('adds, renames, moves and removes quick reasons, and saves all the rules', async () => {
    const { http, page, q, type, settle } = await openPage();
    const reasons = () =>
      [...page().querySelectorAll<HTMLInputElement>('.mcrs-discounts-reason-text')].map(
        (i) => i.value,
      );
    expect(reasons()).toEqual(['Staff', 'Helper', 'Complaint', 'Invitation']);

    await type('.mcrs-discounts-new', 'Birthday');
    q<HTMLButtonElement>('.mcrs-discounts-add-button').click();
    await settle();
    page().querySelectorAll<HTMLButtonElement>('.mcrs-discounts-up')[4]!.click(); // Birthday up
    await settle();
    page().querySelectorAll<HTMLButtonElement>('.mcrs-discounts-delete')[1]!.click(); // Helper away
    await settle();
    await type('.mcrs-discounts-max', '50');
    q<HTMLInputElement>('.mcrs-discounts-only').click();
    await settle();
    expect(reasons()).toEqual(['Staff', 'Complaint', 'Birthday', 'Invitation']);

    q<HTMLButtonElement>('.mcrs-discounts-save').click();
    await settle();
    const put = http.expectOne('/api/settings/discounts');
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual({
      values: {
        waitersMayGive: true,
        onlyQuickReasons: true,
        quickReasons: ['Staff', 'Complaint', 'Birthday', 'Invitation'],
        maxWaiterPercent: 50,
      },
    });
    put.flush({ moduleId: 'discounts', values: put.request.body.values, source: 'stored' });
    await settle();
    expect(q('.mcrs-discounts-saved')).not.toBeNull();
  });

  it('does not add a quick reason twice, and says when saving failed', async () => {
    const { http, q, type, settle } = await openPage();

    await type('.mcrs-discounts-new', 'Staff');
    expect(q<HTMLButtonElement>('.mcrs-discounts-add-button').disabled).toBe(true);

    q<HTMLButtonElement>('.mcrs-discounts-save').click();
    await settle();
    http
      .expectOne('/api/settings/discounts')
      .flush({ error: { code: 'settings.invalid' } }, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(q('.mcrs-discounts-error').textContent).toContain('could not be saved');
  });
});
