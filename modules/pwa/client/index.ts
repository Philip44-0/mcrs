import { inject, provideAppInitializer } from '@angular/core';
import { provideServiceWorker } from '@angular/service-worker';
import { provideSettingsSection, provideTranslations, type ClientModule } from '@mcrs/core-client';
import { PwaSection, PwaState, serviceWorkerWanted } from './pwa';
import en from '../i18n/en.json';

/**
 * The PWA module (spec 13.8), client only: the app can be installed (web manifest and icons at
 * `/pwa/`) and its files are kept on the device by the Angular service worker (`ngsw-worker.js`,
 * configured in apps/client/ngsw-config.json; `/api` is never cached). The worker is registered only
 * in a production build on HTTPS or localhost. Without this module nothing registers a worker and
 * the page has no manifest.
 */
const pwa: ClientModule = {
  id: 'pwa',
  providers: [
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
