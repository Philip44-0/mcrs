import { HTTP_INTERCEPTORS } from '@angular/common/http';
import { inject } from '@angular/core';
import {
  AREA_ACCESS,
  CURRENT_USER,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import en from '../i18n/en.json';
import { AuthService } from './auth.service';
import { areaAccess, requireSession, startRedirect } from './guards';
import { SessionExpiredInterceptor } from './session-expired.interceptor';
import { UserMenu } from './user-menu';

/**
 * The client part of the auth module: the login screen at /login (with the first-run setup), the
 * password change, the user menu with logout in the top bar, the guards of /admin and /waiter, and
 * the return to /login when the session ends while the app is open.
 */
const auth: ClientModule = {
  id: 'auth',
  routes: [
    {
      area: 'public',
      path: '',
      canActivate: [startRedirect],
      loadComponent: () => import('./login.page').then((m) => m.LoginPage),
    },
    {
      area: 'public',
      path: 'login',
      loadComponent: () => import('./login.page').then((m) => m.LoginPage),
    },
    {
      area: 'public',
      path: 'change-password',
      canActivate: [requireSession],
      loadComponent: () => import('./change-password.page').then((m) => m.ChangePasswordPage),
    },
  ],
  slots: [{ slot: 'shell.topbar.right', component: UserMenu, order: 90 }],
  providers: [
    provideTranslations(en),
    // Who is logged in, for modules that show things by role (settings) without knowing auth.
    {
      provide: CURRENT_USER,
      useFactory: () => {
        const auth = inject(AuthService);
        void auth.ensureLoaded();
        return auth.user;
      },
    },
    // A session that ends while the app is open sends the user back to /login.
    { provide: HTTP_INTERCEPTORS, useClass: SessionExpiredInterceptor, multi: true },
    {
      provide: AREA_ACCESS,
      multi: true,
      useValue: { area: 'admin', canActivate: areaAccess('admin') },
    },
    {
      provide: AREA_ACCESS,
      multi: true,
      useValue: { area: 'waiter', canActivate: areaAccess('waiter') },
    },
    {
      provide: AREA_ACCESS,
      multi: true,
      useValue: { area: 'display', canActivate: areaAccess('display') },
    },
  ],
};

export default auth;
