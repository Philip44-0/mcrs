import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FORM_FIELD_HOST, FormFields, provideClientModules } from '@mcrs/core-client';
import type { CatalogItem } from '@mcrs/shared';
import stock from './index';
import { QuantityField, parseQuantityText } from './quantity-field';

const cola: CatalogItem = {
  id: 'i1',
  categoryId: 's1',
  name: 'Cola',
  priceCents: 350,
  active: true,
  sortOrder: 0,
  rev: 1,
};

/** The field in a form that edits `item` (null: a new one), as the catalog's item form hosts it. */
function render(item: CatalogItem | null) {
  const fields = new FormFields<CatalogItem>(item);
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([stock]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: FORM_FIELD_HOST, useValue: fields },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(QuantityField);
  fixture.detectChanges();
  const input = () => (fixture.nativeElement as HTMLElement).querySelector('input')!;
  const type = (text: string) => {
    input().value = text;
    input().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  /** What the form does on save: validate, then let the fields save for the saved item. */
  const save = async (saved: CatalogItem = item ?? { ...cola, id: 'new1' }) => {
    const problem = fields.validate();
    if (problem !== null) return problem;
    const done = fields.save(saved);
    await new Promise((resolve) => setTimeout(resolve));
    for (const request of http.match(() => true)) request.flush({ level: {} });
    await done;
    return null;
  };
  return { fixture, http, input, type, save };
}

describe('the quantity field of the item form', () => {
  it('is empty for a new item; blank stays unlimited without asking the server', async () => {
    const { input, http, save } = render(null);
    expect(input().value).toBe('');
    expect(input().placeholder).toBe('Unlimited');

    expect(await save()).toBeNull();
    http.expectNone(() => true);
  });

  it('saves a quantity for a new item after the item was saved', async () => {
    const { type, http } = render(null);
    type('24');
    const host = TestBed.inject(FORM_FIELD_HOST) as FormFields<CatalogItem>;

    expect(host.validate()).toBeNull();
    const saving = host.save({ ...cola, id: 'new1' });
    await new Promise((resolve) => setTimeout(resolve));
    const request = http.expectOne('/api/stock/levels/new1');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ quantity: 24 });
    request.flush({ level: { itemId: 'new1', quantity: 24 } });
    await saving;
  });

  it('shows the level of an item being edited and saves a change, blank as unlimited', async () => {
    const { input, type, http, fixture } = render(cola);
    http.expectOne('/api/stock/levels/i1').flush({ level: { itemId: 'i1', quantity: 12 } });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(input().value).toBe('12');

    type('');
    const fieldsHost = TestBed.inject(FORM_FIELD_HOST) as FormFields<CatalogItem>;
    const saving = fieldsHost.save(cola);
    await new Promise((resolve) => setTimeout(resolve));
    const request = http.expectOne('/api/stock/levels/i1');
    expect(request.request.body).toEqual({ quantity: null });
    request.flush({ level: { itemId: 'i1', quantity: null } });
    await saving;
  });

  it('leaves the level alone when it was not changed', async () => {
    const { http, save, fixture } = render(cola);
    http.expectOne('/api/stock/levels/i1').flush({ level: { itemId: 'i1', quantity: 12 } });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();

    expect(await save(cola)).toBeNull();
    http.expectNone('/api/stock/levels/i1');
  });

  it('stops the save for anything but a whole number of 0 or more', async () => {
    const { type, save, http } = render(null);
    for (const bad of ['-1', '1.5', 'abc', '2000000']) {
      type(bad);
      expect(await save()).toBe('stock.quantityInvalid');
    }
    type(' 0 ');
    expect(await save()).toBeNull();
    http.match(() => true);
  });

  it('reads the text as a quantity', () => {
    expect(parseQuantityText('')).toBeNull();
    expect(parseQuantityText('  ')).toBeNull();
    expect(parseQuantityText('7')).toBe(7);
    expect(parseQuantityText('07')).toBe(7);
    expect(parseQuantityText('-1')).toBeUndefined();
    expect(parseQuantityText('1e3')).toBeUndefined();
  });
});
