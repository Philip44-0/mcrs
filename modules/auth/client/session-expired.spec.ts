import { HttpClient, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideClientModules } from '@mcrs/core-client';
import type { Session } from '@mcrs/shared';
import { firstValueFrom } from 'rxjs';
import { AuthService } from './auth.service';
import auth from './index';

const anna: Session = {
  user: { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  mustChangePassword: false,
};

const refused = (code: string, status: number) => ({
  body: { error: { code, message: 'refused' } },
  options: { status, statusText: 'Refused' },
});

/** The app with the auth module, logged in as anna on /admin. */
async function start() {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([auth]),
      provideHttpClient(withInterceptorsFromDi()),
      provideHttpClientTesting(),
    ],
  });
  const backend = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const navigation = harness.navigateByUrl('/admin');
  await new Promise((resolve) => setTimeout(resolve));
  backend.expectOne('/api/auth/me').flush(anna);
  await navigation;
  const router = TestBed.inject(Router);
  expect(router.url).toBe('/admin');

  /** A request of some module that the server answers with an error. */
  async function failing(code: string, status: number) {
    const request = firstValueFrom(TestBed.inject(HttpClient).get('/api/catalog/items'));
    const answer = refused(code, status);
    backend.expectOne('/api/catalog/items').flush(answer.body, answer.options);
    await request.catch(() => undefined);
    // The login page may ask whether setup is needed; answer it whenever it does.
    for (let round = 0; round < 5; round++) {
      await new Promise((resolve) => setTimeout(resolve));
      for (const open of backend.match('/api/auth/setup-status')) open.flush({ needed: false });
    }
    await harness.fixture.whenStable();
  }
  return { harness, router, failing, auth: TestBed.inject(AuthService) };
}

describe('a session that ended while the app is open', () => {
  it('sends the user to /login with a note when the server says auth.required', async () => {
    const app = await start();

    await app.failing('auth.required', 401);

    expect(app.auth.session()).toBeNull();
    expect(app.router.url).toBe('/login');
    app.harness.detectChanges();
    expect(app.harness.routeNativeElement?.textContent).toContain(
      'Your session has ended. Please log in again.',
    );
  });

  it('ignores other errors: a missing role, a refused action, a wrong password', async () => {
    const app = await start();

    await app.failing('auth.forbidden', 403);
    await app.failing('stock.soldOut', 409);
    await app.failing('auth.invalidCredentials', 401);

    expect(app.auth.session()).toEqual(anna);
    expect(app.router.url).toBe('/admin');
  });
});
