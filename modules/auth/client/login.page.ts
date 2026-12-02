import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
  type OnInit,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService, PasswordInput } from '@mcrs/core-client';
import { AuthService, areasOf, errorMessage, homeOf } from './auth.service';
import { SetupComponent } from './setup.component';
import { SetupService } from './setup.service';
import { AUTH_FORM_STYLES } from './styles';

type View = 'loading' | 'setup' | 'login' | 'choose';

/**
 * The one door (spec 12.1): `/login` for waiters and admins. A fresh installation shows the first-run
 * setup here first. After login, admins go to /admin, waiters to /waiter/tables, users with both roles
 * choose, and users who have to change their password go to /change-password.
 */
@Component({
  selector: 'mcrs-auth-login',
  imports: [ReactiveFormsModule, SetupComponent, TranslatePipe, PasswordInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-auth" data-mcrs-module="auth">
      @switch (view()) {
        @case ('setup') {
          <mcrs-auth-setup (done)="setupDone()" />
        }
        @case ('login') {
          <form [formGroup]="form" (ngSubmit)="submit()">
            <h1>{{ 'auth.login.title' | t }}</h1>
            @if (notice(); as text) {
              <p class="mcrs-auth-notice">{{ text }}</p>
            }
            <label>
              {{ 'auth.username' | t }}
              <input
                formControlName="username"
                autocomplete="username"
                autocapitalize="none"
                autocorrect="off"
                spellcheck="false"
                enterkeyhint="next"
              />
            </label>
            <label>
              {{ 'auth.password' | t }}
              <mcrs-password-input>
                <input
                  formControlName="password"
                  type="password"
                  autocomplete="current-password"
                  enterkeyhint="go"
                />
              </mcrs-password-input>
            </label>
            @if (error(); as message) {
              <p class="mcrs-auth-error" role="alert">{{ message }}</p>
            }
            <button type="submit" class="mcrs-auth-primary" [disabled]="busy()">
              {{ 'auth.login.submit' | t }}
            </button>
          </form>
        }
        @case ('choose') {
          <section class="mcrs-auth-choose">
            <h1>{{ 'auth.choose.hello' | t: { name: auth.user()?.displayName ?? '' } }}</h1>
            <p>{{ 'auth.choose.question' | t }}</p>
            @for (area of choices(); track area.role) {
              <button type="button" class="mcrs-auth-primary" (click)="go(area.home)">
                {{ area.label | t }}
              </button>
            }
          </section>
        }
        @default {
          <p class="mcrs-auth-notice">{{ 'auth.loading' | t }}</p>
        }
      }
    </div>
  `,
  styles: AUTH_FORM_STYLES,
})
export class LoginPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly setup = inject(SetupService);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);

  protected readonly view = signal<View>('loading');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  /** The areas offered when the user may work in several. */
  protected readonly choices = computed(() => {
    const user = this.auth.user();
    return user === null ? [] : areasOf(user);
  });

  protected readonly form = inject(NonNullableFormBuilder).group({
    username: ['', Validators.required],
    password: ['', Validators.required],
  });

  async ngOnInit(): Promise<void> {
    await this.auth.ensureLoaded();
    const session = this.auth.session();
    if (session !== null) {
      // Logged in already: the same way as after a login.
      if (session.mustChangePassword) return void this.router.navigateByUrl('/change-password');
      const home = homeOf(session.user);
      if (home === null) return this.view.set('choose');
      if (home !== '/login') return void this.router.navigateByUrl(home);
    }
    let needed = false;
    try {
      needed = await this.setup.isNeeded();
    } catch {
      // The server cannot say: show the login, which reports the problem when it is used.
    }
    const notice = this.auth.takeNotice();
    this.notice.set(notice === null ? null : this.translate.t(notice));
    this.view.set(needed ? 'setup' : 'login');
  }

  protected setupDone(): void {
    this.notice.set(this.translate.t('auth.setup.done'));
    this.view.set('login');
  }

  async submit(): Promise<void> {
    const { username, password } = this.form.getRawValue();
    if (this.form.invalid) return this.error.set(this.translate.t('auth.login.missing'));

    this.busy.set(true);
    this.error.set(null);
    try {
      const session = await this.auth.login(username, password);
      this.form.controls.password.reset();
      if (session.mustChangePassword)
        return void (await this.router.navigateByUrl('/change-password'));
      const home = homeOf(session.user);
      if (home === null) return this.view.set('choose');
      if (home === '/login') return this.error.set(this.translate.t('auth.login.noArea'));
      await this.router.navigateByUrl(home);
    } catch (failure) {
      this.error.set(errorMessage(failure, this.translate.t('auth.login.failed')));
    } finally {
      this.busy.set(false);
    }
  }

  protected go(url: string): void {
    void this.router.navigateByUrl(url);
  }
}
