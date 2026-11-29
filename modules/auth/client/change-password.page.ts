import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService, errorMessage, homeOf } from './auth.service';
import { AUTH_FORM_STYLES } from './styles';

/**
 * `/change-password`: the logged-in user chooses a new password. Users with `mustChangePassword`
 * (new users, reset passwords) are sent here before they can work.
 */
@Component({
  selector: 'mcrs-auth-change-password',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" data-mcrs-module="auth">
      <h1>Choose a new password</h1>
      @if (auth.session()?.mustChangePassword) {
        <p class="mcrs-auth-notice">Your password was set by an admin. Please choose your own.</p>
      }
      <label>
        Current password
        <input formControlName="current" type="password" autocomplete="current-password" />
      </label>
      <label>
        New password
        <input formControlName="next" type="password" autocomplete="new-password" />
      </label>
      <label>
        Repeat new password
        <input formControlName="repeat" type="password" autocomplete="new-password" />
      </label>
      @if (error(); as message) {
        <p class="mcrs-auth-error" role="alert">{{ message }}</p>
      }
      <button type="submit" [disabled]="busy()">Save password</button>
    </form>
  `,
  styles: AUTH_FORM_STYLES,
})
export class ChangePasswordPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    current: ['', Validators.required],
    next: ['', Validators.required],
    repeat: ['', Validators.required],
  });

  async submit(): Promise<void> {
    const { current, next, repeat } = this.form.getRawValue();
    if (this.form.invalid) return this.error.set('Please fill in every field.');
    if (next !== repeat) return this.error.set('The two new passwords are not the same.');

    this.busy.set(true);
    this.error.set(null);
    try {
      const session = await this.auth.changePassword(current, next);
      await this.router.navigateByUrl(homeOf(session.user) ?? '/login');
    } catch (failure) {
      this.error.set(errorMessage(failure, 'The password could not be changed. Please try again.'));
    } finally {
      this.busy.set(false);
    }
  }
}
