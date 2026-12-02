import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import {
  DIALOG_DATA,
  DIALOG_REF,
  TranslatePipe,
  TranslateService,
  PasswordInput,
} from '@mcrs/core-client';
import type { DialogRef } from '@mcrs/shared';
import type { SavingDialogData } from './user-dialog';
import { USER_DIALOG_STYLES } from './users-admin.styles';

/** What the password dialog asks for: the admin's own password, and for a reset the new one. */
export interface PasswordForm {
  adminPassword: string;
  /** The new temporary password; only when `newPassword` is set. */
  password?: string;
}

export interface PasswordDialogData extends SavingDialogData<PasswordForm> {
  /** What is about to happen, already translated. */
  message: string;
  /** The label of the button, already translated. */
  confirmLabel: string;
  /** The button warns (deleting, deactivating). */
  danger?: boolean;
  /** Also ask for a new temporary password (resetting a password). */
  newPassword?: boolean;
}

/**
 * Asks the admin for their own password before a destructive action (deactivating, resetting a
 * password, deleting; spec 12.1, admin hardening). A wrong password keeps the dialog open.
 */
@Component({
  selector: 'mcrs-auth-password-dialog',
  imports: [ReactiveFormsModule, TranslatePipe, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" data-mcrs-module="auth">
      <p>{{ data.message }}</p>
      @if (data.newPassword) {
        <label>
          {{ 'auth.users.temporaryPassword' | t }}
          <!-- visible on purpose: the admin passes it on, and the user has to change it -->
          <input
            formControlName="password"
            type="text"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
          />
        </label>
      }
      <label>
        {{ 'auth.users.yourPassword' | t }}
        <mcrs-password-input>
          <input formControlName="adminPassword" type="password" autocomplete="current-password" />
        </mcrs-password-input>
      </label>
      @if (error(); as message) {
        <p role="alert">{{ message }}</p>
      }
      <button type="submit" [class.mcrs-auth-danger]="data.danger" [disabled]="busy()">
        {{ data.confirmLabel }}
      </button>
    </form>
  `,
  styles: USER_DIALOG_STYLES,
})
export class PasswordDialog {
  private readonly ref = inject(DIALOG_REF) as DialogRef<boolean>;
  protected readonly data = inject(DIALOG_DATA) as PasswordDialogData;
  private readonly translate = inject(TranslateService);

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({
    adminPassword: [''],
    password: [''],
  });

  async submit(): Promise<void> {
    const { adminPassword, password } = this.form.getRawValue();
    if (adminPassword === '' || (this.data.newPassword === true && password === ''))
      return this.error.set(this.translate.t('auth.fillEverything'));

    this.busy.set(true);
    this.error.set(null);
    try {
      const problem = await this.data.save(
        this.data.newPassword === true ? { adminPassword, password } : { adminPassword },
      );
      if (problem === null) this.ref.close(true);
      else {
        this.error.set(problem);
        this.form.controls.adminPassword.setValue('');
      }
    } finally {
      this.busy.set(false);
    }
  }
}
