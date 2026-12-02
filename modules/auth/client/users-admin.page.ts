import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal, type OnInit } from '@angular/core';
import { DIALOG_SERVICE, TranslatePipe, TranslateService } from '@mcrs/core-client';
import type {
  CreateUserRequest,
  ResetPasswordRequest,
  UpdateUserRequest,
  UserSummary,
} from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { AuthService } from './auth.service';
import { PasswordDialog, type PasswordDialogData, type PasswordForm } from './password-dialog';
import { KNOWN_ROLES, UserDialog, type UserDialogData, type UserForm } from './user-dialog';

/** Server error codes and the translation shown for them; anything else gets `auth.users.failed`. */
const MESSAGES: Record<string, string> = {
  'auth.lastAdmin': 'auth.users.lastAdmin',
  'auth.usernameTaken': 'auth.users.usernameTaken',
  'auth.passwordRequired': 'auth.users.passwordRequired',
  'auth.tooManyAttempts': 'auth.users.tooManyAttempts',
  'auth.passwordTooShort': 'auth.users.passwordTooShort',
  'auth.passwordTooLong': 'auth.users.passwordTooLong',
  'auth.invalidUsername': 'auth.users.invalidUsername',
  'auth.invalidDisplayName': 'auth.users.invalidDisplayName',
  'auth.invalidRoles': 'auth.users.roleRequired',
  'auth.userNotFound': 'auth.users.notFound',
};

/**
 * `/admin/users` (spec 12.1): the users as cards. Admins create users with a temporary password, edit
 * the display name and the roles, and deactivate, reset the password of or delete a user after
 * entering their own password again.
 */
