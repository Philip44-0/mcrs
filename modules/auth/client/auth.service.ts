import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { AuthUser, Session } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** The areas a role leads to, in the order the login offers them. */
export const AREAS = [
  { role: 'waiter', home: '/waiter/tables', label: 'auth.choose.waiter' },
  { role: 'admin', home: '/admin', label: 'auth.choose.admin' },
  { role: 'display', home: '/display', label: 'auth.choose.display' },
] as const;

/** The areas this user may work in. */
export function areasOf(user: AuthUser): Array<(typeof AREAS)[number]> {
  return AREAS.filter((area) => user.roles.includes(area.role));
}

/** Where a user goes after login: their area, or null when they have several and choose. */
export function homeOf(user: AuthUser): string | null {
  const areas = areasOf(user);
  if (areas.length > 1) return null;
  return areas[0]?.home ?? '/login'; // no area: nothing to do in this app yet
}

/**
 * The session of this browser, as the auth module's server part reports it. The session itself is the
 * HttpOnly cookie; this only mirrors who is logged in, so the client can show the right screens. The
 * server stays the authority for every request.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private loading: Promise<void> | null = null;

  readonly session = signal<Session | null>(null);
  readonly user = computed(() => this.session()?.user ?? null);
  /** A note for the login screen, for example that the session ended. Read once with `takeNotice()`. */
  private readonly notice = signal<string | null>(null);

  /** Asks the server once who is logged in (`GET /api/auth/me`); later calls wait for that answer. */
  ensureLoaded(): Promise<void> {
    this.loading ??= this.load();
    return this.loading;
  }

  private async load(): Promise<void> {
    try {
      this.session.set(await firstValueFrom(this.http.get<Session>('/api/auth/me')));
    } catch (error) {
      if (!(error instanceof HttpErrorResponse && error.status === 401))
        console.warn('MCRS: could not ask the server who is logged in', error);
      this.session.set(null);
    }
  }

  async login(username: string, password: string): Promise<Session> {
    const session = await firstValueFrom(
      this.http.post<Session>('/api/auth/login', { username, password }),
    );
    this.loading = Promise.resolve();
    this.session.set(session);
    return session;
  }

  /** Ends the session on the server and here. */
  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/auth/logout', {}));
    } finally {
      this.loading = Promise.resolve();
      this.session.set(null);
    }
  }

  /** The server no longer accepts the session (see SessionExpiredInterceptor): forget it. */
  sessionEnded(): void {
    this.loading = Promise.resolve();
    this.session.set(null);
    this.notice.set('auth.sessionEnded'); // a translation key
  }

  /** The note for the login screen (a translation key), if there is one; it is shown once. */
  takeNotice(): string | null {
    const text = this.notice();
    this.notice.set(null);
    return text;
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<Session> {
    const session = await firstValueFrom(
      this.http.post<Session>('/api/auth/change-password', { currentPassword, newPassword }),
    );
    this.session.set(session);
    return session;
  }
}

/** The message of an MCRS error answer (spec 10.2), or the fallback. */
export function errorMessage(failure: unknown, fallback: string): string {
  if (failure instanceof HttpErrorResponse) {
    const message = (failure.error as { error?: { message?: unknown } } | null)?.error?.message;
    if (typeof message === 'string') return message;
  }
  return fallback;
}
