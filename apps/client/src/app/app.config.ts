import {
  provideHttpClient,
  withInterceptorsFromDi,
  withXsrfConfiguration,
} from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideClientModules } from '@mcrs/core-client';
import { clientModules, clientModuleVersions } from './modules.generated';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // Routes, slots, providers and styles of the installed modules (with the router), and the
    // handshake with the server on startup (spec 9).
    provideClientModules(clientModules, { versions: clientModuleVersions }),
    // CSRF (spec 12.1): the server sets the readable cookie mcrs_csrf, and Angular copies it into the
    // header X-CSRF-Token of every POST, PUT, PATCH and DELETE to the same server.
    // Interceptors from DI: modules contribute them with HTTP_INTERCEPTORS in their providers.
    provideHttpClient(
      withXsrfConfiguration({ cookieName: 'mcrs_csrf', headerName: 'X-CSRF-Token' }),
      withInterceptorsFromDi(),
    ),
  ],
};