@Component({
  selector: 'mcrs-auth-users-admin',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mcrs-users" data-mcrs-module="auth">
      <h1>{{ 'auth.users.title' | t }}</h1>
      @if (notice(); as message) {
        <p class="mcrs-users-error" role="alert">{{ message }}</p>
      }
      @if (list(); as list) {
        <button type="button" class="mcrs-users-add" (click)="add()">
          <span aria-hidden="true">+</span> {{ 'auth.users.new' | t }}
        </button>
        <ul class="mcrs-users-list">
          @for (user of list; track user.id) {
            <li class="mcrs-users-entry" [class.mcrs-users-off]="!user.active">
              <div class="mcrs-users-main">
                <span class="mcrs-users-name">
                  {{ user.displayName }}
                  @if (user.id === me()) {
                    <span class="mcrs-users-note">{{ 'auth.users.you' | t }}</span>
                  }
                </span>
                <span class="mcrs-users-username">{{ user.username }}</span>
                <span class="mcrs-users-roles">
                  @for (role of user.roles; track role) {
                    <span class="mcrs-users-role">{{ roleLabel(role) }}</span>
                  }
                </span>
                @if (!user.active) {
                  <span class="mcrs-users-note">{{ 'auth.users.inactive' | t }}</span>
                } @else if (user.mustChangePassword) {
                  <span class="mcrs-users-note">{{ 'auth.users.mustChange' | t }}</span>
                }
              </div>
              <div class="mcrs-users-actions">
                <button
                  type="button"
                  class="mcrs-users-edit"
                  [attr.aria-label]="('auth.users.edit' | t) + ': ' + user.displayName"
                  (click)="edit(user)"
                >
                  {{ 'auth.users.edit' | t }}
                </button>
                <button
                  type="button"
                  class="mcrs-users-active"
                  [attr.aria-label]="
                    ((user.active ? 'auth.users.deactivate' : 'auth.users.activate') | t) +
                    ': ' +
                    user.displayName
                  "
                  (click)="toggleActive(user)"
                >
                  {{ (user.active ? 'auth.users.deactivate' : 'auth.users.activate') | t }}
                </button>
                <button
                  type="button"
                  class="mcrs-users-reset"
                  [attr.aria-label]="('auth.users.reset' | t) + ': ' + user.displayName"
                  (click)="reset(user)"
                >
                  {{ 'auth.users.reset' | t }}
                </button>
                <button
                  type="button"
                  class="mcrs-users-delete"
                  [attr.aria-label]="('auth.users.delete' | t) + ': ' + user.displayName"
                  (click)="remove(user)"
                >
                  {{ 'auth.users.delete' | t }}
                </button>
              </div>
            </li>
          }
        </ul>
      } @else if (failed()) {
        <p class="mcrs-users-error" role="alert">{{ 'auth.users.loadFailed' | t }}</p>
      } @else {
        <p class="mcrs-users-muted">{{ 'auth.loading' | t }}</p>
      }
    </div>
  `,
  styles: `
    .mcrs-users {
      display: grid;
      gap: var(--mcrs-space-3);
    }
    h1 {
      margin: 0;
      font-size: 1.5rem;
    }
    .mcrs-users-list {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(20rem, 100%), 1fr));
      gap: var(--mcrs-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .mcrs-users-entry {
      display: grid;
      grid-template-rows: 1fr auto;
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      overflow: hidden;
    }
    .mcrs-users-main {
      display: grid;
      align-content: start;
      gap: var(--mcrs-space-1);
      padding: var(--mcrs-space-2) var(--mcrs-space-3);
    }
    .mcrs-users-name {
      font-size: 1.125rem;
      font-weight: 700;
      overflow-wrap: anywhere;
    }
    .mcrs-users-username,
    .mcrs-users-note {
      color: var(--mcrs-color-muted);
      font-size: 0.875rem;
      font-weight: 400;
      overflow-wrap: anywhere;
    }
    .mcrs-users-roles {
      display: flex;
      flex-wrap: wrap;
      gap: var(--mcrs-space-1);
    }
    .mcrs-users-role {
      padding: 0 var(--mcrs-space-2);
      border-radius: 999px;
      background: color-mix(in srgb, var(--mcrs-color-accent) 12%, var(--mcrs-color-surface));
      font-size: 0.875rem;
    }
    .mcrs-users-off .mcrs-users-main {
      background: var(--mcrs-color-bg);
      color: var(--mcrs-color-muted);
    }
    .mcrs-users-off .mcrs-users-name {
      text-decoration: line-through;
    }
    .mcrs-users-actions {
      display: grid;
      grid-template-columns: 1fr 1fr;
      border-top: 1px solid var(--mcrs-color-border);
    }
    .mcrs-users-actions button {
      min-height: var(--mcrs-tap-target);
      padding: 0 var(--mcrs-space-2);
      border: 0;
      background: transparent;
      color: var(--mcrs-color-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-users-actions button:nth-child(even) {
      border-left: 1px solid var(--mcrs-color-border);
    }
    .mcrs-users-actions button:nth-child(n + 3) {
      border-top: 1px solid var(--mcrs-color-border);
    }
    .mcrs-users-actions .mcrs-users-delete {
      color: var(--mcrs-color-danger);
    }
    .mcrs-users-add {
      min-height: var(--mcrs-tap-target);
      border: 1px dashed var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-accent);
      font: inherit;
      font-weight: 600;
    }
    .mcrs-users-error {
      margin: 0;
      color: var(--mcrs-color-danger);
    }
    .mcrs-users-muted {
      color: var(--mcrs-color-muted);
    }
  `,
})
export class UsersAdminPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly dialogs = inject(DIALOG_SERVICE);
  private readonly translate = inject(TranslateService);
  private readonly auth = inject(AuthService);

  protected readonly list = signal<UserSummary[] | null>(null);
  protected readonly failed = signal(false);
  /** A message (translated) for a change made without a dialog, such as activating. */
  protected readonly notice = signal<string | null>(null);
  protected readonly me = () => this.auth.user()?.id;

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const answer = await firstValueFrom(
        this.http.get<{ users: UserSummary[] }>('/api/auth/users'),
      );
      this.list.set(answer.users);
    } catch {
      this.failed.set(true);
    }
  }

  protected roleLabel(role: string): string {
    return (KNOWN_ROLES as readonly string[]).includes(role)
      ? this.translate.t(`auth.role.${role}`)
      : role;
  }

  async add(): Promise<void> {
    this.notice.set(null);
    const data: UserDialogData = {
      save: (form: UserForm) =>
        this.attempt(async () => {
          const body: CreateUserRequest = {
            username: form.username,
            displayName: form.displayName,
            password: form.password,
            roles: form.roles,
          };
          const { user } = await firstValueFrom(
            this.http.post<{ user: UserSummary }>('/api/auth/users', body),
          );
          this.list.update((list) => [...(list ?? []), user]);
        }),
    };
    await this.dialogs.open(UserDialog, { title: this.translate.t('auth.users.new'), data }).closed;
  }

  async edit(user: UserSummary): Promise<void> {
    this.notice.set(null);
    const data: UserDialogData = {
      user,
      save: (form: UserForm) =>
        this.attempt(() => this.patch(user, { displayName: form.displayName, roles: form.roles })),
    };
    await this.dialogs.open(UserDialog, {
      title: this.translate.t('auth.users.editTitle', { name: user.displayName }),
      data,
    }).closed;
  }

  /** Deactivating needs the admin's password; activating again does not. */
  async toggleActive(user: UserSummary): Promise<void> {
    this.notice.set(null);
    if (!user.active) {
      const problem = await this.attempt(() => this.patch(user, { active: true }));
      this.notice.set(problem);
      return;
    }
    await this.confirm(
      {
        message: this.translate.t('auth.users.deactivateMessage', { name: user.displayName }),
        confirmLabel: this.translate.t('auth.users.deactivate'),
        danger: true,
      },
      this.translate.t('auth.users.deactivateTitle'),
      ({ adminPassword }) => this.patch(user, { active: false, adminPassword }),
    );
  }

  async reset(user: UserSummary): Promise<void> {
    this.notice.set(null);
    await this.confirm(
      {
        message: this.translate.t('auth.users.resetMessage', { name: user.displayName }),
        confirmLabel: this.translate.t('auth.users.reset'),
        newPassword: true,
      },
      this.translate.t('auth.users.resetTitle'),
      async ({ adminPassword, password }) => {
        const body: ResetPasswordRequest = { password: password ?? '', adminPassword };
        const { user: updated } = await firstValueFrom(
          this.http.post<{ user: UserSummary }>(
            `/api/auth/users/${encodeURIComponent(user.id)}/reset-password`,
            body,
          ),
        );
        this.replace(updated);
      },
    );
  }

  async remove(user: UserSummary): Promise<void> {
    this.notice.set(null);
    await this.confirm(
      {
        message: this.translate.t('auth.users.deleteMessage', { name: user.displayName }),
        confirmLabel: this.translate.t('auth.users.delete'),
        danger: true,
      },
      this.translate.t('auth.users.deleteTitle'),
      async ({ adminPassword }) => {
        await firstValueFrom(
          this.http.delete(`/api/auth/users/${encodeURIComponent(user.id)}`, {
            body: { adminPassword },
          }),
        );
        this.list.update((list) => (list ?? []).filter((u) => u.id !== user.id));
      },
    );
  }

  /** Opens the password dialog; `work` runs with what the admin entered. */
  private async confirm(
    options: Omit<PasswordDialogData, 'save'>,
    title: string,
    work: (form: PasswordForm) => Promise<void>,
  ): Promise<void> {
    const data: PasswordDialogData = {
      ...options,
      save: (form) => this.attempt(() => work(form)),
    };
    await this.dialogs.open(PasswordDialog, { title, size: 'small', data }).closed;
  }

  private async patch(user: UserSummary, change: UpdateUserRequest): Promise<void> {
    const { user: updated } = await firstValueFrom(
      this.http.patch<{ user: UserSummary }>(
        `/api/auth/users/${encodeURIComponent(user.id)}`,
        change,
      ),
    );
    this.replace(updated);
  }

  private replace(updated: UserSummary): void {
    this.list.update((list) => (list ?? []).map((u) => (u.id === updated.id ? updated : u)));
  }

  /** Runs a request: null when it worked, otherwise the message to show. */
  private async attempt(work: () => Promise<void>): Promise<string | null> {
    try {
      await work();
      return null;
    } catch (failure) {
      const error =
        failure instanceof HttpErrorResponse
          ? (
              failure.error as {
                error?: { code?: string; details?: { minLength?: number; maxLength?: number } };
              } | null
            )?.error
          : undefined;
      const key = (error?.code !== undefined && MESSAGES[error.code]) || 'auth.users.failed';
      const details = error?.details ?? {};
      return this.translate.t(key, {
        min: details.minLength ?? 0,
        max: details.maxLength ?? 0,
      });
    }
  }
}
