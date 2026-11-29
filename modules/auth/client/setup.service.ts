import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { AuthUser, SetupRequest, SetupStatus } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';

/** Talks to the first-run setup of the auth module (`/api/auth/setup-status` and `/api/auth/setup`). */
@Injectable({ providedIn: 'root' })
export class SetupService {
  private readonly http = inject(HttpClient);

  /** Whether the setup screen has to be shown: true while no user exists. */
  async isNeeded(): Promise<boolean> {
    const status = await firstValueFrom(this.http.get<SetupStatus>('/api/auth/setup-status'));
    return status.needed;
  }

  /** Creates the first admin. Rejects with the server's error (for example 409 `auth.setupDone`). */
  async createFirstAdmin(request: SetupRequest): Promise<AuthUser> {
    const answer = await firstValueFrom(
      this.http.post<{ user: AuthUser }>('/api/auth/setup', request),
    );
    return answer.user;
  }
}
