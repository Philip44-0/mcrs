import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideLocationMocks } from '@angular/common/testing';
import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  DIALOG_SERVICE,
  FeatureFlags,
  provideClientModules,
  type ClientModule,
} from '@mcrs/core-client';
import type { ConfirmOptions, DialogOptions, DialogService, TableBill } from '@mcrs/shared';
import { BillBar, tableOf } from './bill-bar';
import { DraftService, lineKey } from './draft.service';
import { NoteDialog } from './note-dialog';
import orders from './index';

/** Stands in for the item list of the catalog module. */
@Component({ template: `<p class="items">items</p>` })
class Items {}
const catalog: ClientModule = {
  id: 'catalog',
  routes: [
    {
      area: 'waiter',
      path: 't/:tableId/c/:categoryId/s/:subId',
      loadComponent: () => Promise.resolve(Items),
    },
    { area: 'waiter', path: 't/:tableId', loadComponent: () => Promise.resolve(Items) },
  ],
};

const cola = { id: 'i1', name: 'Cola', priceCents: 350 };
const water = { id: 'i2', name: 'Water', priceCents: 200 };
const sent: TableBill = {
  table: { id: 't1', label: 'B1' },
  bill: {
    id: 'b1',
    status: 'open',
    lines: [
      {
        id: 'l1',
        orderId: 'o1',
        itemId: 'i9',
        name: 'Beer',
        priceCents: 400,
        qty: 2,
        note: 'no foam',
      },
    ],
  },
};

/** A dialog service that records what is opened and answers with `next`. */
class FakeDialogs implements DialogService {
  opened: Array<{ component: unknown; options?: DialogOptions }> = [];
  next: unknown;
  open<R>(component: unknown, options?: DialogOptions) {
    this.opened.push({ component, options });
    return { closed: Promise.resolve(this.next as R), close() {} };
  }
  confirmed: ConfirmOptions[] = [];
  confirmAnswer = true;
  confirm(options: ConfirmOptions) {
    this.confirmed.push(options);
    return Promise.resolve(this.confirmAnswer);
  }
  close() {}
}

async function start() {
  const dialogs = new FakeDialogs();
  localStorage.clear();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders, catalog]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideLocationMocks(),
      { provide: DIALOG_SERVICE, useValue: dialogs },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  TestBed.inject(Router).setUpLocationChangeListener();
  const draft = TestBed.inject(DraftService);
  const bar = TestBed.createComponent(BillBar);

  /** Answers the bill requests with `answer` and renders. */
  async function settle(answer: TableBill = sent) {
    for (let round = 0; round < 3; round++) {
      await new Promise((resolve) => setTimeout(resolve));
      for (const request of http.match(
        (r) => r.method === 'GET' && r.url.startsWith('/api/orders/bills/'),
      ))
        request.flush(answer);
    }
    await harness.fixture.whenStable();
    harness.detectChanges();
    bar.detectChanges();
  }
  async function go(url: string, answer?: TableBill) {
    const navigation = harness.navigateByUrl(url);
    await settle(answer);
    await navigation;
    await settle(answer);
  }
  const page = () => harness.routeNativeElement as HTMLElement;
  const barElement = () => bar.nativeElement as HTMLElement;
  const url = () => TestBed.inject(Router).url;
  return { http, harness, draft, dialogs, go, settle, page, barElement, url };
}

describe('the bill bar', () => {
  afterEach(() => localStorage.clear());

  it('is shown below a table with the new pieces and the total, and opens the bill', async () => {
    const { draft, go, barElement } = await start();
    draft.add('t1', cola);
    draft.add('t1', cola);
    draft.add('t1', water);

    await go('/waiter/t/t1/c/c1/s/s1');

    const link = barElement().querySelector('a.mcrs-orders-bar')!;
    expect(link.getAttribute('href')).toBe('/waiter/t/t1/bill');
    expect(link.querySelector('.mcrs-orders-bar-count')!.textContent).toBe('3 new');
    // sent 2 × 4.00 plus new 2 × 3.50 + 2.00
    expect(link.querySelector('.mcrs-orders-bar-total')!.textContent).toBe('17.00');
  });

  it('follows the draft at once', async () => {
    const { draft, go, barElement, settle } = await start();
    await go('/waiter/t/t1/c/c1/s/s1', { table: sent.table, bill: null });
    expect(barElement().querySelector('.mcrs-orders-bar-total')!.textContent).toBe('0.00');

    draft.add('t1', water);
    await settle();

    expect(barElement().querySelector('.mcrs-orders-bar-count')!.textContent).toBe('1 new');
    expect(barElement().querySelector('.mcrs-orders-bar-total')!.textContent).toBe('2.00');
  });

  it('is hidden outside a table and on the bill itself', async () => {
    const { go, barElement } = await start();

    await go('/waiter/tables');
    expect(barElement().querySelector('a')).toBeNull();
    await go('/waiter/t/t1/bill');
    expect(barElement().querySelector('a')).toBeNull();
  });

  it('finds the table in the address', () => {
    expect(tableOf('/waiter/t/t1')).toEqual({ tableId: 't1', onBill: false });
    expect(tableOf('/waiter/t/t1/c/c1/s/s1?x=1')).toEqual({ tableId: 't1', onBill: false });
    expect(tableOf('/waiter/t/t1/bill')).toEqual({ tableId: 't1', onBill: true });
    expect(tableOf('/waiter/tables')).toBeNull();
    expect(tableOf('/admin/tables')).toBeNull();
  });
});

