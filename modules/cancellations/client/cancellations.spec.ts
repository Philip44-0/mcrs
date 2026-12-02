import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  DIALOG_DATA,
  DIALOG_REF,
  DIALOG_SERVICE,
  TILL_CLOSING,
  provideClientModules,
} from '@mcrs/core-client';
import type {
  BillLine,
  TillClosing,
  CancelLogEntry,
  ConfirmOptions,
  DialogOptions,
  DialogService,
  TableBill,
} from '@mcrs/shared';
import orders from '../../orders/client/index';
import { CancelDialog } from './cancel-dialog';
import { ClosingFigures } from './closing-figures';
import { ClosingLogLink } from './closing-link';
import cancellations from './index';

class FakeDialogs implements DialogService {
  opened: Array<{ component: unknown; options?: DialogOptions }> = [];
  next: unknown;
  open<R>(component: unknown, options?: DialogOptions) {
    this.opened.push({ component, options });
    return { closed: Promise.resolve(this.next as R), close() {} };
  }
  confirm(_options: ConfirmOptions) {
    return Promise.resolve(true);
  }
  close() {}
}

const line = (id: string, orderId: string, extra: Partial<BillLine> = {}): BillLine => ({
  id,
  orderId,
  itemId: 'cola',
  name: 'Cola',
  priceCents: 350,
  qty: 1,
  note: null,
  ...extra,
});
const bill = (lines: BillLine[]): TableBill => ({
  table: { id: 't1', label: 'B1' },
  bill: { id: 'b1', status: 'open', lines },
});

async function openBill(answer: TableBill) {
  const dialogs = new FakeDialogs();
  localStorage.clear();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders, cancellations]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideLocationMocks(),
      { provide: DIALOG_SERVICE, useValue: dialogs },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const settle = async (next: TableBill = answer) => {
    for (let round = 0; round < 3; round++) {
      await new Promise((resolve) => setTimeout(resolve));
      for (const request of http.match(
        (r) => r.method === 'GET' && r.url.startsWith('/api/orders/bills/'),
      ))
        request.flush(next);
    }
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  const navigation = harness.navigateByUrl('/waiter/t/t1/bill');
  await settle();
  await navigation;
  await settle();
  const page = () => harness.routeNativeElement as HTMLElement;
  const buttons = () => [...page().querySelectorAll<HTMLButtonElement>('.mcrs-cancel-button')];
  return { http, dialogs, settle, page, buttons };
}

describe('cancelling sent lines', () => {
  afterEach(() => localStorage.clear());

  it('offers Cancel on every sent row, for all lines behind a merged row', async () => {
    const { http, dialogs, settle, page, buttons } = await openBill(
      bill([
        line('l1', 'o1'),
        line('l2', 'o1', { itemId: 'beer', name: 'Beer' }),
        line('l3', 'o2', { qty: 2 }),
      ]),
    );

    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Cancel Cola',
      'Cancel Beer',
    ]);

    dialogs.next = { qty: 2, reason: 'Wrong table' };
    buttons()[0]!.click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(dialogs.opened[0]!.component).toBe(CancelDialog);
    expect(dialogs.opened[0]!.options).toMatchObject({
      title: 'Cancel 3 × Cola',
      data: { name: 'Cola', qty: 3 },
    });
    const post = http.expectOne('/api/cancellations');
    expect(post.request.body).toEqual({ lineIds: ['l1', 'l3'], qty: 2, reason: 'Wrong table' });
    post.flush({ cancelled: {} });
    await settle(bill([line('l1', 'o1'), line('l2', 'o1', { itemId: 'beer', name: 'Beer' })]));

    const rows = [...page().querySelectorAll('.mcrs-orders-sent-line .mcrs-orders-line-name')];
    expect(rows.map((r) => r.textContent!.trim())).toEqual(['1 × Cola', '1 × Beer']);
  });

  it('does nothing when the dialog is closed, and says when the bill was paid meanwhile', async () => {
    const { http, dialogs, settle, page, buttons } = await openBill(bill([line('l1', 'o1')]));

    dialogs.next = undefined;
    buttons()[0]!.click();
    await settle();
    http.expectNone('/api/cancellations');

    dialogs.next = { qty: 1, reason: 'x' };
    buttons()[0]!.click();
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne('/api/cancellations')
      .flush(
        { error: { code: 'orders.billPaid', message: 'paid' } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();
    expect(page().querySelector('.mcrs-cancel-error')?.textContent).toContain(
      'The bill was paid meanwhile.',
    );
  });
});

describe('the cancel dialog', () => {
  function render(qty: number) {
    const closed: unknown[] = [];
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([cancellations]),
        { provide: DIALOG_DATA, useValue: { name: 'Cola', qty } },
        { provide: DIALOG_REF, useValue: { close: (value: unknown) => closed.push(value) } },
      ],
    });
    const fixture = TestBed.createComponent(CancelDialog);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...element.querySelectorAll('button')].find((b) => b.textContent!.trim() === text)!;
    return { fixture, element, closed, button };
  }

  it('asks how many and why, with quick reasons, and needs a reason', () => {
    const { fixture, element, closed, button } = render(3);
    const confirm = () => element.querySelector<HTMLButtonElement>('.mcrs-cancel-confirm')!;

    expect(confirm().disabled).toBe(true);
    element.querySelector<HTMLButtonElement>('[aria-label="One more"]')!.click();
    button('Complaint').click();
    fixture.detectChanges();

    expect(element.querySelector('output')!.textContent).toBe('2');
    expect(element.querySelector<HTMLInputElement>('input[name="reason"]')!.value).toBe(
      'Complaint',
    );
    expect(confirm().textContent!.trim()).toBe('Cancel 2');
    confirm().click();
    expect(closed).toEqual([{ qty: 2, reason: 'Complaint' }]);
  });

  it('has no stepper for a single piece', () => {
    const { element } = render(1);
    expect(element.querySelector('.mcrs-cancel-stepper')).toBeNull();
  });
});

