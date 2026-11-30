import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { DIALOG_DATA, DIALOG_REF, TranslatePipe, TranslateService } from '@mcrs/core-client';
import type { DialogRef, UserSummary } from '@mcrs/shared';
import { USER_DIALOG_STYLES } from './users-admin.styles';

/** The roles the user page offers as checkboxes. Other roles a user already has are kept. */
export const KNOWN_ROLES = ['waiter', 'admin', 'display'] as const;

/** What the user dialog asks for. `username` and `password` only matter for a new user. */
export interface UserForm {
  username: string;
  displayName: string;
  password: string;
  roles: string[];
}

/**
 * A dialog that saves on its own: `save` sends the request and answers null when it worked, or the
 * message to show. The dialog stays open with the input on an error, and closes with `true` after
 * saving.
 */
export interface SavingDialogData<V> {
  save(value: V): Promise<string | null>;
}

export interface UserDialogData extends SavingDialogData<UserForm> {
  /** The user to edit; without it, the dialog creates a new user. */
  user?: UserSummary;
}

/**
 * Creates a user (username, display name, temporary password, roles) or edits one (display name and
 * roles; the username cannot change).
 */
@Component({
  selector: 'mcrs-auth-user-dialog',
  imports: [ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" data-mcrs-module="auth">
      @if (user; as existing) {
        <p class="mcrs-auth-hint">{{ 'auth.username' | t }}: {{ existing.username }}</p>
      } @else {
        <label>
          {{ 'auth.username' | t }}
          <input
            formControlName="username"
            autocomplete="off"
            autocapitalize="none"
            spellcheck="false"
          />
        </label>
      }
      <label>
        {{ 'auth.displayName' | t }}
        <input formControlName="displayName" autocomplete="off" />
      </label>
      @if (user === undefined) {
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
        <p class="mcrs-auth-hint">{{ 'auth.users.temporaryHint' | t }}</p>
      }
      <fieldset>
        <legend>{{ 'auth.users.roles' | t }}</legend>
        @for (role of roleChoices; track role) {
          <label class="mcrs-auth-check">
            <input
              type="checkbox"
              [checked]="roles().includes(role)"
              (change)="toggle(role)"
              [attr.data-role]="role"
            />
            {{ roleLabel(role) }}
          </label>
        }
      </fieldset>
      @if (error(); as message) {
        <p role="alert">{{ message }}</p>
      }
      <button type="submit" [disabled]="busy()">
        {{ (user === undefined ? 'auth.users.create' : 'auth.users.save') | t }}
      </button>
    </form>
  `,
  styles: USER_DIALOG_STYLES,
})
export class UserDialog {
  private readonly ref = inject(DIALOG_REF) as DialogRef<boolean>;
  private readonly data = inject(DIALOG_DATA) as UserDialogData;
  private readonly translate = inject(TranslateService);

  protected readonly user = this.data.user;
  /** The known roles, then any other role the user already has. */
  protected readonly roleChoices: string[] = [
    ...KNOWN_ROLES,
    ...(this.user?.roles ?? []).filter(
      (role) => !(KNOWN_ROLES as readonly string[]).includes(role),
    ),
  ];
  protected readonly roles = signal<string[]>(this.user?.roles ?? ['waiter']);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({
    username: [''],
    displayName: [this.user?.displayName ?? ''],
    password: [''],
  });

  protected roleLabel(role: string): string {
    return (KNOWN_ROLES as readonly string[]).includes(role)
      ? this.translate.t(`auth.role.${role}`)
      : role;
  }

  protected toggle(role: string): void {
    this.roles.update((roles) =>
      roles.includes(role) ? roles.filter((r) => r !== role) : [...roles, role],
    );
  }

  async submit(): Promise<void> {
    const value = this.form.getRawValue();
    const form: UserForm = {
      username: value.username.trim(),
      displayName: value.displayName.trim(),
      password: value.password,
      roles: this.roleChoices.filter((role) => this.roles().includes(role)),
    };
    const creating = this.user === undefined;
    if (form.displayName === '' || (creating && (form.username === '' || form.password === '')))
      return this.error.set(this.translate.t('auth.fillEverything'));
    if (form.roles.length === 0) return this.error.set(this.translate.t('auth.users.roleRequired'));

    this.busy.set(true);
    this.error.set(null);
    try {
      const problem = await this.data.save(form);
      if (problem === null) this.ref.close(true);
      else this.error.set(problem);
    } finally {
      this.busy.set(false);
    }
  }
}
