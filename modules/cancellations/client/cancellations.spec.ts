import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Injector, computed, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  BILL_CONTEXT,
  DIALOG_DATA,
  DIALOG_REF,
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
  type TillClosing,
  type CancelLogEntry,
  type ConfirmOptions,
  type DialogOptions,
  type DialogService,
} from '@mcrs/shared';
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
/** The bill on screen (`BILL_CONTEXT`), as the bill view of the orders module provides it. */
class FakeBill implements BillContext {
  readonly tableId = signal('t1');
  readonly tableLabel = signal('B1');
  readonly billId = signal<string | null>('b1');
  readonly sentCents = signal(0);
  readonly sentLines = signal<BillLine[]>([]);
  readonly newCount = signal(0);
  readonly pending = signal(false);
  readonly lines = signal<BillLine[]>([]);
  /** What reload() loads; null keeps the lines. */
  next: BillLine[] | null = null;
  reloads = 0;
  async reload(): Promise<void> {
    this.reloads++;
    if (this.next !== null) this.lines.set(this.next);
  }
}

/**
 * A stand-in for the bill view of the orders module (spec 13.3, 13.7), which this module never
 * imports: the sent lines merged into rows (`mergeLines`), each row with the slot
 * `bill.line.actions` and its own `BILL_LINE` naming all its lines.
 */
@Component({
  selector: 'mcrs-test-bill',
  imports: [SlotOutlet],
  template: `
    @for (row of rows(); track row.key) {
      <p class="row">
        <span class="name">{{ row.qty }} × {{ row.name }}</span>
        <mcrs-slot name="bill.line.actions" [injector]="row.injector" />
      </p>
    }
  `,
})
class BillView {
  private readonly bill = inject(BILL_CONTEXT) as FakeBill;
  private readonly injector = inject(Injector);
  protected readonly rows = computed(() =>
    mergeLines(this.bill.lines().map((line) => ({ ...line, lineIds: [line.id] }))).map((line) => ({
      key: line.lineIds.join(),
      qty: line.qty,
      name: line.name,
      injector: billLineInjector(
        {
          lineIds: line.lineIds,
          itemId: line.itemId,
          name: line.name,
          qty: line.qty,
          priceCents: line.priceCents,
          note: line.note,
          ...(line.kind === 'discount' ? { kind: 'discount' as const } : {}),
        },
        this.injector,
      ),
    })),
  );
}

function openBill(lines: BillLine[]) {
  const dialogs = new FakeDialogs();
  const bill = new FakeBill();
  bill.lines.set(lines);
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([cancellations]),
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
  const page = () => fixture.nativeElement as HTMLElement;
  const buttons = () => [...page().querySelectorAll<HTMLButtonElement>('.mcrs-cancel-button')];
  return { http, dialogs, bill, settle, page, buttons };
}

describe('cancelling sent lines', () => {
  it('offers Cancel on every sent row, for all lines behind a merged row', async () => {
    const { http, dialogs, bill, settle, page, buttons } = openBill([
      line('l1', 'o1'),
      line('l2', 'o1', { itemId: 'beer', name: 'Beer' }),
      line('l3', 'o2', { qty: 2 }),
    ]);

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
    bill.next = [line('l1', 'o1'), line('l2', 'o1', { itemId: 'beer', name: 'Beer' })];
    post.flush({ cancelled: {} });
    await settle();

    // The bill is loaded again and shows what is left.
    expect(bill.reloads).toBe(1);
    const rows = [...page().querySelectorAll('.row .name')];
    expect(rows.map((r) => r.textContent!.trim())).toEqual(['1 × Cola', '1 × Beer']);
  });

  it('offers no Cancel on a discount line (#228)', async () => {
    const { buttons } = openBill([
      line('l1', 'o1'),
      line('d1', 'o2', { itemId: 'discount', name: 'Staff', priceCents: -100, kind: 'discount' }),
    ]);

    expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual(['Cancel Cola']);
  });

  it('does nothing when the dialog is closed, and says when the bill was paid meanwhile', async () => {
    const { http, dialogs, bill, settle, page, buttons } = openBill([line('l1', 'o1')]);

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
    expect(bill.reloads).toBe(0); // the message stays; the bill shows the news when opened again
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
    number: 1,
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
      number: 1,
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

describe('the rules on the bill and in the dialog (#241)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const config = (over: object = {}) => ({
    mayCancel: true,
    onlyQuickReasons: false,
    quickReasons: null,
    ...over,
  });

  it('takes Cancel away from a waiter who may not cancel', async () => {
    const { http, settle, buttons } = openBill([line('l1', 'o1')]);

    http.expectOne('/api/cancellations/config').flush(config({ mayCancel: false }));
    await settle();

    expect(buttons()).toEqual([]);
  });

  it('takes Cancel away when the feature is off', async () => {
    const { settle, buttons } = openBill([line('l1', 'o1')]);

    TestBed.inject(FeatureFlags).setChoice('cancellations.use', false);
    await settle();

    expect(buttons()).toEqual([]);
  });

  it('gives the dialog the quick reasons of the admin', async () => {
    const { http, dialogs, settle, buttons } = openBill([line('l1', 'o1')]);
    http
      .expectOne('/api/cancellations/config')
      .flush(config({ onlyQuickReasons: true, quickReasons: ['Spilled'] }));
    await settle();

    buttons()[0]!.click();
    await settle();

    expect(dialogs.opened[0]!.options!.data).toEqual({
      name: 'Cola',
      qty: 1,
      onlyQuickReasons: true,
      quickReasons: ['Spilled'],
    });
  });

  it('says when the line was sent too long ago', async () => {
    const { http, dialogs, settle, page, buttons } = openBill([line('l1', 'o1')]);
    dialogs.next = { qty: 1, reason: 'x' };

    buttons()[0]!.click();
    await settle();
    http
      .expectOne('/api/cancellations')
      .flush({ error: { code: 'cancellations.tooLate' } }, { status: 409, statusText: 'Conflict' });
    await settle();

    expect(page().querySelector('.mcrs-cancel-error')!.textContent).toContain('too long ago');
  });

  it('shows only the quick reasons, without free text, when the admin wants that', () => {
    const closed: unknown[] = [];
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([cancellations]),
        {
          provide: DIALOG_DATA,
          useValue: { name: 'Cola', qty: 1, onlyQuickReasons: true, quickReasons: ['Spilled'] },
        },
        { provide: DIALOG_REF, useValue: { close: (value: unknown) => closed.push(value) } },
      ],
    });
    const fixture = TestBed.createComponent(CancelDialog);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('input[name="reason"]')).toBeNull();
    const chips = [...element.querySelectorAll<HTMLButtonElement>('.mcrs-cancel-chip')];
    expect(chips.map((chip) => chip.textContent!.trim())).toEqual(['Spilled']);
    chips[0]!.click();
    fixture.detectChanges();
    expect(chips[0]!.getAttribute('aria-pressed')).toBe('true');
    element.querySelector<HTMLButtonElement>('.mcrs-cancel-confirm')!.click();
    expect(closed).toEqual([{ qty: 1, reason: 'Spilled' }]);
  });
});

