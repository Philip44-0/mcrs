import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  DIALOG_DATA,
  DIALOG_REF,
  FORM_FIELD_HOST,
  provideClientModules,
  provideTranslations,
  type FormFieldHost,
  type ClientModule,
} from '@mcrs/core-client';
import type { CatalogItem } from '@mcrs/shared';
import catalog from './index';
import { ItemForm, type ItemFormData } from './item-form';

const cola: CatalogItem = {
  id: 'i1',
  categoryId: 's1',
  name: 'Cola',
  priceCents: 350,
  active: true,
  sortOrder: 0,
  rev: 1,
};

/** A field another module adds (like stock's quantity): it validates and saves through the host. */
const stockSaves: string[] = [];
let stockProblem: string | null = null;
@Component({
  selector: 'test-stock-field',
  template: `<label>Quantity <input class="qty" /></label
    ><span class="seen">{{ host.record()?.name ?? 'new' }}</span>`,
})
class StockField {
  readonly host = inject(FORM_FIELD_HOST) as FormFieldHost<CatalogItem>;
  constructor() {
    this.host.onValidate(() => stockProblem);
    this.host.onSave(async (item) => void stockSaves.push(item.id));
  }
}

const stock: ClientModule = {
  id: 'stock',
  slots: [{ slot: 'catalog.item.form.field', component: StockField }],
  providers: [provideTranslations({ 'stock.quantityInvalid': 'The quantity is not a number.' })],
};

