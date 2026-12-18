import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import type { DialogRef } from '@mcrs/shared';
import { MAX_NOTE } from './draft.service';
import { QuickNotes, hasQuickNote, tapQuickNote } from './quick-notes';

export interface NoteDialogData {
  name: string;
  note?: string;
  qty: number;
  /** The top-level category of the item, for the quick notes offered with it. */
  categoryId?: string;
}

export interface NoteDialogResult {
  note: string;
  /** Only one piece of the line gets the note. */
  single: boolean;
}

/**
 * The note of a draft line (spec 13.3), for example "no onions". With more than one piece the waiter
 * can give the note to one of them only. Closes with `{ note, single }`; an empty note removes it.
 * Above the text field the quick notes of the item's category are buttons: a tap adds its text to the
 * note, another tap takes it away (spec 13.3, "Quick notes").
 */
@Component({
  selector: 'mcrs-orders-note-dialog',
  imports: [ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
      @if (quick().length > 0) {
        <div class="mcrs-orders-quick" role="group" [attr.aria-label]="'orders.quickNotes' | t">
          @for (quickNote of quick(); track quickNote.id) {
            <button
              type="button"
              class="mcrs-orders-quick-note"
              [attr.aria-pressed]="isOn(quickNote.text)"
              (click)="tap(quickNote.text)"
            >
              {{ quickNote.text }}
            </button>
          }
        </div>
        @if (tooLong()) {
          <p class="mcrs-orders-quick-error" role="alert">
            {{ 'orders.noteTooLong' | t: { max: max } }}
          </p>
        }
      }
      <label>
        {{ 'orders.noteFor' | t: { name: data.name } }}
        <textarea
          formControlName="note"
          rows="3"
          [attr.maxlength]="max"
          enterkeyhint="done"
          [placeholder]="'orders.notePlaceholder' | t"
        ></textarea>
      </label>
      @if (data.qty > 1) {
        <label class="mcrs-orders-single">
          <input type="checkbox" formControlName="single" />
          {{ 'orders.noteSingle' | t: { count: data.qty } }}
        </label>
      }
      <button type="submit">{{ 'orders.saveNote' | t }}</button>
    </form>
  `,
  styles: `
    form {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    label {
      display: grid;
      gap: var(--mcrs-space-1);
      font-weight: 500;
    }
    textarea {
      width: 100%;
      padding: var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font: inherit;
      font-size: max(16px, var(--mcrs-font-size-base));
      resize: vertical;
    }
    .mcrs-orders-quick {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-2);
    }
    .mcrs-orders-quick-note {
      width: auto;
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font-weight: 500;
    }
    .mcrs-orders-quick-note[aria-pressed='true'] {
      border-color: var(--mcrs-color-accent);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
    }
    .mcrs-orders-quick-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-orders-single {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
      min-height: var(--mcrs-tap-target);
      font-weight: 400;
    }
    .mcrs-orders-single input {
      width: 1.25rem;
      height: 1.25rem;
    }
    button {
      width: 100%;
      min-height: var(--mcrs-tap-target);
      border: 1px solid var(--mcrs-color-accent);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-accent);
      color: var(--mcrs-color-on-accent);
      font-weight: 600;
    }
  `,
})
export class NoteDialog {
  private readonly ref = inject(DIALOG_REF) as DialogRef<NoteDialogResult>;
  protected readonly data = inject(DIALOG_DATA) as NoteDialogData;
  protected readonly max = MAX_NOTE;
  protected readonly form = inject(NonNullableFormBuilder).group({
    note: [this.data.note ?? ''],
    single: [false],
  });

  private readonly quickNotes = inject(QuickNotes);
  protected readonly quick = computed(() => this.quickNotes.forCategory(this.data.categoryId));
  /** The text of the field as it is now, so the buttons follow what is typed. */
  private readonly current = toSignal(this.form.controls.note.valueChanges, {
    initialValue: this.form.controls.note.value,
  });
  protected readonly tooLong = signal(false);

  constructor() {
    void this.quickNotes.ensure();
  }

  protected isOn(text: string): boolean {
    return hasQuickNote(this.current(), text);
  }

  /** Adds the quick note to the note, or takes it out again; refused when the note would be too long. */
  protected tap(text: string): void {
    const result = tapQuickNote(this.form.controls.note.value, text);
    this.tooLong.set(result.tooLong);
    if (!result.tooLong) this.form.controls.note.setValue(result.note);
  }

  save(): void {
    const { note, single } = this.form.getRawValue();
    this.ref.close({ note, single: this.data.qty > 1 && single });
  }
}
