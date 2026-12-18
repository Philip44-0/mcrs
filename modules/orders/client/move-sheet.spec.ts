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

async function render() {
  const closed: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: DIALOG_DATA, useValue: { fromTableId: 't1' } },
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

    expect(closed).toEqual([{ id: 't3', label: 'B3', openBillId: 'b3' }]);
  });

  it('says so when the tables cannot be loaded, and can try again', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([orders]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DIALOG_DATA, useValue: { fromTableId: 't1' } },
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
});
