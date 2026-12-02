import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslatePipe, TranslateService, PasswordInput } from '@mcrs/core-client';
import type { AuthUser } from '@mcrs/shared';
import { SetupService } from './setup.service';
import { AUTH_FORM_STYLES } from './styles';

/**
 * The first-run setup screen: creates the first admin while no user exists. The login page shows it
 * when `SetupService.isNeeded()` says so, and listens to `done`.
 */
@Component({
  selector: 'mcrs-auth-setup',
  imports: [ReactiveFormsModule, TranslatePipe, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: AUTH_FORM_STYLES,
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" data-mcrs-module="auth">
      <h1>{{ 'auth.setup.title' | t }}</h1>
      <p>{{ 'auth.setup.intro' | t }}</p>

      <label>
        {{ 'auth.username' | t }}
        <input
          formControlName="username"
          autocomplete="username"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
        />
      </label>
      <label>
        {{ 'auth.displayName' | t }}
        <input formControlName="displayName" autocomplete="name" />
      </label>
      <label>
        {{ 'auth.password' | t }}
        <mcrs-password-input>
          <input formControlName="password" type="password" autocomplete="new-password" />
        </mcrs-password-input>
      </label>
      <label>
        {{ 'auth.repeatPassword' | t }}
        <mcrs-password-input>
          <input formControlName="repeat" type="password" autocomplete="new-password" />
        </mcrs-password-input>
      </label>

      @if (error(); as message) {
        <p role="alert">{{ message }}</p>
      }
      <button type="submit" [disabled]="busy()">{{ 'auth.setup.submit' | t }}</button>
    </form>
  `,
})
export class SetupComponent {
  private readonly setup = inject(SetupService);
  private readonly translate = inject(TranslateService);

  /** The first admin, once it was created. */
  readonly done = output<AuthUser>();

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    username: ['', Validators.required],
    displayName: ['', Validators.required],
    password: ['', Validators.required],
    repeat: ['', Validators.required],
  });

  async submit(): Promise<void> {
    const { username, displayName, password, repeat } = this.form.getRawValue();
    if (this.form.invalid) return this.error.set(this.translate.t('auth.fillEverything'));
    if (password !== repeat) return this.error.set(this.translate.t('auth.setup.mismatch'));

    this.busy.set(true);
    this.error.set(null);
    try {
      this.done.emit(await this.setup.createFirstAdmin({ username, displayName, password }));
    } catch (failure) {
      this.error.set(messageOf(failure, this.translate.t('auth.setup.failed')));
    } finally {
      this.busy.set(false);
    }
  }
}

/** The message of an MCRS error answer (section 10.2), or a general one. */
function messageOf(failure: unknown, fallback: string): string {
  if (failure instanceof HttpErrorResponse) {
    const message = (failure.error as { error?: { message?: unknown } } | null)?.error?.message;
    if (typeof message === 'string') return message;
  }
  return fallback;
}
