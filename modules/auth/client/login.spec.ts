import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ShellComponent, provideClientModules } from '@mcrs/core-client';
import type { Session } from '@mcrs/shared';
import auth from './index';

@Component({ template: '<p>admin catalog</p>' })
class AdminPage {}

@Component({ template: '<p>waiter tables</p>' })
class TablesPage {}

@Component({ template: '<p>kitchen board</p>' })
class BoardPage {}

const user = (roles: string[], mustChangePassword = false): Session => ({
  user: { id: '1', username: 'anna', displayName: 'Anna', roles },
  mustChangePassword,
});

/** The app with the auth module and stand-ins for an admin page and the waiter's tables. */
async function start() {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([
        auth,
        {
          id: 'pages',
          routes: [
            { area: 'admin', path: 'catalog', loadComponent: () => Promise.resolve(AdminPage) },
            { area: 'waiter', path: 'tables', loadComponent: () => Promise.resolve(TablesPage) },
            { area: 'display', path: '', loadComponent: () => Promise.resolve(BoardPage) },
          ],
        },
      ]),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const router = TestBed.inject(Router);

  /** Navigates and answers the requests the app makes on the way. */
  async function open(url: string, answers: Record<string, unknown> = {}) {
    const navigation = harness.navigateByUrl(url);
    await settle(answers);
    await navigation;
    await settle(answers);
    harness.detectChanges();
    return harness.routeNativeElement as HTMLElement;
  }

  /** Answers every open request whose URL is in `answers` (a 401 for "me": null). */
  async function settle(answers: Record<string, unknown>) {
    for (let round = 0; round < 10; round++) {
      await new Promise((resolve) => setTimeout(resolve));
      const open = http.match(() => true);
      if (open.length === 0) return;
      for (const request of open) {
        const answer = answers[request.request.url];
        if (answer === null)
          request.flush({ error: { code: 'auth.required' } }, { status: 401, statusText: 'No' });
        else if (answer instanceof Error)
          request.flush(
            { error: { code: 'auth.invalidCredentials', message: answer.message } },
            { status: 401, statusText: 'No' },
          );
        else request.flush(answer ?? {});
      }
    }
  }

  function type(element: HTMLElement, name: string, value: string) {
    const input = element.querySelector<HTMLInputElement>(`input[formcontrolname="${name}"]`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  return { http, harness, router, open, settle, type, url: () => router.url };
}

describe('the login (auth client)', () => {
  it('sends visitors from / and from the areas to /login', async () => {
    const app = await start();

    await app.open('/', { '/api/auth/me': null, '/api/auth/setup-status': { needed: false } });
    expect(app.url()).toBe('/login');
    await app.open('/admin/catalog', {});
    expect(app.url()).toBe('/login');
  });

  it('shows the first-run setup on /login while no user exists', async () => {
    const app = await start();

    const page = await app.open('/login', {
      '/api/auth/me': null,
      '/api/auth/setup-status': { needed: true },
    });

    expect(page.querySelector('mcrs-auth-setup')).not.toBeNull();
  });

  it('sends an admin to /admin after login', async () => {
    const app = await start();
    const page = await app.open('/login', {
      '/api/auth/me': null,
      '/api/auth/setup-status': { needed: false },
    });

    app.type(page, 'username', 'anna');
    app.type(page, 'password', 'correct horse');
    page.querySelector('form')!.dispatchEvent(new Event('submit'));
    await app.settle({ '/api/auth/login': user(['admin']) });
    app.harness.detectChanges();

    expect(app.url()).toBe('/admin');
    expect(app.harness.routeNativeElement?.textContent).toContain('Admin');
  });

  it('sends a waiter to /waiter/tables after login', async () => {
    const app = await start();
    const page = await app.open('/login', {
      '/api/auth/me': null,
      '/api/auth/setup-status': { needed: false },
    });

    app.type(page, 'username', 'bert');
    app.type(page, 'password', 'battery staple');
    page.querySelector('form')!.dispatchEvent(new Event('submit'));
    await app.settle({ '/api/auth/login': user(['waiter']) });

    expect(app.url()).toBe('/waiter/tables');
    expect(app.harness.routeNativeElement?.textContent).toContain('waiter tables');
  });

  it('lets a user with both roles choose', async () => {
    const app = await start();
    const page = await app.open('/login', {
      '/api/auth/me': null,
      '/api/auth/setup-status': { needed: false },
    });

    app.type(page, 'username', 'anna');
    app.type(page, 'password', 'correct horse');
    page.querySelector('form')!.dispatchEvent(new Event('submit'));
    await app.settle({ '/api/auth/login': user(['admin', 'waiter']) });
    app.harness.detectChanges();

    expect(app.url()).toBe('/login');
    const buttons = [...page.querySelectorAll<HTMLButtonElement>('.mcrs-auth-choose button')];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Waiter', 'Admin']);
    buttons[1]!.click();
    await app.settle({});
    expect(app.url()).toBe('/admin');
  });

  it('sends a display screen to /display, and lets an admin who is also one choose', async () => {
    const screen = await start();
    const page = await screen.open('/login', {
      '/api/auth/me': null,
      '/api/auth/setup-status': { needed: false },
    });
    screen.type(page, 'username', 'kitchen');
    screen.type(page, 'password', 'correct horse');
    page.querySelector('form')!.dispatchEvent(new Event('submit'));
    await screen.settle({ '/api/auth/login': user(['display']) });
    expect(screen.url()).toBe('/display');
    expect(screen.harness.routeNativeElement?.textContent).toContain('kitchen board');
    TestBed.resetTestingModule();

    const both = await start();
    const choose = await both.open('/login', { '/api/auth/me': user(['admin', 'display']) });
    const buttons = [...choose.querySelectorAll<HTMLButtonElement>('.mcrs-auth-choose button')];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Admin', 'Display']);
  });

  it('keeps everybody without the role out of /display', async () => {
    const waiter = await start();
    await waiter.open('/display', { '/api/auth/me': user(['waiter']) });
    expect(waiter.url()).toBe('/waiter/tables');
  });

  it('shows the message of a refused login', async () => {
    const app = await start();
    const page = await app.open('/login', {
      '/api/auth/me': null,
      '/api/auth/setup-status': { needed: false },
    });

    app.type(page, 'username', 'anna');
    app.type(page, 'password', 'wrong');
    page.querySelector('form')!.dispatchEvent(new Event('submit'));
    await app.settle({ '/api/auth/login': new Error('The username or the password is wrong.') });
    app.harness.detectChanges();

    expect(app.url()).toBe('/login');
    expect(page.querySelector('[role="alert"]')?.textContent).toContain(
      'The username or the password is wrong.',
    );
  });

  it('keeps a waiter out of /admin, and an admin out of /waiter', async () => {
    const waiter = await start();
    await waiter.open('/admin/catalog', { '/api/auth/me': user(['waiter']) });
    expect(waiter.url()).toBe('/waiter/tables');
    TestBed.resetTestingModule();

    const admin = await start();
    await admin.open('/waiter/tables', { '/api/auth/me': user(['admin']) });
    expect(admin.url()).toBe('/admin');
  });

  it('sends a user who has to change the password to /change-password first', async () => {
    const app = await start();

    await app.open('/waiter/tables', { '/api/auth/me': user(['waiter'], true) });

    expect(app.url()).toBe('/change-password');
    expect(app.harness.routeNativeElement?.textContent).toContain('Choose a new password');
  });

  it('changes the password and then goes to work', async () => {
    const app = await start();
    const page = await app.open('/change-password', { '/api/auth/me': user(['waiter'], true) });

    app.type(page, 'current', 'temporary pass');
    app.type(page, 'next', 'my own password');
    app.type(page, 'repeat', 'my own password');
    page.querySelector('form')!.dispatchEvent(new Event('submit'));
    const request = app.http.expectOne('/api/auth/change-password');
    expect(request.request.body).toEqual({
      currentPassword: 'temporary pass',
      newPassword: 'my own password',
    });
    request.flush(user(['waiter']));
    await app.settle({});

    expect(app.url()).toBe('/waiter/tables');
  });
});

describe('logout (auth client)', () => {
  it('is in the top bar, ends the session and returns to /login', async () => {
    const app = await start();
    await app.open('/admin/catalog', { '/api/auth/me': user(['admin']) });
    const shell = TestBed.createComponent(ShellComponent);
    shell.detectChanges();
    const bar = shell.nativeElement.querySelector(
      'mcrs-slot[name="shell.topbar.right"]',
    ) as HTMLElement;
    expect(bar.textContent).toContain('Anna');

    bar.querySelector<HTMLButtonElement>('button')!.click();
    const request = app.http.expectOne('/api/auth/logout');
    expect(request.request.method).toBe('POST');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await app.settle({ '/api/auth/setup-status': { needed: false } });
    shell.detectChanges();

    expect(app.url()).toBe('/login');
    expect(bar.textContent).not.toContain('Anna');
    await app.open('/admin/catalog', {});
    expect(app.url()).toBe('/login'); // the client forgot the session too
  });
});
