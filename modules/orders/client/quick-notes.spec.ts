import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { LIST_ROW, LiveService, provideClientModules, type ClientModule } from '@mcrs/core-client';
import type { QuickNote } from '@mcrs/shared';
import orders from './index';
import { QUICK_NOTES_KEY, QuickNotes, hasQuickNote, tapQuickNote } from './quick-notes';

const note = (id: string, text: string, categories: string[] = []): QuickNote => ({
  id,
  text,
  categories,
});

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('tapping a quick note (#229)', () => {
  it('adds the text after what is there, and takes it away again', () => {
    expect(tapQuickNote('', 'no onions')).toEqual({ note: 'no onions', tooLong: false });
    expect(tapQuickNote('well done', 'no onions')).toEqual({
      note: 'well done, no onions',
      tooLong: false,
    });
    expect(tapQuickNote('well done, no onions', 'well done')).toEqual({
      note: 'no onions',
      tooLong: false,
    });
    expect(tapQuickNote('no onions', 'no onions')).toEqual({ note: '', tooLong: false });
    expect(tapQuickNote('a, b, c', 'b')).toEqual({ note: 'a, c', tooLong: false });
    expect(tapQuickNote('a, b, c', 'c')).toEqual({ note: 'a, b', tooLong: false });
  });

  it('knows a part only when it is whole', () => {
    expect(hasQuickNote('no onions, well done', 'well done')).toBe(true);
    expect(hasQuickNote('no onions, well done', 'well')).toBe(false);
    expect(hasQuickNote('no onions, well done', 'no onions, well done')).toBe(true);
    expect(hasQuickNote('  no onions ', 'no onions')).toBe(true);
    expect(hasQuickNote('', 'no onions')).toBe(false);
  });

  it('refuses what would be longer than 200 characters, and counts what is exactly 200', () => {
    const exactly = 'x'.repeat(190);
    expect(tapQuickNote(exactly, 'abcdefgh')).toEqual({
      note: `${exactly}, abcdefgh`,
      tooLong: false,
    });
    expect(tapQuickNote('x'.repeat(192), 'abcdefgh')).toEqual({
      note: 'x'.repeat(192),
      tooLong: true,
    });
  });
});

describe('the list of quick notes on a phone (#229)', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideClientModules([orders]), provideHttpClient(), provideHttpClientTesting()],
    });
    return { http: TestBed.inject(HttpTestingController), service: TestBed.inject(QuickNotes) };
  }
  const notes = [note('a', 'no onions', ['c1']), note('b', 'well done')];

  it('is loaded once, whoever asks', async () => {
    const { http, service } = setup();

    const first = service.ensure();
    const second = service.ensure();
    http.expectOne('/api/orders/quick-notes').flush({ notes });
    await Promise.all([first, second]);

    expect(service.notes()).toEqual(notes);
    http.verify();
  });

  it('offers the notes of a category and those without one', async () => {
    const { http, service } = setup();
    void service.ensure();
    http.expectOne('/api/orders/quick-notes').flush({ notes });
    await service.ensure();

    expect(service.forCategory('c1').map((n) => n.text)).toEqual(['no onions', 'well done']);
    expect(service.forCategory('c2').map((n) => n.text)).toEqual(['well done']);
    expect(service.forCategory(undefined).map((n) => n.text)).toEqual(['well done']);
  });

  it('keeps the last list when the server does not answer, also after a restart', async () => {
    localStorage.setItem(QUICK_NOTES_KEY, JSON.stringify(notes));
    const { http, service } = setup();

    const loading = service.ensure();
    http.expectOne('/api/orders/quick-notes').error(new ProgressEvent('error'));
    await loading;

    expect(service.notes()).toEqual(notes);
  });

  it('ignores damaged data in the browser', () => {
    localStorage.setItem(QUICK_NOTES_KEY, '{not json');
    expect(setup().service.notes()).toEqual([]);
    TestBed.resetTestingModule();
    localStorage.setItem(QUICK_NOTES_KEY, JSON.stringify([{ id: 1 }, null, note('a', 'ok')]));
    expect(setup().service.notes()).toEqual([note('a', 'ok')]);
  });

  it('is loaded again when an admin saved settings (live), but only once it was used', async () => {
    const { http, service } = setup();
    const live = TestBed.inject(LiveService);
    const messages = (live as unknown as { messages: { next(m: unknown): void } }).messages;

    messages.next({ topic: 'settings.changed', payload: { moduleId: 'orders' } });
    http.expectNone('/api/orders/quick-notes');

    void service.ensure();
    http.expectOne('/api/orders/quick-notes').flush({ notes: [] });
    await service.ensure();
    messages.next({ topic: 'settings.changed', payload: { moduleId: 'orders' } });
    http.expectOne('/api/orders/quick-notes').flush({ notes });
    await new Promise((resolve) => setTimeout(resolve));

    expect(service.notes()).toEqual(notes);
  });
});

