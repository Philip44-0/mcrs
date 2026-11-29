import { InjectionToken, signal, type Signal } from '@angular/core';

/**
 * Forms that other modules add fields to through a slot (spec 11.2, for example
 * `catalog.item.form.field`). The form provides a `FormFieldHost` (token `FORM_FIELD_HOST`) for the
 * components in its slot; a field component injects it to
 * - see the record being edited (null while a new one is created),
 * - take part in the validation before saving (return a translation key to stop it), and
 * - save its own data after the form saved the record (it then knows the record's id).
 *
 * Each module keeps its own data: the form never saves fields of other modules.
 */
export interface FormFieldHost<T = unknown> {
  /** The record being edited, or null for a new one. */
  readonly record: Signal<T | null>;
  /** Called before saving; return a translation key (shown in the form) to stop the save. */
  onValidate(check: () => string | null): void;
  /** Called after the form saved the record, with the saved record. A failure is shown in the form. */
  onSave(save: (record: T) => Promise<void>): void;
}

export const FORM_FIELD_HOST = new InjectionToken<FormFieldHost>('mcrs form field host');

/** The form's side of a FormFieldHost: what it asks the field components to do. */
export class FormFields<T> implements FormFieldHost<T> {
  readonly record = signal<T | null>(null);
  private readonly checks: Array<() => string | null> = [];
  private readonly saves: Array<(record: T) => Promise<void>> = [];

  constructor(record: T | null = null) {
    this.record.set(record);
  }

  onValidate(check: () => string | null): void {
    this.checks.push(check);
  }

  onSave(save: (record: T) => Promise<void>): void {
    this.saves.push(save);
  }

  /** The first translation key a field returns, or null when every field is fine. */
  validate(): string | null {
    for (const check of this.checks) {
      const problem = check();
      if (problem !== null) return problem;
    }
    return null;
  }

  /** Lets every field save its data for the saved record, one after another. */
  async save(record: T): Promise<void> {
    this.record.set(record);
    for (const save of this.saves) await save(record);
  }
}
