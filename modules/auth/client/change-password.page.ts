import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService, PasswordInput } from '@mcrs/core-client';
import { AuthService, errorMessage, homeOf } from './auth.service';
import { AUTH_FORM_STYLES } from './styles';

/**
 * `/change-password`: the logged-in user chooses a new password. Users with `mustChangePassword`
 * (new users, reset passwords) are sent here before they can work.
 */
@Component({
  selector: 'mcrs-auth-change-password',
  imports: [ReactiveFormsModule, TranslatePipe, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" data-mcrs-module="auth">
      <h1>{{ 'auth.change.title' | t }}</h1>
      @if (auth.session()?.mustChangePassword) {
        <p class="mcrs-auth-notice">{{ 'auth.change.mustChange' | t }}</p>
      }
      <label>
        {{ 'auth.change.current' | t }}
        <mcrs-password-input>
          <input formControlName="current" type="password" autocomplete="current-password" />
        </mcrs-password-input>
      </label>
      <label>
        {{ 'auth.change.next' | t }}
        <mcrs-password-input>
          <input formControlName="next" type="password" autocomplete="new-password" />
        </mcrs-password-input>
      </label>
      <label>
        {{ 'auth.change.repeat' | t }}
        <mcrs-password-input>
          <input formControlName="repeat" type="password" autocomplete="new-password" />
        </mcrs-password-input>
      </label>
      @if (error(); as message) {
        <p class="mcrs-auth-error" role="alert">{{ message }}</p>
      }
      <button type="submit" [disabled]="busy()">{{ 'auth.change.submit' | t }}</button>
    </form>
  `,
  styles: AUTH_FORM_STYLES,
})
export class ChangePasswordPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    current: ['', Validators.required],
    next: ['', Validators.required],
    repeat: ['', Validators.required],
  });

  async submit(): Promise<void> {
    const { current, next, repeat } = this.form.getRawValue();
    if (this.form.invalid) return this.error.set(this.translate.t('auth.fillEverything'));
    if (next !== repeat) return this.error.set(this.translate.t('auth.change.mismatch'));

    this.busy.set(true);
    this.error.set(null);
    try {
      const session = await this.auth.changePassword(current, next);
      await this.router.navigateByUrl(homeOf(session.user) ?? '/login');
    } catch (failure) {
      this.error.set(errorMessage(failure, this.translate.t('auth.change.failed')));
    } finally {
      this.busy.set(false);
    }
  }
}
