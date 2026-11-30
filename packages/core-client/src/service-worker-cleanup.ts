import { DOCUMENT } from '@angular/common';
import { Injectable, InjectionToken, inject } from '@angular/core';

/** What the cleanup needs from the browser (a token, so tests can stand in for it). */
export interface ServiceWorkerHost {
  /** The registered service workers of this origin (empty where there are none or no support). */
  registrations(): Promise<Array<{ unregister(): Promise<boolean> }>>;
  /** Whether a service worker controls this page right now. */
  controlled(): boolean;
  cacheNames(): Promise<string[]>;
  deleteCache(name: string): Promise<boolean>;
  reload(): void;
  /** Per-tab memory, so the page reloads at most once. */
  session: Pick<Storage, 'getItem' | 'setItem'> | null;
}

export const SERVICE_WORKER_HOST = new InjectionToken<ServiceWorkerHost>(
  'mcrs service worker host',
  {
    providedIn: 'root',
    factory: () => {
      const window = inject(DOCUMENT).defaultView;
      const container = window?.navigator.serviceWorker;
      const caches = window?.caches;
      let session: Storage | null = null;
      try {
        session = window?.sessionStorage ?? null;
      } catch {
        // storage not allowed
      }
      return {
        registrations: async () => [...((await container?.getRegistrations()) ?? [])],
        controlled: () => container?.controller != null,
        cacheNames: async () => (await caches?.keys()) ?? [],
        deleteCache: async (name) => (await caches?.delete(name)) ?? false,
        reload: () => window?.location.reload(),
        session,
      };
    },
  },
);

/** Marks that the page was reloaded once after the cleanup. */
export const CLEANUP_RELOADED_KEY = 'mcrs.swCleanupReloaded';

/**
 * The kill switch (spec 13.8): when the server has no `pwa` module, a phone may still hold the
 * service worker and caches of an earlier build that had it. The core then unregisters every service
 * worker of this origin and deletes the Angular service worker's caches (`ngsw:…`). A page that was
 * still controlled by such a worker is loaded once more, so it runs from the network. Runs only after
 * a successful handshake: offline nothing is removed. IndexedDB (an offline queue) is left alone.
 */
@Injectable({ providedIn: 'root' })
export class ServiceWorkerCleanup {
  private readonly host = inject(SERVICE_WORKER_HOST);

  async run(): Promise<void> {
    try {
      const registrations = await this.host.registrations();
      const controlled = this.host.controlled();
      for (const registration of registrations) await registration.unregister();
      for (const name of await this.host.cacheNames())
        if (name.startsWith('ngsw:')) await this.host.deleteCache(name);
      const session = this.host.session;
      if (controlled && session?.getItem(CLEANUP_RELOADED_KEY) === null) {
        session.setItem(CLEANUP_RELOADED_KEY, '1');
        this.host.reload();
      }
    } catch (error) {
      console.warn('MCRS: removing the old service worker failed', error);
    }
  }
}
