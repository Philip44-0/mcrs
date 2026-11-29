import { AREA_ACCESS, type ClientModule } from '@mcrs/core-client';
import { areaAccess, requireSession, startRedirect } from './guards';
import { UserMenu } from './user-menu';

/**
 * The client part of the auth module: the login screen at /login (with the first-run setup), the
 * password change, the user menu with logout in the top bar, and the guards of /admin and /waiter.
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
  ],
};

export default auth;
