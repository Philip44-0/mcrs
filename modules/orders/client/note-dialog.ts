import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe } from '@mcrs/core-client';
import type { DialogRef } from '@mcrs/shared';
import { MAX_NOTE } from './draft.service';

export interface NoteDialogData {
  name: string;
  note?: string;
  qty: number;
}

export interface NoteDialogResult {
  note: string;
  /** Only one piece of the line gets the note. */
  single: boolean;
}

/**
 * The note of a draft line (spec 13.3), for example "no onions". With more than one piece the waiter
 * can give the note to one of them only. Closes with `{ note, single }`; an empty note removes it.
 */
@Component({
  selector: 'mcrs-orders-note-dialog',
  imports: [ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [formGroup]="form" (ngSubmit)="save()">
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

  save(): void {
    const { note, single } = this.form.getRawValue();
    this.ref.close({ note, single: this.data.qty > 1 && single });
  }
}
