import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe } from '@mcrs/core-client';
import { AuthService } from './auth.service';

/** In the top bar (`shell.topbar.right`): who is logged in, and the logout button. */
@Component({
  selector: 'mcrs-auth-user-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    @if (auth.user(); as user) {
      <span class="mcrs-auth-name">{{ user.displayName }}</span>
      <button type="button" class="mcrs-auth-logout" [disabled]="busy()" (click)="logout()">
        {{ 'auth.logout' | t }}
      </button>
    }
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: var(--mcrs-space-2);
    }
    .mcrs-auth-name {
      max-width: 8rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--mcrs-color-muted);
    }
    button {
      padding: 0 var(--mcrs-space-2);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: transparent;
      color: var(--mcrs-color-text);
    }
  `,
})
export class UserMenu {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly busy = signal(false);

  async logout(): Promise<void> {
    this.busy.set(true);
    try {
      await this.auth.logout();
    } catch {
      // The cookie may already be gone; the client forgets the session either way.
    } finally {
      this.busy.set(false);
      await this.router.navigateByUrl('/login');
    }
  }
}
