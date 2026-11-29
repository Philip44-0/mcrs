import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import type { GuardedArea } from '@mcrs/core-client';
import { AuthService, homeOf } from './auth.service';

/**
 * Who may enter /admin or /waiter in the client: a logged-in user with the role of the area (admin or
 * waiter) who does not have to change the password first. The server checks every request anyway;
 * these guards only keep people away from screens they cannot use.
 */
export function areaAccess(area: GuardedArea): CanActivateFn {
  return async () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    await auth.ensureLoaded();
    const session = auth.session();
    if (session === null) return router.parseUrl('/login');
    if (session.mustChangePassword) return router.parseUrl('/change-password');
    if (session.user.roles.includes(area)) return true;
    return router.parseUrl(homeOf(session.user) ?? '/login');
  };
}

/** `/` sends logged-in users to their area (or to the choice on /login) and everybody else to /login. */
export const startRedirect: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ensureLoaded();
  const session = auth.session();
  if (session === null || session.mustChangePassword)
    return router.parseUrl(session === null ? '/login' : '/change-password');
  return router.parseUrl(homeOf(session.user) ?? '/login');
};

/** Pages for logged-in users only, outside the areas (changing the password). */
export const requireSession: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router); // before the await: inject() only works synchronously in a guard
  await auth.ensureLoaded();
  return auth.session() !== null || router.parseUrl('/login');
};
