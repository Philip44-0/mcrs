import { inject, provideAppInitializer } from '@angular/core';
import { provideServiceWorker } from '@angular/service-worker';
import {
  REQUEST_QUEUE,
  provideFeature,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { PwaSection, PwaState, serviceWorkerWanted } from './pwa';
import { OfflineQueue, QueueIndicator } from './queue';
import en from '../i18n/en.json';

/**
 * The PWA module (spec 13.8), client only: the app can be installed (web manifest and icons at
 * `/pwa/`) and its files are kept on the device by the Angular service worker (`ngsw-worker.js`,
 * configured in apps/client/ngsw-config.json; `/api` is never cached). The worker is registered only
 * in a production build on HTTPS or localhost. Without this module nothing registers a worker and
 * the page has no manifest.
 *
 * It also provides the offline queue (`REQUEST_QUEUE`, IndexedDB): orders that got no answer are sent
 * again by themselves when the connection is back, and the top bar shows how many wait.
 */
const pwa: ClientModule = {
  id: 'pwa',
  slots: [{ slot: 'shell.topbar.right', component: QueueIndicator, order: 5 }],
  providers: [
    OfflineQueue,
    { provide: REQUEST_QUEUE, useExisting: OfflineQueue },
    provideAppInitializer(() => void inject(OfflineQueue).start()),
    provideServiceWorker('ngsw-worker.js', {
      enabled: serviceWorkerWanted(currentEnvironment()),
      // After the app is stable (or 30 s at the latest), so the first load is not slowed down.
      registrationStrategy: 'registerWhenStable:30000',
    }),
    provideAppInitializer(() => inject(PwaState).start()),
    provideSettingsSection({
      id: 'pwa.app',
      titleKey: 'pwa.title',
      scope: 'device',
      roles: [],
      component: PwaSection,
      order: 30,
    }),
    provideTranslations(en),
    // Whether orders without an answer wait and go out by themselves (spec 13.8).
    provideFeature({
      id: 'pwa.offlineQueue',
      titleKey: 'pwa.feature.queue',
      descriptionKey: 'pwa.feature.queue.what',
      groupKey: 'pwa.title',
      defaultOn: true,
    }),
  ],
};

/** The environment at start-up, before injection exists (provideServiceWorker needs a value). */
function currentEnvironment() {
  const window = typeof globalThis.window === 'undefined' ? null : globalThis.window;
  return {
    secure: window?.isSecureContext === true,
    supported: window !== null && 'serviceWorker' in window.navigator,
  };
}

export default pwa;