describe('the rules on the admin page (#241)', () => {
  async function openRules(values: object = {}) {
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
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();
      harness.detectChanges();
    };
    http
      .expectOne('/api/settings/cancellations')
      .flush({ moduleId: 'cancellations', values, source: 'stored' });
    await settle();
    const page = () => harness.routeNativeElement as HTMLElement;
    const get = <T extends HTMLElement>(selector: string) => page().querySelector<T>(selector)!;
    const type = async (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle();
    };
    const reasons = () =>
      [...page().querySelectorAll<HTMLInputElement>('.mcrs-cancel-reason-text')].map(
        (input) => input.value,
      );
    const save = async () => {
      get<HTMLButtonElement>('.mcrs-cancel-save').click();
      await settle();
    };
    return { http, settle, page, get, type, reasons, save };
  }

  it('starts with the four reasons of before, and saves them unchanged', async () => {
    const { http, reasons, save } = await openRules();
    const four = ['Wrong item', 'Wrong table', 'Guest changed their mind', 'Complaint'];
    expect(reasons()).toEqual(four);

    await save();

    const put = http.expectOne('/api/settings/cancellations');
    expect(put.request.body).toEqual({
      values: { waitersMayCancel: true, onlyQuickReasons: false, quickReasons: four },
    });
  });

  it('adds, renames, moves and removes reasons and saves the rules', async () => {
    const { http, get, type, reasons, save, page, settle } = await openRules({
      quickReasons: ['A', 'B'],
    });

    await type(get<HTMLInputElement>('.mcrs-cancel-new'), 'C');
    get<HTMLButtonElement>('.mcrs-cancel-add-button').click();
    await settle();
    page().querySelectorAll<HTMLButtonElement>('.mcrs-cancel-down')[0]!.click();
    await settle();
    page().querySelectorAll<HTMLButtonElement>('.mcrs-cancel-delete')[0]!.click();
    await settle();
    await type(page().querySelector<HTMLInputElement>('.mcrs-cancel-reason-text')!, 'A2');
    get<HTMLInputElement>('.mcrs-cancel-waiters').click();
    get<HTMLInputElement>('.mcrs-cancel-only').click();
    await type(get<HTMLInputElement>('.mcrs-cancel-minutes'), '15');
    expect(reasons()).toEqual(['A2', 'C']);
    await save();

    expect(http.expectOne('/api/settings/cancellations').request.body).toEqual({
      values: {
        waitersMayCancel: false,
        onlyQuickReasons: true,
        waiterMinutes: 15,
        quickReasons: ['A2', 'C'],
      },
    });
  });

  it('does not save minutes that are not 1 to 1440', async () => {
    const { http, get, type, save, page } = await openRules();

    for (const wrong of ['0', '1441', '1.5', 'x']) {
      await type(get<HTMLInputElement>('.mcrs-cancel-minutes'), wrong);
      await save();
      http.expectNone('/api/settings/cancellations');
      expect(page().querySelector('[role="alert"]')!.textContent).toContain('1 to 1440');
    }
  });
});
