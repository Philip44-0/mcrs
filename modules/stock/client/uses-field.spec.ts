import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FORM_FIELD_HOST, FormFields, provideClientModules } from '@mcrs/core-client';
import type { CatalogItem } from '@mcrs/shared';
import stock from './index';
import { UsesField } from './uses-field';

const item = (id: string, parentId?: string): CatalogItem => ({
  id,
  categoryId: 'c',
  ...(parentId ? { parentId } : {}),
  name: id,
  priceCents: 100,
  active: true,
  sortOrder: 0,
  rev: 1,
});
const targets = [
  { id: 'schnitzel', name: 'Schnitzel' },
  { id: 'chips', name: 'Chips' },
];

async function open(record: CatalogItem | null, usesId: string | null = null) {
  const fields = new FormFields<CatalogItem>(record);
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([stock]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: FORM_FIELD_HOST, useValue: fields },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(UsesField);
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  http.expectOne('/api/stock/targets').flush({ targets });
  await settle();
  if (record !== null) http.expectOne(`/api/stock/uses/${record.id}`).flush({ usesId });
  await settle();
  const element = fixture.nativeElement as HTMLElement;
  const options = () => [...element.querySelectorAll('option')].map((o) => o.textContent!.trim());
  const choose = async (value: string) => {
    const select = element.querySelector('select')!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await settle();
  };
  return { fields, http, element, options, choose };
}

describe('"Also uses" in the item form (#189)', () => {
  it('lists the items with a quantity, without the item of the choice', async () => {
    const { options, element } = await open(item('withChips', 'schnitzel'), 'chips');

    expect(options()).toEqual(['Nothing else', 'Chips']);
    expect(element.querySelector('select')!.value).toBe('chips');
  });

  it('saves a change after the form saved the item, and nothing otherwise', async () => {
    const { fields, http, choose } = await open(null);

    await fields.save(item('new'));
    http.expectNone('/api/stock/uses/new');

    await choose('chips');
    const saving = fields.save(item('new'));
    const request = http.expectOne('/api/stock/uses/new');
    expect(request.request.body).toEqual({ usesId: 'chips' });
    request.flush({ usesId: 'chips' });
    await saving;
  });
});
