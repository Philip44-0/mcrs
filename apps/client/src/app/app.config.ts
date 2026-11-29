import { provideHttpClient, withXsrfConfiguration } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    // CSRF (spec 12.1): the server sets the readable cookie mcrs_csrf, and Angular copies it into the
    // header X-CSRF-Token of every POST, PUT, PATCH and DELETE to the same server.
    provideHttpClient(
      withXsrfConfiguration({ cookieName: 'mcrs_csrf', headerName: 'X-CSRF-Token' }),
    ),
  ],
};