/** Stands in for the reorder module: one button that moves the row down. */
@Component({ template: `<button class="down" (click)="row.move(row.index + 1)">down</button>` })
class MoveDown {
  protected readonly row = inject(LIST_ROW);
}
const reorder: ClientModule = {
  id: 'reorder',
  slots: [{ slot: 'list.row.controls', component: MoveDown }],
};

describe('the quick notes page (#229)', () => {
  const categories = [
    { id: 'c1', name: 'Food', parentId: null, active: true, sortOrder: 0, rev: 1 },
    { id: 'c2', name: 'Drinks', parentId: null, active: true, sortOrder: 1, rev: 1 },
  ];
  const saved = [
    note('a', 'no onions', ['c1']),
    note('b', 'well done'),
    note('c', 'no ice', ['c2']),
  ];

  async function openPage(values: unknown = { quickNotes: saved }, catalog: unknown = categories) {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([orders, reorder]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl('/admin/quick-notes');
    const settle = async () => {
      for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();
      harness.detectChanges();
    };
    await settle();
    http.expectOne('/api/settings/orders').flush({ moduleId: 'orders', values, source: 'stored' });
    const request = http.expectOne('/api/catalog/categories');
    if (catalog === null) request.flush({}, { status: 404, statusText: 'Not Found' });
    else request.flush({ categories: catalog });
    await navigation;
    await settle();
    const page = () => harness.routeNativeElement as HTMLElement;
    const all = <T extends HTMLElement>(selector: string) => [
      ...page().querySelectorAll<T>(selector),
    ];
    const q = <T extends HTMLElement>(selector: string) => page().querySelector<T>(selector)!;
    const texts = () => all<HTMLInputElement>('.mcrs-quicknotes-text').map((input) => input.value);
    const change = async (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('change'));
      await settle();
    };
    const type = async (selector: string, value: string) => {
      q<HTMLInputElement>(selector).value = value;
      q<HTMLInputElement>(selector).dispatchEvent(new Event('input'));
      await settle();
    };
    /** Answers the save with what was sent, as the server does. */
    const accept = async (expected?: (quickNotes: QuickNote[]) => void) => {
      const request = http.expectOne({ method: 'PUT', url: '/api/settings/orders' });
      const quickNotes = request.request.body.values.quickNotes as QuickNote[];
      expected?.(quickNotes);
      request.flush({ moduleId: 'orders', values: { quickNotes }, source: 'stored' });
      await settle();
    };
    return { http, page, all, q, texts, change, type, accept, settle };
  }

  it('lists the notes in their order, with the categories they are offered in', async () => {
    const { texts, all } = await openPage();

    expect(texts()).toEqual(['no onions', 'well done', 'no ice']);
    const pressed = all('.mcrs-quicknotes-row').map((row) =>
      [...row.querySelectorAll<HTMLElement>('.mcrs-quicknotes-category')]
        .filter((chip) => chip.getAttribute('aria-pressed') === 'true')
        .map((chip) => chip.textContent!.trim()),
    );
    expect(pressed).toEqual([['Food'], [], ['Drinks']]);
  });

  it('says that a note without categories is offered everywhere', async () => {
    const { all } = await openPage();

    expect(all('.mcrs-quicknotes-row')[1]!.textContent).toContain('Everywhere');
    expect(all('.mcrs-quicknotes-row')[0]!.textContent).not.toContain('Everywhere');
  });

  it('hides the choice of categories without the catalog', async () => {
    const { all, texts } = await openPage({ quickNotes: saved }, null);

    expect(texts()).toEqual(['no onions', 'well done', 'no ice']);
    expect(all('.mcrs-quicknotes-category')).toEqual([]);
  });

  it('shows an empty list and says so', async () => {
    const { texts, page } = await openPage({});

    expect(texts()).toEqual([]);
    expect(page().querySelector('.mcrs-quicknotes-empty')).not.toBeNull();
  });

  it('adds a note at the end, saves the list and clears the field', async () => {
    const { type, q, accept, texts } = await openPage();

    await type('.mcrs-quicknotes-new', '  extra spicy ');
    q<HTMLButtonElement>('.mcrs-quicknotes-add').click();
    await accept((sent) => {
      expect(sent.map((n) => n.text)).toEqual(['no onions', 'well done', 'no ice', 'extra spicy']);
      expect(sent[3]!.categories).toEqual([]);
      expect(sent[3]!.id).toMatch(/\S/);
      expect(new Set(sent.map((n) => n.id)).size).toBe(4);
    });

    expect(texts()).toEqual(['no onions', 'well done', 'no ice', 'extra spicy']);
    expect(q<HTMLInputElement>('.mcrs-quicknotes-new').value).toBe('');
  });

  it('empties the field at once, so what is typed during the save stays', async () => {
    const { http, type, q, settle } = await openPage();

    await type('.mcrs-quicknotes-new', 'rare');
    q<HTMLButtonElement>('.mcrs-quicknotes-add').click();
    await settle();
    expect(q<HTMLInputElement>('.mcrs-quicknotes-new').value).toBe('');
    await type('.mcrs-quicknotes-new', 'extra');
    const request = http.expectOne({ method: 'PUT', url: '/api/settings/orders' });
    const quickNotes = request.request.body.values.quickNotes;
    request.flush({ moduleId: 'orders', values: { quickNotes }, source: 'stored' });
    await settle();

    expect(q<HTMLInputElement>('.mcrs-quicknotes-new').value).toBe('extra');
  });

  it('puts the text back in the field when the save did not work', async () => {
    const { http, type, q, settle } = await openPage();

    await type('.mcrs-quicknotes-new', 'rare');
    q<HTMLButtonElement>('.mcrs-quicknotes-add').click();
    await settle();
    http
      .expectOne({ method: 'PUT', url: '/api/settings/orders' })
      .error(new ProgressEvent('error'));
    await settle();
    http
      .expectOne('/api/settings/orders')
      .flush({ moduleId: 'orders', values: { quickNotes: saved } });
    await settle();

    expect(q<HTMLInputElement>('.mcrs-quicknotes-new').value).toBe('rare');
  });

  it('does not add an empty note, or one that is there already', async () => {
    const { type, q } = await openPage();
    const add = () => q<HTMLButtonElement>('.mcrs-quicknotes-add');

    expect(add().disabled).toBe(true);
    await type('.mcrs-quicknotes-new', '   ');
    expect(add().disabled).toBe(true);
    await type('.mcrs-quicknotes-new', ' WELL DONE ');
    expect(add().disabled).toBe(true);
    await type('.mcrs-quicknotes-new', 'rare');
    expect(add().disabled).toBe(false);
  });

  it('does not add a 51st note', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => note(`n${i}`, `note ${i}`));
    const { type, q } = await openPage({ quickNotes: fifty });

    await type('.mcrs-quicknotes-new', 'one more');

    expect(q<HTMLButtonElement>('.mcrs-quicknotes-add').disabled).toBe(true);
  });

  it('keeps a text to 200 characters', async () => {
    const { q, all } = await openPage();

    expect(q('.mcrs-quicknotes-new').getAttribute('maxlength')).toBe('200');
    expect(all('.mcrs-quicknotes-text')[0]!.getAttribute('maxlength')).toBe('200');
  });

  it('saves a text that was edited, trimmed', async () => {
    const { change, all, accept, texts } = await openPage();

    await change(all<HTMLInputElement>('.mcrs-quicknotes-text')[1]!, '  medium  ');
    await accept((sent) => expect(sent[1]).toEqual(note('b', 'medium')));

    expect(texts()).toEqual(['no onions', 'medium', 'no ice']);
  });

  it('does not save a text that was emptied or is there already, and puts the old one back', async () => {
    const { change, all, http, texts } = await openPage();

    await change(all<HTMLInputElement>('.mcrs-quicknotes-text')[1]!, '   ');
    await change(all<HTMLInputElement>('.mcrs-quicknotes-text')[1]!, 'No Ice');
    http.expectNone('/api/settings/orders');

    expect(texts()).toEqual(['no onions', 'well done', 'no ice']);
  });

  it('changes the categories of a note with a tap on a chip', async () => {
    const { all, accept } = await openPage();
    const chips = () =>
      all<HTMLButtonElement>('.mcrs-quicknotes-row:nth-child(2) .mcrs-quicknotes-category');

    chips()[1]!.click(); // Drinks
    await accept((sent) => expect(sent[1]!.categories).toEqual(['c2']));
    expect(chips().map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'true']);

    chips()[1]!.click();
    await accept((sent) => expect(sent[1]!.categories).toEqual([]));
  });

  it('deletes a note', async () => {
    const { all, accept, texts } = await openPage();

    all<HTMLButtonElement>('.mcrs-quicknotes-delete')[0]!.click();
    await accept((sent) => expect(sent.map((n) => n.id)).toEqual(['b', 'c']));

    expect(texts()).toEqual(['well done', 'no ice']);
  });

  it('moves a note when a module in the slot list.row.controls does (the order is saved)', async () => {
    const { all, accept, texts } = await openPage();

    all<HTMLButtonElement>('.down')[0]!.click();
    await accept((sent) => expect(sent.map((n) => n.id)).toEqual(['b', 'a', 'c']));

    expect(texts()).toEqual(['well done', 'no onions', 'no ice']);
  });

  it('says why a save was refused and shows the list as the server has it', async () => {
    const { change, all, http, q, settle, texts } = await openPage();

    await change(all<HTMLInputElement>('.mcrs-quicknotes-text')[0]!, 'edited');
    http
      .expectOne({ method: 'PUT', url: '/api/settings/orders' })
      .flush(
        { error: { code: 'orders.quickNotes.invalid' } },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();
    http
      .expectOne('/api/settings/orders')
      .flush({ moduleId: 'orders', values: { quickNotes: saved } });
    await settle();

    expect(q('.mcrs-quicknotes-error').textContent).toContain('once');
    expect(texts()).toEqual(['no onions', 'well done', 'no ice']);
  });

  it('says so when saving did not work at all', async () => {
    const { change, all, http, q, settle } = await openPage();

    await change(all<HTMLInputElement>('.mcrs-quicknotes-text')[0]!, 'edited');
    http
      .expectOne({ method: 'PUT', url: '/api/settings/orders' })
      .error(new ProgressEvent('error'));
    await settle();
    http
      .expectOne('/api/settings/orders')
      .flush({ moduleId: 'orders', values: { quickNotes: saved } });
    await settle();

    expect(q('.mcrs-quicknotes-error').textContent).toContain('could not be saved');
  });

  it('is an entry on the admin home page, and a route of the admin area', () => {
    const entry = orders.slots?.find(
      (slot) => slot.slot === 'area.menu.admin' && slot.order === 55,
    );
    expect(entry).toBeDefined();
    expect(
      orders.routes?.some((route) => route.area === 'admin' && route.path === 'quick-notes'),
    ).toBe(true);
  });
});