describe('the cancellations log', () => {
  it('lists what was cancelled, why, by whom', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([cancellations]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/cancellations');
    const entry: CancelLogEntry = {
      id: 'c1',
      billId: 'b1',
      tableId: 't1',
      lineId: 'l1',
      orderId: 'o1',
      itemId: 'cola',
      name: 'Cola',
      priceCents: 350,
      qty: 2,
      reason: 'Wrong table',
      userId: 'u2',
      userName: 'Bert',
      cancelledAt: '2026-11-30T12:00:00.000Z',
    };
    http.expectOne('/api/cancellations/log').flush({ entries: [entry] });
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    const page = harness.routeNativeElement as HTMLElement;

    expect(page.querySelector('.mcrs-cancel-log-what')!.textContent).toBe('2 × Cola');
    expect(page.querySelector('.mcrs-cancel-log-sum')!.textContent).toBe('−7.00');
    expect(page.querySelector('.mcrs-cancel-log-reason')!.textContent).toBe('Wrong table');
    expect(page.querySelector('.mcrs-cancel-log-who')!.textContent).toContain('Bert');
  });
});

describe('the cancellations log of a period', () => {
  const FROM = '2026-11-29T22:00:00.000Z';
  const TO = '2026-11-30T22:40:00.000Z';
  async function openLog(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([cancellations]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
    };
    return { http, harness, settle, page: () => harness.routeNativeElement as HTMLElement };
  }

  it('asks for the period in the address, shows it, and Show all goes back', async () => {
    const { http, settle, page } = await openLog(`/admin/cancellations?from=${FROM}&to=${TO}`);
    http
      .expectOne(
        (r) =>
          r.url === '/api/cancellations/log' &&
          r.params.get('from') === FROM &&
          r.params.get('to') === TO,
      )
      .flush({ entries: [] });
    await settle();
    expect(page().querySelector('.mcrs-cancel-log-period')).not.toBeNull();

    (page().querySelector('.mcrs-cancel-log-all') as HTMLButtonElement).click();
    await settle();
    http
      .expectOne((r) => r.url === '/api/cancellations/log' && r.params.keys().length === 0)
      .flush({ entries: [] });
    await settle();
    expect(page().querySelector('.mcrs-cancel-log-period')).toBeNull();
  });

  it('takes a period without a start (the first closing): everything until then', async () => {
    const { http, settle, page } = await openLog(`/admin/cancellations?to=${TO}`);
    http
      .expectOne(
        (r) =>
          r.url === '/api/cancellations/log' && !r.params.has('from') && r.params.get('to') === TO,
      )
      .flush({ entries: [] });
    await settle();
    expect(page().querySelector('.mcrs-cancel-log-period')).not.toBeNull();
  });

  it('ignores a broken period in the address', async () => {
    const { http } = await openLog('/admin/cancellations?from=x&to=y');
    http
      .expectOne((r) => r.url === '/api/cancellations/log' && r.params.keys().length === 0)
      .flush({ entries: [] });
  });
});

describe('the cancellations figures of a closing', () => {
  const closing = (figures: Record<string, unknown>): TillClosing => ({
    id: 'c1',
    from: null,
    to: '2026-11-30T22:40:00.000Z',
    closedBy: { id: '1', name: 'Anna' },
    openBills: 0,
    backup: null,
    figures,
  });
  function show(value: TillClosing) {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([cancellations]),
        { provide: TILL_CLOSING, useValue: value },
      ],
    });
    const fixture = TestBed.createComponent(ClosingFigures);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows pieces and value of the period', () => {
    const element = show(closing({ cancellations: { count: 3, cents: 1250 } }));
    expect(element.textContent).toContain('3');
    expect(element.textContent).toContain('12.50');
  });

  it('shows nothing when the closing has no such figures', () => {
    expect(show(closing({})).querySelector('.mcrs-cancel-figures')).toBeNull();
  });
});

describe('the cancellations link on a closing of the till (slot till.closing.links)', () => {
  function link(from: string | null, to: string): string {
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
      providers: [
        provideClientModules([cancellations]),
        { provide: TILL_CLOSING, useValue: closing },
      ],
    });
    const fixture = TestBed.createComponent(ClosingLogLink);
    fixture.detectChanges();
    const anchor = (fixture.nativeElement as HTMLElement).querySelector('a')!;
    expect(anchor.textContent!.trim()).toBe('Cancellations');
    return anchor.getAttribute('href')!;
  }

  it('is what the module puts on every closing', () => {
    expect(cancellations.slots).toContainEqual(
      expect.objectContaining({ slot: 'till.closing.links', component: ClosingLogLink }),
    );
  });

  it('opens the log of exactly the period of the closing', () => {
    expect(link('2026-11-29T22:00:00.000Z', '2026-11-30T22:40:00.000Z')).toBe(
      '/admin/cancellations?from=2026-11-29T22:00:00.000Z&to=2026-11-30T22:40:00.000Z',
    );
  });

  it('opens everything until the first closing, which has no start', () => {
    expect(link(null, '2026-11-29T22:00:00.000Z')).toBe(
      '/admin/cancellations?to=2026-11-29T22:00:00.000Z',
    );
  });
});
