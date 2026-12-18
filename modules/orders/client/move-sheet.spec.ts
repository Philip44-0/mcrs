import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DIALOG_REF, provideClientModules } from '@mcrs/core-client';
import orders from './index';
import { MoveSheet } from './move-sheet';

const tables = [
  { id: 't1', label: 'B1', openBillId: 'b1' },
  { id: 't2', label: 'B2', openBillId: null },
  { id: 't3', label: 'B3', openBillId: 'b3' },
];

const data = {
  fromTableId: 't1',
  sent: [
    {
      key: 'a',
      name: 'Cola',
      priceCents: 350,
      qty: 3,
      lines: [
        { id: 'l1', qty: 2 },
        { id: 'l2', qty: 1 },
      ],
    },
    { key: 'b', name: 'Beer', priceCents: 400, qty: 1, lines: [{ id: 'l3', qty: 1 }] },
  ],
  lines: [
    { id: 'l1', orderId: 'o1', itemId: 'a', name: 'Cola', priceCents: 350, qty: 2, note: null },
    { id: 'l2', orderId: 'o2', itemId: 'a', name: 'Cola', priceCents: 350, qty: 1, note: null },
    { id: 'l3', orderId: 'o1', itemId: 'b', name: 'Beer', priceCents: 400, qty: 1, note: null },
  ],
  unsent: [{ key: 'c', name: 'Water', priceCents: 200, qty: 2, lines: [] }],
};

async function render() {
  const closed: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: DIALOG_DATA, useValue: data },
      {
        provide: DIALOG_REF,
        useValue: { closed: Promise.resolve(), close: (r: unknown) => closed.push(r) },
      },
    ],
  });
  const fixture = TestBed.createComponent(MoveSheet);
  fixture.detectChanges();
  const http = TestBed.inject(HttpTestingController);
  http.expectOne('/api/orders/tables').flush({ tables });
  await fixture.whenStable();
  fixture.detectChanges();
  return { element: fixture.nativeElement as HTMLElement, closed, http, fixture };
}

describe('the sheet to pick the table a bill moves to (#227)', () => {
  it('lists the other tables as tiles, free ones and ones with an open bill', async () => {
    const { element } = await render();

    const tiles = [...element.querySelectorAll('.mcrs-orders-move-tile')].map((tile) =>
      [...tile.querySelectorAll('span')].map((span) => span.textContent!.trim()).join(' '),
    );

    expect(tiles).toEqual(['B2', 'B3 Open bill']); // not its own table
  });

  it('closes with the table that is tapped', async () => {
    const { element, closed } = await render();

    element.querySelectorAll<HTMLButtonElement>('.mcrs-orders-move-tile')[1]!.click();

    expect(closed).toEqual([
      {
        table: { id: 't3', label: 'B3', openBillId: 'b3' },
        sent: null,
        unsent: null,
        count: 6,
        totalCents: 1850,
      },
    ]);
  });

  it('says so when the tables cannot be loaded, and can try again', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([orders]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DIALOG_DATA, useValue: data },
        { provide: DIALOG_REF, useValue: { closed: Promise.resolve(), close() {} } },
      ],
    });
    const fixture = TestBed.createComponent(MoveSheet);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/orders/tables').flush(null, { status: 500, statusText: 'Error' });
    await fixture.whenStable();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('[role="alert"]')!.textContent).toContain('could not be loaded');
    element.querySelector<HTMLButtonElement>('.mcrs-orders-move-retry')!.click();
    http.expectOne('/api/orders/tables').flush({ tables });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(element.querySelectorAll('.mcrs-orders-move-tile')).toHaveLength(2);
  });

  it('moves everything unless items are chosen: the tiles answer at once', async () => {
    const { element } = await render();

    expect(element.querySelector('.mcrs-orders-move-row')).toBeNull();
    expect(element.querySelector('.mcrs-orders-move-some')!.textContent!.trim()).toBe(
      'Move only some items',
    );
  });

  it('lets the waiter choose sent pieces and unsent items, and needs a choice', async () => {
    const { element, closed } = await render();
    element.querySelector<HTMLButtonElement>('.mcrs-orders-move-some')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    const rows = () => [...element.querySelectorAll('.mcrs-orders-move-row')];
    const tile = () => element.querySelectorAll<HTMLButtonElement>('.mcrs-orders-move-tile')[0]!;
    const more = (index: number) =>
      rows()[index]!.querySelector<HTMLButtonElement>('.mcrs-orders-move-more')!;

    expect(
      rows().map((row) => row.querySelector('.mcrs-orders-move-name')!.textContent!.trim()),
    ).toEqual(['Cola', 'Beer', 'Water']);
    expect(tile().disabled).toBe(true); // nothing chosen yet
    more(0).click();
    more(0).click();
    more(0).click(); // all three Cola: the first line has 2, the second 1
    more(2).click(); // one Water
    await new Promise((resolve) => setTimeout(resolve));
    expect(element.querySelector('.mcrs-orders-move-total')!.textContent).toContain('12.50');
    expect(tile().disabled).toBe(false);

    tile().click();

    expect(closed).toEqual([
      {
        table: { id: 't2', label: 'B2', openBillId: null },
        sent: [
          { lineId: 'l1', qty: 2 },
          { lineId: 'l2', qty: 1 },
        ],
        unsent: [{ key: 'c', qty: 1 }],
        count: 4,
        totalCents: 1250,
      },
    ]);
  });

  it('is the whole move again when every piece is chosen', async () => {
    const { element, closed } = await render();
    element.querySelector<HTMLButtonElement>('.mcrs-orders-move-some')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    for (const [index, qty] of [3, 1, 2].entries()) {
      const more = element
        .querySelectorAll('.mcrs-orders-move-row')
        [index]!.querySelector<HTMLButtonElement>('.mcrs-orders-move-more')!;
      for (let i = 0; i < qty; i++) more.click();
    }
    await new Promise((resolve) => setTimeout(resolve));

    element.querySelectorAll<HTMLButtonElement>('.mcrs-orders-move-tile')[0]!.click();

    expect(closed[0]).toMatchObject({ sent: null, unsent: null, count: 6 });
  });
});