describe('the bill view', () => {
  afterEach(() => localStorage.clear());

  it('shows the same item sent in several orders as one line', async () => {
    const { go, page } = await start();
    const beer = sent.bill!.lines[0]!;

    await go('/waiter/t/t1/bill', {
      ...sent,
      bill: {
        ...sent.bill!,
        lines: [
          {
            ...beer,
            id: 'l1',
            orderId: 'o1',
            itemId: 'i1',
            name: 'Cola',
            priceCents: 350,
            qty: 1,
            note: null,
          },
          beer,
          {
            ...beer,
            id: 'l3',
            orderId: 'o2',
            itemId: 'i1',
            name: 'Cola',
            priceCents: 350,
            qty: 1,
            note: null,
          },
        ],
      },
    });

    const sentLines = [...page().querySelectorAll('.mcrs-orders-sent-line')];
    expect(
      sentLines.map((l) =>
        [...l.querySelectorAll('span')].map((span) => span.textContent!.trim()).join(' '),
      ),
    ).toEqual(['2 × Cola 7.00', '2 × Beer no foam 8.00']);
    expect(page().querySelector('.mcrs-orders-total-sum')!.textContent).toBe('15.00');
  });

  it('shows the new lines and, separately, the sent ones with the total', async () => {
    const { draft, go, page } = await start();
    draft.add('t1', cola);
    draft.add('t1', cola);

    await go('/waiter/t/t1/bill');

    expect(page().querySelector('h1')!.textContent).toBe('B1');
    const newLines = [...page().querySelectorAll('.mcrs-orders-draft-line')];
    expect(newLines.map((l) => l.querySelector('.mcrs-orders-line-name')!.textContent)).toEqual([
      'Cola',
    ]);
    expect(newLines[0]!.querySelector('.mcrs-orders-qty')!.textContent).toBe('2');
    expect(newLines[0]!.querySelector('.mcrs-orders-line-sum')!.textContent).toBe('7.00');
    const sentLines = [...page().querySelectorAll('.mcrs-orders-sent-line')];
    expect(
      sentLines.map((l) =>
        [...l.querySelectorAll('span')].map((span) => span.textContent!.trim()).join(' '),
      ),
    ).toEqual(['2 × Beer no foam 8.00']);
    expect(sentLines[0]!.querySelector('button')).toBeNull(); // sent lines cannot be changed
    expect(page().querySelector('.mcrs-orders-total-sum')!.textContent).toBe('15.00');
  });

  it('changes new lines with plus and minus; at 0 the line disappears', async () => {
    const { draft, go, page, settle } = await start();
    draft.add('t1', cola);
    draft.add('t1', water);
    await go('/waiter/t/t1/bill');
    const button = (name: string, which: 'plus' | 'minus') =>
      [...page().querySelectorAll('.mcrs-orders-draft-line')]
        .find((l) => l.querySelector('.mcrs-orders-line-name')!.textContent === name)!
        .querySelector<HTMLButtonElement>(`.mcrs-orders-${which}`)!;

    button('Cola', 'plus').click();
    await settle();
    expect(draft.quantity('t1', 'i1')).toBe(2);
    expect(button('Cola', 'minus').getAttribute('aria-label')).toBe('One less Cola');

    button('Water', 'minus').click();
    await settle();

    expect(draft.lines('t1').map((l) => l.name)).toEqual(['Cola']);
    expect(page().querySelectorAll('.mcrs-orders-draft-line')).toHaveLength(1);
    expect(page().querySelector('.mcrs-orders-total-sum')!.textContent).toBe('15.00');
  });

  it('says so when there is nothing new', async () => {
    const { go, page } = await start();

    await go('/waiter/t/t1/bill', { table: sent.table, bill: null });

    expect(page().textContent).toContain('Nothing new yet.');
    expect(page().querySelector('.mcrs-orders-sent-line')).toBeNull();
  });

  it('goes back to the sub-category the waiter came from', async () => {
    const { go, page, settle, url } = await start();
    await go('/waiter/t/t1/c/c1/s/s1');
    await go('/waiter/t/t1/bill');

    page().querySelector<HTMLButtonElement>('.mcrs-orders-back')!.click();
    await settle();

    expect(url()).toBe('/waiter/t/t1/c/c1/s/s1');
  });

  it('goes to the menu of the table when the bill was opened directly', async () => {
    const { go, page, settle, url } = await start();
    await go('/waiter/t/t1/bill');

    page().querySelector<HTMLButtonElement>('.mcrs-orders-back')!.click();
    await settle();

    expect(url()).toBe('/waiter/t/t1');
  });

  it('gives a line a note through a dialog', async () => {
    const { draft, dialogs, go, page, settle } = await start();
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');
    dialogs.next = { note: '  no ice  ', single: false };

    page().querySelector<HTMLButtonElement>('.mcrs-orders-note')!.click();
    await settle();

    expect(dialogs.opened[0]!.component).toBe(NoteDialog);
    expect(dialogs.opened[0]!.options!.data).toEqual({ name: 'Cola', note: undefined, qty: 1 });
    expect(draft.lines('t1')).toEqual([
      { itemId: 'i1', name: 'Cola', priceCents: 350, qty: 1, note: 'no ice' },
    ]);
    expect(
      page().querySelector('.mcrs-orders-draft-line .mcrs-orders-line-note')!.textContent,
    ).toBe('no ice');
    expect(page().querySelector('.mcrs-orders-note')!.textContent).toContain('Change the note');
  });

  it('keeps lines with different notes apart and can give a note to one piece only', async () => {
    const { draft, dialogs, go, page, settle } = await start();
    draft.add('t1', cola);
    draft.add('t1', cola);
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');
    dialogs.next = { note: 'no ice', single: true };

    page().querySelector<HTMLButtonElement>('.mcrs-orders-note')!.click();
    await settle();

    expect(draft.lines('t1').map((l) => [l.qty, l.note])).toEqual([
      [2, undefined],
      [1, 'no ice'],
    ]);
    expect(page().querySelectorAll('.mcrs-orders-draft-line')).toHaveLength(2);
    expect(draft.quantity('t1', 'i1')).toBe(3);

    // A tap in the menu goes to the line without a note.
    draft.add('t1', cola);
    expect(draft.lines('t1').map((l) => [l.qty, l.note])).toEqual([
      [3, undefined],
      [1, 'no ice'],
    ]);
  });

  it('does nothing when the note dialog is dismissed', async () => {
    const { draft, dialogs, go, page, settle } = await start();
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');
    dialogs.next = undefined;

    page().querySelector<HTMLButtonElement>('.mcrs-orders-note')!.click();
    await settle();

    expect(draft.lines('t1')).toEqual([{ itemId: 'i1', name: 'Cola', priceCents: 350, qty: 1 }]);
  });

  it('sends the new lines as one order and clears the draft when the server confirms', async () => {
    const { draft, http, go, page, settle } = await start();
    draft.add('t1', cola);
    draft.add('t1', cola);
    draft.add('t1', water);
    draft.setNote('t1', `i2\u0000`, 'warm');
    await go('/waiter/t/t1/bill');

    page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const request = http.expectOne('/api/orders/bills/t1/orders');
    expect(request.request.method).toBe('POST');
    expect(request.request.body.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(request.request.body.lines).toEqual([
      { itemId: 'i1', qty: 2 },
      { itemId: 'i2', qty: 1, note: 'warm' },
    ]);
    expect(page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.disabled).toBe(true);
    request.flush({ order: {} }, { status: 201, statusText: 'Created' });
    await settle(); // the bill is loaded again

    expect(draft.lines('t1')).toEqual([]);
    expect(page().querySelector('[role="status"]')!.textContent).toContain('Sent.');
    expect(page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.disabled).toBe(true);
  });

  it('keeps the draft and names the item when the server refuses', async () => {
    const { draft, http, go, page, settle } = await start();
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');

    page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne('/api/orders/bills/t1/orders')
      .flush(
        { error: { code: 'stock.soldOut', message: 'x', details: { itemId: 'i1' } } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();

    expect(draft.lines('t1')).toHaveLength(1);
    expect(page().querySelector('.mcrs-orders-send-error')!.textContent).toContain(
      'Cola is sold out.',
    );
    expect(page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.disabled).toBe(false);
  });

  it('says how many are left when the stock is not enough', async () => {
    const { draft, http, go, page, settle } = await start();
    draft.add('t1', cola);
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');

    page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne('/api/orders/bills/t1/orders')
      .flush(
        { error: { code: 'stock.soldOut', details: { itemId: 'i1', remaining: 1 } } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();

    expect(page().querySelector('.mcrs-orders-send-error')!.textContent).toContain(
      'Only 1 × Cola left.',
    );
  });

  it('names what the refusal names, such as the item of a choice (#180)', async () => {
    const { draft, http, go, page, settle } = await start();
    draft.add('t1', cola);
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');

    page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    http.expectOne('/api/orders/bills/t1/orders').flush(
      {
        error: {
          code: 'stock.soldOut',
          details: { itemId: 'i1', remaining: 1, name: 'Lemonade' },
        },
      },
      { status: 409, statusText: 'Conflict' },
    );
    await settle();

    expect(page().querySelector('.mcrs-orders-send-error')!.textContent).toContain(
      'Only 1 × Lemonade left.',
    );
  });

  it('cannot send an empty draft', async () => {
    const { go, page } = await start();
    await go('/waiter/t/t1/bill', { table: sent.table, bill: null });

    expect(page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.disabled).toBe(true);
  });

  it('sends the same order again after a lost answer, and keeps lines added meanwhile', async () => {
    const { draft, http, go, page, settle } = await start();
    draft.add('t1', cola);
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');
    const sendButton = () => page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!;

    sendButton().click();
    await new Promise((resolve) => setTimeout(resolve));
    const first = http.expectOne('/api/orders/bills/t1/orders');
    // The connection drops: the server may or may not have stored the order.
    first.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
    await settle();

    expect(page().querySelector('.mcrs-orders-send-error')!.textContent).toContain(
      'did not answer',
    );
    expect(draft.lines('t1')).toHaveLength(1);
    expect(sendButton().textContent!.trim()).toBe('Send again');
    // The error says it already; the general hint is only shown without it (e.g. after a refresh).
    expect(page().querySelector('.mcrs-orders-pending')).toBeNull();

    // Meanwhile the waiter adds a water; "Send again" repeats only the first order.
    draft.add('t1', water);
    await settle();
    sendButton().click();
    await new Promise((resolve) => setTimeout(resolve));
    const again = http.expectOne('/api/orders/bills/t1/orders');
    expect(again.request.body).toEqual(first.request.body);
    again.flush({ order: {} }, { status: 200, statusText: 'OK' });
    await settle();

    expect(draft.pending('t1')).toBeNull();
    expect(draft.lines('t1')).toEqual([{ itemId: 'i2', name: 'Water', priceCents: 200, qty: 1 }]);
    expect(sendButton().textContent!.trim()).toBe('Send');

    // The next order gets a new id.
    sendButton().click();
    await new Promise((resolve) => setTimeout(resolve));
    const next = http.expectOne('/api/orders/bills/t1/orders');
    expect(next.request.body.id).not.toBe(first.request.body.id);
    expect(next.request.body.lines).toEqual([{ itemId: 'i2', qty: 1 }]);
    next.flush({ order: {} }, { status: 201, statusText: 'Created' });
    await settle();
  });

  it('keeps the pending order after a server error too, but starts afresh after a refusal', async () => {
    const { draft, http, go, page, settle } = await start();
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');
    const click = async () => {
      page().querySelector<HTMLButtonElement>('.mcrs-orders-send')!.click();
      await new Promise((resolve) => setTimeout(resolve));
      return http.expectOne('/api/orders/bills/t1/orders');
    };

    const first = await click();
    first.flush({ error: { code: 'internal' } }, { status: 502, statusText: 'Bad Gateway' });
    await settle();
    expect(draft.pending('t1')!.id).toBe(first.request.body.id);

    const second = await click();
    expect(second.request.body.id).toBe(first.request.body.id);
    second.flush(
      { error: { code: 'stock.soldOut', details: { itemId: 'i1' } } },
      { status: 409, statusText: 'Conflict' },
    );
    await settle();
    expect(draft.pending('t1')).toBeNull();
    expect(draft.lines('t1')).toHaveLength(1);

    const third = await click();
    expect(third.request.body.id).not.toBe(first.request.body.id);
    third.flush({ order: {} }, { status: 201, statusText: 'Created' });
    await settle();
  });
});

describe('paying', () => {
  afterEach(() => localStorage.clear());

  const payButton = (page: HTMLElement) =>
    page.querySelector<HTMLButtonElement>('mcrs-slot[name="bill.footer.actions"] .mcrs-orders-pay');

  it('is offered in bill.footer.actions only when the table has an open bill', async () => {
    const { go, page } = await start();

    await go('/waiter/t/t1/bill', { table: sent.table, bill: null });
    expect(payButton(page())).toBeNull();

    await go('/waiter/t/t2/bill', { ...sent, table: { id: 't2', label: 'B2' } });
    expect(payButton(page())!.textContent!.trim()).toBe('Pay');
  });

  const inFooter = <T extends HTMLElement>(page: HTMLElement, selector: string) =>
    page.querySelector<T>(`mcrs-slot[name="bill.footer.actions"] ${selector}`);

  async function openPay() {
    const app = await start();
    await app.go('/waiter/t/t1/bill');
    payButton(app.page())!.click();
    await app.settle();
    const get = <T extends HTMLElement>(selector: string) => inFooter<T>(app.page(), selector)!;
    const type = async (selector: string, value: string) => {
      const input = get<HTMLInputElement>(selector);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await app.settle();
    };
    const confirm = () => get<HTMLButtonElement>('.mcrs-orders-pay-confirm');
    const text = (selector: string) =>
      inFooter(app.page(), selector)?.textContent!.replace(/\s+/g, ' ').trim() ?? null;
    const quick = async (label: string) => {
      [...app.page().querySelectorAll<HTMLButtonElement>('.mcrs-orders-quick button')]
        .find((button) => button.textContent!.trim() === label)!
        .click();
      await app.settle();
    };
    const leave = async () => {
      app.http.match('/api/orders/tables').forEach((r) => r.flush({ tables: [] }));
      await app.settle();
    };
    return { ...app, get, type, confirm, text, quick, leave };
  }

  it('shows the total, pays the exact amount with one more tap and returns', async () => {
    const { confirm, text, http, settle, leave, url } = await openPay();
    expect(text('.mcrs-orders-pay-total')).toContain('8.00');
    expect(text('.mcrs-orders-pay-change')).toBeNull();

    confirm().click();
    const request = http.expectOne('/api/orders/bills/b1/pay');
    expect(request.request.body).toEqual({});
    request.flush({ bill: { id: 'b1' } });
    await settle();
    await leave();

    expect(url()).toBe('/waiter/tables');
  });

  it('shows tip and change before paying, and the change until Done (#188)', async () => {
    const { type, confirm, text, get, http, settle, leave, url } = await openPay();

    await type('.mcrs-orders-pay-agreed', '10');
    await type('.mcrs-orders-pay-received', '20');
    expect(text('.mcrs-orders-pay-tip')).toContain('2.00');
    expect(text('.mcrs-orders-pay-change')).toContain('10.00');

    confirm().click();
    const request = http.expectOne('/api/orders/bills/b1/pay');
    expect(request.request.body).toEqual({ tipCents: 200 });
    request.flush({ bill: { id: 'b1' } });
    await settle({ table: sent.table, bill: null });

    expect(url()).toBe('/waiter/t/t1/bill');
    expect(text('.mcrs-orders-pay-done')).toContain('10.00');

    get<HTMLButtonElement>('.mcrs-orders-pay-finish').click();
    await settle();
    await leave();
    expect(url()).toBe('/waiter/tables');
  });

  it('offers quick amounts, reads a comma, and takes no amount that is too small (#188)', async () => {
    const { type, confirm, text, quick } = await openPay();

    await quick('20');
    expect(text('.mcrs-orders-pay-change')).toContain('12.00');
    await quick('Exact');
    expect(text('.mcrs-orders-pay-change')).toContain('0.00');
    await type('.mcrs-orders-pay-received', '8,50');
    expect(text('.mcrs-orders-pay-change')).toContain('0.50');

    for (const [agreed, received] of [
      ['7', ''],
      ['', '5'],
      ['10', '9'],
      ['abc', ''],
    ]) {
      await type('.mcrs-orders-pay-agreed', agreed!);
      await type('.mcrs-orders-pay-received', received!);
      expect(confirm().disabled).toBe(true);
    }
  });

  it('names new pieces that were not sent, and discards them after paying', async () => {
    const { go, page, http, settle, draft } = await start();
    draft.add('t1', cola);
    draft.add('t1', water);
    await go('/waiter/t/t1/bill');

    payButton(page())!.click();
    await settle();
    expect(inFooter(page(), '.mcrs-orders-pay-panel')!.textContent).toContain(
      '2 new pieces were not sent; they will be discarded.',
    );
    inFooter(page(), '.mcrs-orders-pay-confirm')!.click();
    http.expectOne('/api/orders/bills/b1/pay').flush({ bill: { id: 'b1' } });
    await settle();

    expect(draft.lines('t1')).toEqual([]);
  });

  it('does nothing when the waiter cancels', async () => {
    const { get, http, settle, page } = await openPay();

    get<HTMLButtonElement>('.mcrs-orders-pay-cancel').click();
    await settle();

    http.expectNone('/api/orders/bills/b1/pay');
    expect(inFooter(page(), '.mcrs-orders-pay-panel')).toBeNull();
  });

  it('waits while an order is not confirmed yet', async () => {
    const { go, page, draft } = await start();
    draft.add('t1', cola);
    draft.beginSend('t1');

    await go('/waiter/t/t1/bill');

    expect(payButton(page())!.disabled).toBe(true);
  });

  it('says so when the bill was paid meanwhile, and loads it again', async () => {
    const { page, http, settle, confirm } = await openPay();

    confirm().click();
    http
      .expectOne('/api/orders/bills/b1/pay')
      .flush(
        { error: { code: 'orders.billPaid', message: 'x' } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle({ table: sent.table, bill: null });

    expect(page().textContent).toContain('This bill was paid already.');
  });
});

describe('noting a bill (#179)', () => {
  afterEach(() => localStorage.clear());

  const find = <T extends Element>(page: HTMLElement, selector: string) =>
    page.querySelector<T & HTMLElement>(`mcrs-slot[name="bill.footer.actions"] ${selector}`);

  async function openNote() {
    const app = await start();
    await app.go('/waiter/t/t1/bill');
    find<HTMLButtonElement>(app.page(), '.mcrs-orders-note-open')!.click();
    await app.settle();
    const input = () => find<HTMLInputElement>(app.page(), '.mcrs-orders-note-name')!;
    const confirm = () => find<HTMLButtonElement>(app.page(), '.mcrs-orders-note-confirm')!;
    const type = async (value: string) => {
      input().value = value;
      input().dispatchEvent(new Event('input'));
      await app.settle();
    };
    return { ...app, input, confirm, type };
  }

  it('is offered next to Pay, only with an open bill', async () => {
    const { go, page } = await start();
    await go('/waiter/t/t1/bill', { table: sent.table, bill: null });
    expect(find(page(), '.mcrs-orders-note-open')).toBeNull();
    await go('/waiter/t/t2/bill', { ...sent, table: { id: 't2', label: 'B2' } });
    expect(find(page(), '.mcrs-orders-note-open')!.textContent!.trim()).toBe('Note');
  });

  it('asks who pays, closes the bill under that name and returns to the tables', async () => {
    const { http, settle, confirm, type, url } = await openNote();
    expect(confirm().disabled).toBe(true);
    await type('   ');
    expect(confirm().disabled).toBe(true);
    await type(' Fire brigade ');

    confirm().click();
    await new Promise((resolve) => setTimeout(resolve));
    const request = http.expectOne('/api/orders/bills/b1/note');
    expect(request.request.body).toEqual({ name: 'Fire brigade' });
    request.flush({ bill: { id: 'b1' } });
    await settle();
    http.match('/api/orders/tables').forEach((r) => r.flush({ tables: [] }));
    await settle();

    expect(url()).toBe('/waiter/tables');
  });

  it('warns about new pieces that were not sent', async () => {
    const { draft, page, go, settle } = await start();
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');
    find<HTMLButtonElement>(page(), '.mcrs-orders-note-open')!.click();
    await settle();
    expect(page().textContent).toContain('1 new pieces were not sent');
  });

  it('can be closed again without doing anything', async () => {
    const { http, page, settle } = await openNote();
    find<HTMLButtonElement>(page(), '.mcrs-orders-note-cancel')!.click();
    await settle();
    expect(find(page(), '.mcrs-orders-note-name')).toBeNull();
    http.expectNone('/api/orders/bills/b1/note');
  });

  it('says so when the bill was closed meanwhile', async () => {
    const { http, settle, confirm, type, page } = await openNote();
    await type('Anna');
    confirm().click();
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne('/api/orders/bills/b1/note')
      .flush(
        { error: { code: 'orders.billPaid', message: 'x' } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle({ table: sent.table, bill: null });
    expect(page().textContent).toContain('This bill was paid already.');
  });
});

describe('paying a part of the bill (#210)', () => {
  afterEach(() => localStorage.clear());

  const beer = (id: string, qty: number) => ({
    id,
    orderId: `o-${id}`,
    itemId: 'i9',
    name: 'Beer',
    priceCents: 400,
    qty,
    note: null,
  });
  const billOf = (...lines: ReturnType<typeof beer>[]): TableBill => ({
    table: sent.table,
    bill: { id: 'b1', status: 'open', lines },
  });

  async function openParts(answer: TableBill = sent) {
    const app = await start();
    await app.go('/waiter/t/t1/bill', answer);
    app
      .page()
      .querySelector<HTMLButtonElement>('mcrs-slot[name="bill.footer.actions"] .mcrs-orders-pay')!
      .click();
    await app.settle(answer);
    const q = <T extends HTMLElement>(selector: string) =>
      app.page().querySelector<T>(`mcrs-slot[name="bill.footer.actions"] ${selector}`);
    const text = (selector: string) =>
      q(selector)?.textContent!.replace(/\s+/g, ' ').trim() ?? null;
    const some = async () => {
      q<HTMLButtonElement>('.mcrs-orders-pay-some')!.click();
      await app.settle(answer);
    };
    const more = async (row = 0) => {
      q<HTMLButtonElement>(
        `.mcrs-orders-part:nth-of-type(${row + 1}) .mcrs-orders-part-more`,
      )!.click();
      await app.settle(answer);
    };
    return { ...app, q, text, some, more, answer };
  }

  it('offers to choose items, and the total follows the choice', async () => {
    const { q, text, some, more } = await openParts();

    expect(q('.mcrs-orders-part')).toBeNull();
    await some();
    expect(text('.mcrs-orders-pay-total')).toContain('0.00');
    expect(q<HTMLButtonElement>('.mcrs-orders-pay-confirm')!.disabled).toBe(true);

    await more();
    expect(text('.mcrs-orders-pay-total')).toContain('4.00');
    expect(q<HTMLButtonElement>('.mcrs-orders-pay-confirm')!.disabled).toBe(false);
  });

  it('cannot take more pieces than the line has', async () => {
    const { q, text, some, more } = await openParts();
    await some();

    await more();
    await more();
    await more();

    expect(text('.mcrs-orders-pay-total')).toContain('8.00');
    expect(q<HTMLButtonElement>('.mcrs-orders-part-more')!.disabled).toBe(true);
  });

  it('pays the part, stays on the bill and says that the rest is open', async () => {
    const { q, text, some, more, http, settle, url, answer } = await openParts();
    await some();
    await more();

    q<HTMLButtonElement>('.mcrs-orders-pay-confirm')!.click();
    const request = http.expectOne('/api/orders/bills/b1/pay');
    expect(request.request.body).toEqual({ lines: [{ lineId: 'l1', qty: 1 }] });
    request.flush({ bill: { id: 'b2' } });
    await settle({
      ...answer,
      bill: { ...answer.bill!, lines: [{ ...answer.bill!.lines[0]!, qty: 1 }] },
    });

    expect(url()).toBe('/waiter/t/t1/bill');
    expect(q('.mcrs-orders-pay-panel')).toBeNull();
    expect(text('.mcrs-orders-pay-part-done')).toContain('4.00');
  });

  it('works out tip and change from the part, not from the whole bill', async () => {
    const { q, text, some, more, http, settle, answer } = await openParts();
    await some();
    await more();
    for (const [selector, value] of [
      ['.mcrs-orders-pay-agreed', '5'],
      ['.mcrs-orders-pay-received', '10'],
    ] as const) {
      const input = q<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await settle(answer);
    }
    expect(text('.mcrs-orders-pay-tip')).toContain('1.00');
    expect(text('.mcrs-orders-pay-change')).toContain('5.00');

    q<HTMLButtonElement>('.mcrs-orders-pay-confirm')!.click();
    const request = http.expectOne('/api/orders/bills/b1/pay');
    expect(request.request.body).toEqual({ tipCents: 100, lines: [{ lineId: 'l1', qty: 1 }] });
    request.flush({ bill: { id: 'b2' } });
    await settle(answer);

    // The change stays on screen until Finished, and then the bill is still there.
    expect(text('.mcrs-orders-pay-done')).toContain('5.00');
  });

  it('pays the whole bill when everything is chosen', async () => {
    const { q, some, more, http, settle } = await openParts();
    await some();
    await more();
    await more();

    q<HTMLButtonElement>('.mcrs-orders-pay-confirm')!.click();

    expect(http.expectOne('/api/orders/bills/b1/pay').request.body).toEqual({});
    await settle();
  });

  it('takes the pieces of a row from its stored lines, one after the other', async () => {
    const { q, some, more, http, settle } = await openParts(
      billOf(beer('l1', 1), beer('l2', 1), beer('l3', 1)),
    );
    await some();
    await more();
    await more();

    q<HTMLButtonElement>('.mcrs-orders-pay-confirm')!.click();

    expect(http.expectOne('/api/orders/bills/b1/pay').request.body).toEqual({
      lines: [
        { lineId: 'l1', qty: 1 },
        { lineId: 'l2', qty: 1 },
      ],
    });
    await settle();
  });

  it('keeps what was ordered but not sent when a part is paid', async () => {
    const app = await openParts();
    app.draft.add('t1', cola);
    await app.some();
    await app.more();

    app.q<HTMLButtonElement>('.mcrs-orders-pay-confirm')!.click();
    app.http.expectOne('/api/orders/bills/b1/pay').flush({ bill: { id: 'b2' } });
    await app.settle();

    expect(app.draft.lines('t1')).toHaveLength(1);
  });
});

describe('noting a part of the bill (#212)', () => {
  afterEach(() => localStorage.clear());

  const find = <T extends Element>(page: HTMLElement, selector: string) =>
    page.querySelector<T & HTMLElement>(`mcrs-slot[name="bill.footer.actions"] ${selector}`);

  async function openNote() {
    const app = await start();
    await app.go('/waiter/t/t1/bill');
    find<HTMLButtonElement>(app.page(), '.mcrs-orders-note-open')!.click();
    await app.settle();
    const q = <T extends HTMLElement>(selector: string) => find<T>(app.page(), selector)!;
    const type = async (value: string) => {
      q<HTMLInputElement>('.mcrs-orders-note-name').value = value;
      q<HTMLInputElement>('.mcrs-orders-note-name').dispatchEvent(new Event('input'));
      await app.settle();
    };
    const some = async () => {
      q<HTMLButtonElement>('.mcrs-orders-pay-some').click();
      await app.settle();
    };
    const more = async () => {
      q<HTMLButtonElement>('.mcrs-orders-part-more').click();
      await app.settle();
    };
    return { ...app, q, type, some, more };
  }

  it('offers the same choice of items as paying, and needs a choice and a name', async () => {
    const { q, type, some, more } = await openNote();

    expect(find(document.body, '.mcrs-orders-part')).toBeNull();
    await some();
    await type('Fire brigade');
    expect(q<HTMLButtonElement>('.mcrs-orders-note-confirm').disabled).toBe(true); // nothing chosen
    await more();
    expect(q<HTMLButtonElement>('.mcrs-orders-note-confirm').disabled).toBe(false);
    expect(q('.mcrs-orders-note-panel .mcrs-orders-pay-total').textContent).toContain('4.00');
  });

  it('notes the chosen pieces under the name, stays on the bill and says that the rest is open', async () => {
    const { q, type, some, more, http, settle, url } = await openNote();
    await some();
    await more();
    await type('Fire brigade');

    q<HTMLButtonElement>('.mcrs-orders-note-confirm').click();
    await new Promise((resolve) => setTimeout(resolve));
    const request = http.expectOne('/api/orders/bills/b1/note');
    expect(request.request.body).toEqual({
      name: 'Fire brigade',
      lines: [{ lineId: 'l1', qty: 1 }],
    });
    request.flush({ bill: { id: 'b2' } });
    await settle();

    expect(url()).toBe('/waiter/t/t1/bill');
    expect(q('.mcrs-orders-note-name')).toBeNull(); // panel closed
    expect(q('.mcrs-orders-pay-part-done').textContent).toContain('Fire brigade');
  });

  it('notes the whole bill when everything is chosen', async () => {
    const { q, type, some, more, http, settle } = await openNote();
    await some();
    await more();
    await more();
    await type('Fire brigade');

    q<HTMLButtonElement>('.mcrs-orders-note-confirm').click();
    await new Promise((resolve) => setTimeout(resolve));

    expect(http.expectOne('/api/orders/bills/b1/note').request.body).toEqual({
      name: 'Fire brigade',
    });
    await settle();
  });
});

describe('clearing all new lines of a table (#224)', () => {
  const clear = (page: HTMLElement) =>
    page.querySelector<HTMLButtonElement>('.mcrs-orders-clear-all');

  it('has no button while there is nothing new', async () => {
    const { go, page } = await start();
    await go('/waiter/t/t1/bill');
    expect(clear(page())).toBeNull();
  });

  it('asks first, and then clears every new line of this table at once', async () => {
    const { draft, dialogs, go, page, settle } = await start();
    draft.add('t1', cola);
    draft.add('t1', cola);
    draft.add('t1', water);
    draft.add('t2', cola); // another table
    await go('/waiter/t/t1/bill');

    clear(page())!.click();
    await settle();

    expect(dialogs.confirmed).toHaveLength(1);
    expect(dialogs.confirmed[0]).toMatchObject({
      title: 'Clear all new items of table B1?',
      message: 'They have not been sent and will be removed.',
      confirmLabel: 'Clear all',
      danger: true,
    });
    expect(draft.lines('t1')).toEqual([]);
    expect(draft.count('t2')).toBe(1);
    expect(clear(page())).toBeNull();
    expect(page().textContent).toContain('Beer'); // the sent lines stay
  });

  it('keeps everything when the warning is answered with Cancel', async () => {
    const { draft, dialogs, go, page, settle } = await start();
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');
    dialogs.confirmAnswer = false;

    clear(page())!.click();
    await settle();

    expect(dialogs.confirmed).toHaveLength(1);
    expect(draft.count('t1')).toBe(1);
  });
});

describe('moving a bill to another table (#227)', () => {
  const find = <T extends Element>(page: HTMLElement, selector: string) =>
    page.querySelector<T & HTMLElement>(`mcrs-slot[name="bill.footer.actions"] ${selector}`);
  /** What the sheet answers when everything moves (nothing was chosen item by item). */
  const whole = (table: { id: string; label: string; openBillId: string | null }) => ({
    table,
    sent: null,
    unsent: null,
    count: 0,
    totalCents: 0,
  });
  const b2 = whole({ id: 't2', label: 'B2', openBillId: null });
  const b2Open = whole({ id: 't2', label: 'B2', openBillId: 'b2' });

  async function open() {
    const app = await start();
    await app.go('/waiter/t/t1/bill');
    const move = () => find<HTMLButtonElement>(app.page(), '.mcrs-orders-move');
    /** Taps Move and gives what the sheet answers. */
    const tap = async (picked: unknown) => {
      app.dialogs.next = picked;
      move()!.click();
      await new Promise((resolve) => setTimeout(resolve));
    };
    return { ...app, move, tap };
  }

  it('is offered with an open bill only, and not while an order is on its way', async () => {
    const { go, page, move, draft, settle } = await open();
    expect(move()!.textContent!.trim()).toBe('Move');
    expect(move()!.disabled).toBe(false);

    draft.add('t1', cola);
    draft.beginSend('t1'); // sent, not confirmed
    await settle();
    expect(move()!.disabled).toBe(true);

    await go('/waiter/t/t2/bill', { table: { id: 't2', label: 'B2' }, bill: null });
    expect(find(page(), '.mcrs-orders-move')).toBeNull();
  });

  it('opens the table sheet for this table, and does nothing when it is dismissed', async () => {
    const { tap, dialogs, http, move } = await open();

    await tap(undefined);

    expect(dialogs.opened).toHaveLength(1);
    expect(dialogs.opened[0]?.options).toMatchObject({
      title: 'Move to which table?',
      data: { fromTableId: 't1' },
    });
    expect(dialogs.confirmed).toEqual([]);
    http.expectNone('/api/orders/bills/b1/move');
    expect(move()!.disabled).toBe(false);
  });

  it('moves the bill to a free table after a question, takes the draft along and lands there', async () => {
    const { tap, dialogs, http, draft, settle, url } = await open();
    draft.add('t1', cola);
    draft.add('t2', water);

    await tap(b2);

    expect(dialogs.confirmed[0]).toMatchObject({
      title: 'Move the bill of B1 to B2?',
      confirmLabel: 'Move',
    });
    const request = http.expectOne('/api/orders/bills/b1/move');
    expect(request.request.body).toEqual({ tableId: 't2' });
    request.flush({ bill: { id: 'b1', tableId: 't2' }, joined: false });
    await settle();

    expect(draft.lines('t1')).toEqual([]);
    expect(draft.lines('t2').map((l) => l.itemId)).toEqual(['i2', 'i1']);
    expect(url()).toBe('/waiter/t/t2/bill');
  });

  it('also moves unsent items alone, without a bill, and asks about the items', async () => {
    const app = await start();
    await app.go('/waiter/t/t1/bill', { table: sent.table, bill: null });
    expect(find(app.page(), '.mcrs-orders-move')).toBeNull(); // nothing to move yet
    app.draft.add('t1', cola);
    app.draft.add('t1', cola);
    app.draft.add('t2', water);
    await app.settle({ table: sent.table, bill: null });
    expect(find(app.page(), '.mcrs-orders-move')).not.toBeNull();

    app.dialogs.next = b2;
    find<HTMLButtonElement>(app.page(), '.mcrs-orders-move')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    await app.settle({ table: { id: 't2', label: 'B2' }, bill: null });

    expect(app.dialogs.confirmed[0]).toMatchObject({
      title: 'Move the unsent items of B1 to B2?',
      confirmLabel: 'Move',
    });
    app.http.expectNone('/api/orders/bills/b1/move'); // nothing on the server to move
    expect(app.draft.lines('t1')).toEqual([]);
    expect(app.draft.lines('t2').map((l) => [l.itemId, l.qty])).toEqual([
      ['i2', 1],
      ['i1', 2],
    ]);
    expect(app.url()).toBe('/waiter/t/t2/bill');
  });

  it('makes the back button lead to the menu of the new table, not of the old one', async () => {
    const app = await start();
    await app.go('/waiter/t/t1'); // the menu of B1, where the waiter came from
    await app.go('/waiter/t/t1/bill');
    const location = TestBed.inject(Location);
    app.dialogs.next = b2;
    find<HTMLButtonElement>(app.page(), '.mcrs-orders-move')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    app.http
      .expectOne('/api/orders/bills/b1/move')
      .flush({ bill: { id: 'b1', tableId: 't2' }, joined: false });
    await app.settle();
    expect(app.url()).toBe('/waiter/t/t2/bill');

    location.back();
    await app.settle();

    expect(app.url()).toBe('/waiter/t/t2');
  });

  it('asks about joining when the other table has an open bill, naming both totals', async () => {
    const { tap, dialogs, http, settle, url } = await open();

    await tap(b2Open);
    http.expectOne('/api/orders/bills/t2').flush({
      table: { id: 't2', label: 'B2' },
      bill: {
        id: 'b2',
        status: 'open',
        lines: [
          {
            id: 'm1',
            orderId: 'o9',
            itemId: 'i1',
            name: 'Cola',
            priceCents: 350,
            qty: 2,
            note: null,
          },
        ],
      },
    });
    await new Promise((resolve) => setTimeout(resolve));

    expect(dialogs.confirmed[0]).toMatchObject({
      title: 'B2 has an open bill. Join the bills of B1 and B2?',
      message: 'B1: 8.00, B2: 7.00. Afterwards everything is on one bill.',
      confirmLabel: 'Join',
    });
    http
      .expectOne('/api/orders/bills/b1/move')
      .flush({ bill: { id: 'b2', tableId: 't2' }, joined: true });
    await settle();
    expect(url()).toBe('/waiter/t/t2/bill');
  });

  it('keeps everything when the question is answered with Cancel', async () => {
    const { tap, dialogs, http, draft, url } = await open();
    draft.add('t1', cola);
    dialogs.confirmAnswer = false;

    await tap(b2);

    http.expectNone('/api/orders/bills/b1/move');
    expect(draft.count('t1')).toBe(1);
    expect(url()).toBe('/waiter/t/t1/bill');
  });

  it('says why a move was refused and stays on the bill', async () => {
    const { tap, http, page, draft, settle, url } = await open();
    draft.add('t1', cola);

    await tap(b2);
    http
      .expectOne('/api/orders/bills/b1/move')
      .flush(
        { error: { code: 'orders.billPaid', message: 'paid' } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();

    expect(find(page(), '.mcrs-orders-move-error')!.textContent).toContain(
      'This bill was paid meanwhile.',
    );
    expect(draft.count('t1')).toBe(1);
    expect(url()).toBe('/waiter/t/t1/bill');
  });
});

describe('moving only some items of a table (#232)', () => {
  const find = <T extends Element>(page: HTMLElement, selector: string) =>
    page.querySelector<T & HTMLElement>(`mcrs-slot[name="bill.footer.actions"] ${selector}`);
  const t2 = { id: 't2', label: 'B2', openBillId: null };
  const t2Open = { id: 't2', label: 'B2', openBillId: 'b2' };

  async function open() {
    const app = await start();
    await app.go('/waiter/t/t1/bill');
    const tap = async (picked: unknown) => {
      app.dialogs.next = picked;
      find<HTMLButtonElement>(app.page(), '.mcrs-orders-move')!.click();
      await new Promise((resolve) => setTimeout(resolve));
    };
    return { ...app, tap };
  }

  it('gives the sheet the sent rows and the unsent lines to choose from', async () => {
    const { tap, draft, dialogs } = await open();
    draft.add('t1', cola);

    await tap(undefined);

    expect(dialogs.opened[0]?.options?.data).toMatchObject({
      fromTableId: 't1',
      sent: [{ name: 'Beer', priceCents: 400, qty: 2, lines: [{ id: 'l1', qty: 2 }] }],
      unsent: [{ name: 'Cola', priceCents: 350, qty: 1 }],
    });
  });

  it('moves some sent pieces, stays on the bill and says what moved where', async () => {
    const { tap, dialogs, http, page, settle, url, draft } = await open();
    draft.add('t1', cola);

    await tap({
      table: t2,
      sent: [{ lineId: 'l1', qty: 1 }],
      unsent: [],
      count: 1,
      totalCents: 400,
    });

    expect(dialogs.confirmed[0]).toMatchObject({
      title: 'Move part of the bill of B1 to B2?',
      message: '1 pieces, 4.00. They become an open bill on B2. The rest stays on B1.',
    });
    const request = http.expectOne('/api/orders/bills/b1/move');
    expect(request.request.body).toEqual({ tableId: 't2', lines: [{ lineId: 'l1', qty: 1 }] });
    request.flush({ bill: { id: 'b9', tableId: 't2' }, joined: false, rest: { id: 'b1' } });
    await settle();

    expect(url()).toBe('/waiter/t/t1/bill'); // the rest is still here
    expect(
      find(page(), '.mcrs-orders-move-done')!.textContent!.replace(/\s+/g, ' ').trim(),
    ).toContain('Moved 1 pieces to B2.');
    expect(draft.count('t1')).toBe(1); // no unsent items chosen: they stay
  });

  it('says that the pieces are added when the other table has an open bill', async () => {
    const { tap, dialogs } = await open();

    await tap({
      table: t2Open,
      sent: [{ lineId: 'l1', qty: 2 }],
      unsent: [],
      count: 2,
      totalCents: 800,
    });

    expect(dialogs.confirmed[0]?.message).toBe(
      '2 pieces, 8.00. B2 has an open bill: they are added to it. The rest stays on B1.',
    );
  });

  it('takes the chosen unsent items along, and keeps the others', async () => {
    const { tap, http, draft, settle } = await open();
    draft.add('t1', cola);
    draft.add('t1', cola);
    draft.add('t1', water);

    await tap({
      table: t2,
      sent: [{ lineId: 'l1', qty: 1 }],
      unsent: [{ key: lineKeyOf('i1'), qty: 1 }],
      count: 2,
      totalCents: 750,
    });
    http
      .expectOne('/api/orders/bills/b1/move')
      .flush({ bill: { id: 'b9', tableId: 't2' }, joined: false, rest: { id: 'b1' } });
    await settle();

    expect(draft.lines('t1').map((l) => [l.itemId, l.qty])).toEqual([
      ['i1', 1],
      ['i2', 1],
    ]);
    expect(draft.lines('t2').map((l) => [l.itemId, l.qty])).toEqual([['i1', 1]]);
  });

  it('moves only some unsent items without a request, and stays', async () => {
    const { tap, dialogs, http, draft, page, settle, url } = await open();
    draft.add('t1', cola);
    draft.add('t1', cola);

    await tap({
      table: t2,
      sent: [],
      unsent: [{ key: lineKeyOf('i1'), qty: 1 }],
      count: 1,
      totalCents: 350,
    });
    await settle();

    expect(dialogs.confirmed[0]?.title).toBe('Move some of the unsent items of B1 to B2?');
    http.expectNone('/api/orders/bills/b1/move');
    expect(draft.count('t1')).toBe(1);
    expect(draft.count('t2')).toBe(1);
    expect(url()).toBe('/waiter/t/t1/bill');
    expect(find(page(), '.mcrs-orders-move-done')).not.toBeNull();
  });
});

/** The key of a draft line without a note (`lineKey`). */
const lineKeyOf = (itemId: string) => `${itemId}\u0000`;

describe('switched-off features (#233)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const footer = (page: HTMLElement, selector: string) =>
    page.querySelector(`mcrs-slot[name="bill.footer.actions"] ${selector}`);

  it('are on at first: Move, Clear all and the part choices are there', async () => {
    const { draft, go, page } = await start();
    draft.add('t1', cola);
    await go('/waiter/t/t1/bill');

    expect(footer(page(), '.mcrs-orders-move')).not.toBeNull();
    expect(page().querySelector('.mcrs-orders-clear-all')).not.toBeNull();
  });

  it('hide Move when the phone switched orders.move off', async () => {
    const { go, page } = await start();
    TestBed.inject(FeatureFlags).setChoice('orders.move', false);
    await go('/waiter/t/t1/bill');

    expect(footer(page(), '.mcrs-orders-move')).toBeNull();
  });

  it('hide Clear all when orders.clearAll is off', async () => {
    const { draft, go, page } = await start();
    draft.add('t1', cola);
    TestBed.inject(FeatureFlags).setChoice('orders.clearAll', false);
    await go('/waiter/t/t1/bill');

    expect(page().querySelector('.mcrs-orders-clear-all')).toBeNull();
  });

  it('hide the choice of items in the pay panel and the note panel, one by one', async () => {
    const { go, page, settle } = await start();
    const flags = TestBed.inject(FeatureFlags);
    flags.setChoice('orders.payPart', false);
    await go('/waiter/t/t1/bill');

    (footer(page(), '.mcrs-orders-pay') as HTMLButtonElement).click();
    await settle();
    expect(footer(page(), '.mcrs-orders-pay-confirm')).not.toBeNull(); // the panel is open
    expect(footer(page(), '.mcrs-orders-pay-some')).toBeNull(); // but no choice of items

    (footer(page(), '.mcrs-orders-note-open') as HTMLButtonElement).click();
    await settle();
    expect(footer(page(), '.mcrs-orders-pay-some')).not.toBeNull(); // notePart is still on

    flags.setChoice('orders.notePart', false);
    await settle();
    expect(footer(page(), '.mcrs-orders-pay-some')).toBeNull();
  });
});

describe('switches for amounts, Note and line notes (#240)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const footer = <T extends HTMLElement>(page: HTMLElement, selector: string) =>
    page.querySelector<T>(`mcrs-slot[name="bill.footer.actions"] ${selector}`);

  async function panel(off: string[]) {
    const app = await start();
    for (const id of off) TestBed.inject(FeatureFlags).setChoice(id, false);
    await app.go('/waiter/t/t1/bill');
    footer(app.page(), '.mcrs-orders-pay')!.click();
    await app.settle();
    return app;
  }

  it('show all of it at first', async () => {
    const { page } = await panel([]);

    expect(footer(page(), '.mcrs-orders-pay-agreed')).not.toBeNull();
    expect(footer(page(), '.mcrs-orders-pay-received')).not.toBeNull();
    expect(footer(page(), '.mcrs-orders-note-open')).not.toBeNull();
  });

  it('leave only the total and Paid without orders.payAmounts, and pay without a tip', async () => {
    const { page, http, settle } = await panel(['orders.payAmounts']);

    expect(footer(page(), '.mcrs-orders-pay-total')).not.toBeNull();
    expect(footer(page(), '.mcrs-orders-pay-agreed')).toBeNull();
    expect(footer(page(), '.mcrs-orders-pay-received')).toBeNull();
    expect(footer(page(), '.mcrs-orders-quick')).toBeNull();
    footer(page(), '.mcrs-orders-pay-confirm')!.click();
    await settle();

    const request = http.expectOne('/api/orders/bills/b1/pay');
    expect(request.request.body).toEqual({});
  });

  it('forget a typed tip when the switch goes off while the panel is open', async () => {
    const { page, http, settle } = await panel([]);
    const agreed = footer<HTMLInputElement>(page(), '.mcrs-orders-pay-agreed')!;
    agreed.value = '99';
    agreed.dispatchEvent(new Event('input'));
    await settle();

    TestBed.inject(FeatureFlags).setChoice('orders.payAmounts', false);
    await settle();
    footer(page(), '.mcrs-orders-pay-confirm')!.click();
    await settle();

    expect(http.expectOne('/api/orders/bills/b1/pay').request.body).toEqual({});
  });

  it('take Note away without orders.note, and leave Pay', async () => {
    const { go, page } = await start();
    TestBed.inject(FeatureFlags).setChoice('orders.note', false);
    await go('/waiter/t/t1/bill');

    expect(footer(page(), '.mcrs-orders-note-open')).toBeNull();
    expect(footer(page(), '.mcrs-orders-pay')).not.toBeNull();
  });

  it('take the note button from new lines without orders.lineNotes, and keep the notes there are', async () => {
    const { draft, go, page } = await start();
    draft.add('t1', cola);
    draft.setNote('t1', lineKey(draft.lines('t1')[0]!), 'no ice');
    TestBed.inject(FeatureFlags).setChoice('orders.lineNotes', false);
    await go('/waiter/t/t1/bill');

    expect(page().querySelector('.mcrs-orders-note')).toBeNull();
    expect(page().querySelector('.mcrs-orders-draft-line')!.textContent).toContain('no ice');
  });
});

describe('discounts on the bill view and in the choice of items (#228)', () => {
  afterEach(() => localStorage.clear());

  /** 2 Beer (8.00) with a discount of 1.00 on them, and 0.50 off the whole bill: 6.50. */
  const discounted: TableBill = {
    table: sent.table,
    bill: {
      id: 'b1',
      status: 'open',
      lines: [
        {
          id: 'l1',
          orderId: 'o1',
          itemId: 'i9',
          name: 'Beer',
          priceCents: 400,
          qty: 2,
          note: null,
        },
        {
          id: 'd1',
          orderId: 'o2',
          itemId: 'discount',
          name: 'Staff',
          priceCents: -100,
          qty: 1,
          note: null,
          kind: 'discount',
          reason: 'Staff',
          forLineIds: ['l1'],
        },
        {
          id: 'd2',
          orderId: 'o3',
          itemId: 'discount',
          name: 'Helper',
          priceCents: -50,
          qty: 1,
          note: null,
          kind: 'discount',
          reason: 'Helper',
        },
      ],
    },
  };

  it('shows a discount as a line of its own with a minus, and counts it in the total', async () => {
    const { go, page } = await start();
    await go('/waiter/t/t1/bill', discounted);

    const rows = [...page().querySelectorAll('.mcrs-orders-sent-line')].map((row) =>
      [...row.querySelectorAll('span')].map((span) => span.textContent!.trim()).join(' '),
    );
    expect(rows).toEqual(['2 × Beer 8.00', 'Discount: Staff -1.00', 'Discount: Helper -0.50']);
    expect(page().querySelectorAll('.mcrs-orders-discount')).toHaveLength(2);
    expect(page().querySelector('.mcrs-orders-total-sum')!.textContent).toContain('6.50');
  });

  async function openParts() {
    const app = await start();
    await app.go('/waiter/t/t1/bill', discounted);
    const q = <T extends HTMLElement>(selector: string) =>
      app.page().querySelector<T>(`mcrs-slot[name="bill.footer.actions"] ${selector}`);
    q<HTMLButtonElement>('.mcrs-orders-pay')!.click();
    await app.settle(discounted);
    q<HTMLButtonElement>('.mcrs-orders-pay-some')!.click();
    await app.settle(discounted);
    const more = async (row: number) => {
      app
        .page()
        .querySelectorAll<HTMLButtonElement>(
          'mcrs-slot[name="bill.footer.actions"] .mcrs-orders-part-more',
        )
        [row]!.click();
      await app.settle(discounted);
    };
    const total = () => q('.mcrs-orders-pay-total')!.textContent!.replace(/\s+/g, ' ');
    return { ...app, q, more, total };
  }

  it('offers the discount on the whole bill as a row, but not the one on a row', async () => {
    const { q, page } = await openParts();

    const names = [...page().querySelectorAll('.mcrs-orders-part-name')].map((n) =>
      n.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(names).toEqual(['Beer 4.00', 'Discount: Helper -0.50']);
    expect(q('.mcrs-orders-pay-total')).not.toBeNull();
  });

  it('counts the share of the discount on a row with the pieces that are chosen', async () => {
    const { total, more, q, http, settle } = await openParts();

    await more(0); // one of two Beer: 4.00 less half of the 1.00
    expect(total()).toContain('3.50');
    await more(1); // and the discount on the bill
    expect(total()).toContain('3.00');

    q<HTMLButtonElement>('.mcrs-orders-pay-confirm')!.click();
    const request = http.expectOne('/api/orders/bills/b1/pay');
    expect(request.request.body).toEqual({
      lines: [
        { lineId: 'l1', qty: 1 },
        { lineId: 'd2', qty: 1 },
      ],
    });
    request.flush({ bill: { id: 'b2' } });
    await settle(discounted);
  });
});
