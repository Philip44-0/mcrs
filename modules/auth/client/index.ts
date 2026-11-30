import { HTTP_INTERCEPTORS } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AREA_ACCESS,
  AREA_START,
  CURRENT_USER,
  TranslatePipe,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import en from '../i18n/en.json';
import { AREAS, AuthService } from './auth.service';
import { areaAccess, requireSession, startRedirect } from './guards';
import { SessionExpiredInterceptor } from './session-expired.interceptor';
import { UserMenu } from './user-menu';

/** The users' entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-auth-users-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-auth-entry-link" routerLink="/admin/users">{{
    'auth.users.title' | t
  }}</a>`,
  styles: `
    .mcrs-auth-entry-link {
      display: flex;
      align-items: center;
      min-height: 4rem;
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font-weight: 600;
      text-decoration: none;
    }
  `,
})
export class UsersMenuEntry {}

/**
 * The client part of the auth module: the login screen at /login (with the first-run setup), the
 * password change, the user management at /admin/users, the user menu with logout in the top bar,
 * the guards of /admin and /waiter, and the return to /login when the session ends while the app is
 * open.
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
    {
      area: 'admin',
      path: 'users',
      loadComponent: () => import('./users-admin.page').then((m) => m.UsersAdminPage),
      data: { parent: '/admin' },
    },
  ],
  slots: [
    { slot: 'shell.topbar.right', component: UserMenu, order: 90 },
    { slot: 'area.menu.admin', component: UsersMenuEntry, order: 60 },
  ],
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
    // Where the "MCRS" title leads in each area: the same start pages as after login.
    {
      provide: AREA_START,
      useValue: Object.fromEntries(AREAS.map((area) => [area.role, area.home])),
    },
  ],
};

export default auth;
