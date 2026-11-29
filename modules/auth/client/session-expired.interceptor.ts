import {
  HttpErrorResponse,
  type HttpEvent,
  type HttpHandler,
  type HttpInterceptor,
  type HttpRequest,
} from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError, type Observable } from 'rxjs';
import { AuthService } from './auth.service';

/**
 * Notices a session that ended while the app is open (it expired, the user was deactivated or logged
 * out elsewhere): when any request is answered with 401 `auth.required` while the client still thinks
 * someone is logged in, the client forgets the session and goes to /login with a note. Other errors
 * (a missing role, a wrong password, a refused action) are left to the code that made the request.
 *
 * Contributed through `HTTP_INTERCEPTORS`, so the app needs `withInterceptorsFromDi()`.
 */
@Injectable()
export class SessionExpiredInterceptor implements HttpInterceptor {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    return next.handle(request).pipe(
      catchError((error: unknown) => {
        if (
          error instanceof HttpErrorResponse &&
          error.status === 401 &&
          (error.error as { error?: { code?: unknown } } | null)?.error?.code === 'auth.required' &&
          this.auth.session() !== null
        ) {
          this.auth.sessionEnded();
          void this.router.navigateByUrl('/login');
        }
        return throwError(() => error);
      }),
    );
  }
}
