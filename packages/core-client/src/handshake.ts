import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { HandshakeRequest, HandshakeResponse, ModuleVersion } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { ServiceWorkerCleanup } from './service-worker-cleanup';

/**
 * Major version of the skeleton API this client is built for. It has to match the server's
 * (`CORE_API_MAJOR` in @mcrs/core-server); otherwise the handshake reports a mismatch.
 */
export const CLIENT_API = '1';

/**
 * The handshake (spec 9): on startup the client tells the server which modules its build contains, and
 * the server answers whether they match its own. On a mismatch the shell shows the mismatch screen;
 * with the policy "block" the app stops there, with "warn" the user can dismiss it. When the server has
 * no `pwa` module, a service worker left by an earlier build is removed (`ServiceWorkerCleanup`).
 */
@Injectable({ providedIn: 'root' })
export class HandshakeService {
  private readonly http = inject(HttpClient);
  private readonly cleanup = inject(ServiceWorkerCleanup);

  /** The server's answer, or null before it came or when the server could not be asked. */
  readonly result = signal<HandshakeResponse | null>(null);
  private readonly dismissed = signal(false);

  /** True while the mismatch screen has to be shown instead of the app. */
  readonly showMismatch = computed(() => {
    const result = this.result();
    if (result === null || result.compatible) return false;
    return result.policy === 'block' || !this.dismissed();
  });

  /** Asks the server. A failure (server down, old server) does not stop the app: it is only logged. */
  async run(modules: readonly ModuleVersion[]): Promise<void> {
    const request: HandshakeRequest = { clientApi: CLIENT_API, modules: [...modules] };
    try {
      const result = await firstValueFrom(
        this.http.post<HandshakeResponse>('/api/_core/handshake', request),
      );
      this.result.set(result);
      // Kill switch (spec 13.8): no pwa on the server, so no service worker may stay on the device.
      // Not awaited: the app starts meanwhile. Only `false` counts (an older server sends nothing).
      if (result.serviceWorker === false) void this.cleanup.run();
    } catch (error) {
      console.warn('MCRS: the handshake with the server failed', error);
    }
  }

  /** Hides the screen for the rest of the session; only possible with the policy "warn". */
  dismiss(): void {
    if (this.result()?.policy === 'warn') this.dismissed.set(true);
  }
}
