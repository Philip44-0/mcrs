import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DIALOG_REF, provideClientModules } from '@mcrs/core-client';
import type { QuickNote } from '@mcrs/shared';
import orders from './index';
import { NoteDialog, type NoteDialogData } from './note-dialog';
import { QUICK_NOTES_KEY } from './quick-notes';

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

const note = (id: string, text: string, categories: string[] = []): QuickNote => ({
  id,
  text,
  categories,
});

async function open(data: NoteDialogData, answer: QuickNote[] | null = []) {
  const closed: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: DIALOG_DATA, useValue: data },
      { provide: DIALOG_REF, useValue: { close: (result: unknown) => closed.push(result) } },
    ],
  });
  const fixture = TestBed.createComponent(NoteDialog);
  fixture.detectChanges();
  const request = TestBed.inject(HttpTestingController).expectOne('/api/orders/quick-notes');
  if (answer === null) request.error(new ProgressEvent('error'));
  else request.flush({ notes: answer });
  await fixture.whenStable();
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const textarea = element.querySelector('textarea')!;
  const submit = () => element.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
  const quick = () => [...element.querySelectorAll<HTMLButtonElement>('.mcrs-orders-quick-note')];
  const tap = (text: string) => {
    quick()
      .find((button) => button.textContent!.trim() === text)!
      .click();
    fixture.detectChanges();
  };
  const type = (text: string) => {
    textarea.value = text;
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  return { element, textarea, submit, closed, fixture, quick, tap, type };
}

describe('the note dialog', () => {
  it('shows the current note and closes with the new one', async () => {
    const { element, textarea, submit, closed } = await open({
      name: 'Cola',
      note: 'warm',
      qty: 1,
    });
    expect(element.querySelector('label')!.textContent).toContain('Note for Cola');
    expect(textarea.value).toBe('warm');
    expect(element.querySelector('input[type="checkbox"]')).toBeNull();

    textarea.value = 'no ice';
    textarea.dispatchEvent(new Event('input'));
    submit();

    expect(closed).toEqual([{ note: 'no ice', single: false }]);
  });

  it('offers to give the note to one piece only when the line has more', async () => {
    const { element, textarea, submit, closed, fixture } = await open({ name: 'Cola', qty: 3 });
    const single = element.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(single.closest('label')!.textContent).toContain('Only for one of the 3');

    textarea.value = 'no ice';
    textarea.dispatchEvent(new Event('input'));
    single.click();
    fixture.detectChanges();
    submit();

    expect(closed).toEqual([{ note: 'no ice', single: true }]);
  });

  describe('quick notes (#229)', () => {
    const notes = [
      note('a', 'no onions', ['c1']),
      note('b', 'well done'),
      note('c', 'without ice', ['c2']),
      note('d', 'no lemon, no mint', ['c1', 'c2']),
    ];
    const texts = (buttons: HTMLElement[]) => buttons.map((b) => b.textContent!.trim());

    it('shows the notes for the category of the line, and those for every category', async () => {
      expect(
        texts((await open({ name: 'Burger', qty: 1, categoryId: 'c1' }, notes)).quick()),
      ).toEqual(['no onions', 'well done', 'no lemon, no mint']);
      TestBed.resetTestingModule();
      expect(
        texts((await open({ name: 'Cola', qty: 1, categoryId: 'c2' }, notes)).quick()),
      ).toEqual(['well done', 'without ice', 'no lemon, no mint']);
    });

    it('shows only the notes for every category when the line has no category', async () => {
      expect(texts((await open({ name: 'Burger', qty: 1 }, notes)).quick())).toEqual(['well done']);
    });

    it('shows no buttons without notes', async () => {
      expect((await open({ name: 'Burger', qty: 1 }, [])).quick()).toEqual([]);
    });

    it('puts the buttons above the text field', async () => {
      const { element } = await open({ name: 'Burger', qty: 1, categoryId: 'c1' }, notes);
      const group = element.querySelector('.mcrs-orders-quick')!;
      const field = element.querySelector('textarea')!;

      expect(group.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('adds the text of a tapped note, and takes it away when tapped again', async () => {
      const { tap, textarea, quick } = await open(
        { name: 'Burger', qty: 1, categoryId: 'c1' },
        notes,
      );

      tap('no onions');
      expect(textarea.value).toBe('no onions');
      expect(quick()[0]!.getAttribute('aria-pressed')).toBe('true');
      tap('well done');
      expect(textarea.value).toBe('no onions, well done');
      tap('no onions');
      expect(textarea.value).toBe('well done');
      expect(quick()[0]!.getAttribute('aria-pressed')).toBe('false');
      tap('well done');
      expect(textarea.value).toBe('');
    });

    it('takes away a note that has a comma in it as one piece', async () => {
      const { tap, textarea } = await open({ name: 'Burger', qty: 1, categoryId: 'c1' }, notes);

      tap('no lemon, no mint');
      tap('well done');
      expect(textarea.value).toBe('no lemon, no mint, well done');
      tap('no lemon, no mint');
      expect(textarea.value).toBe('well done');
    });

    it('works together with typing, and saves the result like a typed note', async () => {
      const { tap, type, textarea, submit, closed } = await open(
        { name: 'Burger', qty: 1, categoryId: 'c1', note: 'extra sauce' },
        notes,
      );

      tap('well done');
      expect(textarea.value).toBe('extra sauce, well done');
      type('extra sauce, well done, no pickles');
      tap('no onions');
      expect(textarea.value).toBe('extra sauce, well done, no pickles, no onions');
      submit();

      expect(closed).toEqual([
        { note: 'extra sauce, well done, no pickles, no onions', single: false },
      ]);
    });

    it('refuses a tap that would make the note longer than 200 characters', async () => {
      const long = 'x'.repeat(195);
      const { tap, textarea, element } = await open({ name: 'Burger', qty: 1, note: long }, notes);

      tap('well done');

      expect(textarea.value).toBe(long);
      expect(element.querySelector('[role="alert"]')!.textContent).toContain('200');
    });

    it('lets a shorter note through again after a refusal', async () => {
      const { tap, type, textarea, element } = await open(
        { name: 'Burger', qty: 1, note: 'x'.repeat(195) },
        notes,
      );
      tap('well done');
      type('x'.repeat(100));
      tap('well done');

      expect(textarea.value).toBe(`${'x'.repeat(100)}, well done`);
      expect(element.querySelector('[role="alert"]')).toBeNull();
    });

    it('uses the last known list while the server cannot be reached', async () => {
      localStorage.setItem(QUICK_NOTES_KEY, JSON.stringify([note('z', 'cached note')]));

      const { quick } = await open({ name: 'Burger', qty: 1 }, null);

      expect(texts(quick())).toEqual(['cached note']);
    });

    it('keeps the list it got for the next time', async () => {
      await open({ name: 'Burger', qty: 1 }, notes);

      expect(JSON.parse(localStorage.getItem(QUICK_NOTES_KEY)!)).toEqual(notes);
    });
  });
});