function render(data: ItemFormData, modules: ClientModule[] = [catalog]) {
  const closed: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideClientModules(modules),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: DIALOG_DATA, useValue: data },
      {
        provide: DIALOG_REF,
        useValue: { closed: Promise.resolve(), close: (r: unknown) => closed.push(r) },
      },
    ],
  });
  const fixture = TestBed.createComponent(ItemForm);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const http = TestBed.inject(HttpTestingController);

  const type = (name: string, value: string) => {
    const input = element.querySelector<HTMLInputElement>(`input[formcontrolname="${name}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const submit = async () => {
    element.querySelector('form')!.dispatchEvent(new Event('submit'));
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  const settle = async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const errors = () =>
    [...element.querySelectorAll('.mcrs-catalog-field-error, [role="alert"]')].map((e) =>
      e.textContent?.trim(),
    );
  return { element, fixture, http, closed, type, submit, settle, errors };
}

beforeEach(() => {
  stockSaves.length = 0;
  stockProblem = null;
});

describe('the item form', () => {
  it('creates an item: name and price are required, the price becomes cents', async () => {
    const form = render({ categoryId: 's1' });

    form.type('name', 'Water');
    form.type('price', '2,5');
    await form.submit();
    const request = form.http.expectOne('/api/catalog/items');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ categoryId: 's1', name: 'Water', priceCents: 250 });
    request.flush(
      { item: { ...cola, id: 'i2', name: 'Water', priceCents: 250 } },
      { status: 201, statusText: 'Created' },
    );
    await form.settle();

    expect(form.closed).toEqual([{ ...cola, id: 'i2', name: 'Water', priceCents: 250 }]);
  });

  it('shows translated messages at the fields and sends nothing', async () => {
    const form = render({ categoryId: 's1' });

    form.type('name', '   ');
    form.type('price', '3.505');
    await form.submit();

    expect(form.errors()).toEqual(['Please enter a name.', 'Please enter a price like 3.50.']);
    form.http.expectNone('/api/catalog/items');
    expect(
      form.element.querySelector('input[formcontrolname="name"]')?.getAttribute('aria-invalid'),
    ).toBe('true');
  });

  it('shows the server refusal with a translation key too', async () => {
    const form = render({ categoryId: 's1' });
    form.type('name', 'Water');
    form.type('price', '2');

    await form.submit();
    form.http
      .expectOne('/api/catalog/items')
      .flush(
        { error: { code: 'catalog.invalidPrice', message: 'x' } },
        { status: 400, statusText: 'Bad' },
      );
    await form.settle();

    expect(form.errors()).toContain('Please enter a price like 3.50.');
    expect(form.closed).toEqual([]);
  });

  it('is the same form for editing: filled in, and it sends only what changed', async () => {
    const form = render({ categoryId: 's1', item: cola });

    expect(
      form.element.querySelector<HTMLInputElement>('input[formcontrolname="name"]')!.value,
    ).toBe('Cola');
    expect(
      form.element.querySelector<HTMLInputElement>('input[formcontrolname="price"]')!.value,
    ).toBe('3.50');
    expect(form.element.querySelector('button[type="submit"]')?.textContent?.trim()).toBe('Save');

    form.type('price', '3.80');
    await form.submit();
    const request = form.http.expectOne('/api/catalog/items/i1');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ priceCents: 380, ifRev: 1 });
    request.flush({ item: { ...cola, priceCents: 380 } });
    await form.settle();

    expect(form.closed).toEqual([{ ...cola, priceCents: 380 }]);
  });

  it('shows the fields other modules add through catalog.item.form.field', async () => {
    const form = render({ categoryId: 's1', item: cola }, [catalog, stock]);

    const slot = form.element.querySelector('mcrs-slot[name="catalog.item.form.field"]');
    expect(slot?.querySelector('input.qty')).not.toBeNull();
    expect(slot?.querySelector('.seen')?.textContent).toBe('Cola'); // the field sees the item
  });

  it('lets those fields stop the save, and saves them after the item', async () => {
    stockProblem = 'stock.quantityInvalid';
    const form = render({ categoryId: 's1' }, [catalog, stock]);
    form.type('name', 'Water');
    form.type('price', '2');

    await form.submit();
    form.http.expectNone('/api/catalog/items');
    expect(form.errors()).toContain('The quantity is not a number.');

    stockProblem = null;
    await form.submit();
    form.http
      .expectOne('/api/catalog/items')
      .flush(
        { item: { ...cola, id: 'i9', name: 'Water' } },
        { status: 201, statusText: 'Created' },
      );
    await form.settle();

    expect(stockSaves).toEqual(['i9']); // with the id of the new item
    expect(form.closed).toHaveLength(1);
  });

  it('says when somebody else changed the item meanwhile', async () => {
    const form = render({ categoryId: 's1', item: cola });
    form.type('price', '4');

    await form.submit();
    form.http
      .expectOne('/api/catalog/items/i1')
      .flush({ error: { code: 'catalog.conflict' } }, { status: 409, statusText: 'Conflict' });
    await form.settle();

    expect(form.errors()).toContain(
      'Somebody else changed this meanwhile. Close the form and open it again.',
    );
    expect(form.closed).toEqual([]);
  });
});

describe('the item form: optional prices (#219)', () => {
  it('saves an item without a price: an empty field is no price', async () => {
    const form = render({ categoryId: 's1' });
    form.type('name', 'Schnitzel');
    await form.submit();
    const none = form.http.expectOne('/api/catalog/items');
    expect(none.request.body).toEqual({ categoryId: 's1', name: 'Schnitzel', priceCents: null });
    none.flush(
      { item: { ...cola, id: 'i3', name: 'Schnitzel', priceCents: null } },
      { status: 201, statusText: 'Created' },
    );
    await form.settle();
  });

  it('saves 0 as a free price, which is not the same as no price', async () => {
    const free = render({ categoryId: 's1' });
    free.type('name', 'Water');
    free.type('price', '0');
    await free.submit();
    expect(free.http.expectOne('/api/catalog/items').request.body).toMatchObject({
      priceCents: 0,
    });
  });

  it('still refuses text that is no price', async () => {
    const form = render({ categoryId: 's1' });
    form.type('name', 'Water');
    form.type('price', 'abc');
    await form.submit();

    expect(form.errors()).toEqual(['Please enter a price like 3.50.']);
    form.http.expectNone('/api/catalog/items');
  });

  it('clears the price of an item that had one', async () => {
    const form = render({ categoryId: 's1', item: cola });
    form.type('price', '');
    await form.submit();

    const request = form.http.expectOne('/api/catalog/items/i1');
    expect(request.request.body).toEqual({ priceCents: null, ifRev: 1 });
    request.flush({ item: { ...cola, priceCents: null, rev: 2 } });
  });

  it('says for a choice that an empty price is the price of its item', async () => {
    const form = render({ categoryId: 's1', parentId: 'i1', parentPriceCents: 900 });

    expect(form.element.querySelector('.mcrs-catalog-hint')!.textContent).toContain(
      'Leave empty to use the price of the item (9.00).',
    );
  });

  it('says for a choice whose item has no price that it then cannot be ordered', async () => {
    const form = render({ categoryId: 's1', parentId: 'i1', parentPriceCents: null });

    expect(form.element.querySelector('.mcrs-catalog-hint')!.textContent).toContain(
      'The item has no price either',
    );
  });
});
