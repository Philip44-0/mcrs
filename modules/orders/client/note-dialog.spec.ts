import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DIALOG_REF, provideClientModules } from '@mcrs/core-client';
import orders from './index';
import { NoteDialog, type NoteDialogData } from './note-dialog';

function open(data: NoteDialogData) {
  const closed: unknown[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([orders]),
      { provide: DIALOG_DATA, useValue: data },
      { provide: DIALOG_REF, useValue: { close: (result: unknown) => closed.push(result) } },
    ],
  });
  const fixture = TestBed.createComponent(NoteDialog);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const textarea = element.querySelector('textarea')!;
  const submit = () => element.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
  return { element, textarea, submit, closed, fixture };
}

describe('the note dialog', () => {
  it('shows the current note and closes with the new one', () => {
    const { element, textarea, submit, closed } = open({ name: 'Cola', note: 'warm', qty: 1 });
    expect(element.querySelector('label')!.textContent).toContain('Note for Cola');
    expect(textarea.value).toBe('warm');
    expect(element.querySelector('input[type="checkbox"]')).toBeNull();

    textarea.value = 'no ice';
    textarea.dispatchEvent(new Event('input'));
    submit();

    expect(closed).toEqual([{ note: 'no ice', single: false }]);
  });

  it('offers to give the note to one piece only when the line has more', () => {
    const { element, textarea, submit, closed, fixture } = open({ name: 'Cola', qty: 3 });
    const single = element.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(single.closest('label')!.textContent).toContain('Only for one of the 3');

    textarea.value = 'no ice';
    textarea.dispatchEvent(new Event('input'));
    single.click();
    fixture.detectChanges();
    submit();

    expect(closed).toEqual([{ note: 'no ice', single: true }]);
  });
});
