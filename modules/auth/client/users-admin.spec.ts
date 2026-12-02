import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { DIALOG_DATA, DIALOG_REF, DIALOG_SERVICE, provideClientModules } from '@mcrs/core-client';
import type { DialogOptions, DialogService, Session, UserSummary } from '@mcrs/shared';
import auth from './index';
import { PasswordDialog, type PasswordDialogData, type PasswordForm } from './password-dialog';
import { UserDialog, type UserDialogData, type UserForm } from './user-dialog';

const summary = (id: string, displayName: string, roles: string[], more = {}): UserSummary => ({
  id,
  username: displayName.toLowerCase(),
  displayName,
  roles,
  active: true,
  mustChangePassword: false,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  ...more,
});

const anna = summary('u1', 'Anna', ['admin']);
const ben = summary('u2', 'Ben', ['waiter']);
const kitchen = summary('u3', 'Kitchen', ['display'], { active: false });

const session: Session = {
  user: { id: 'u1', username: 'anna', displayName: 'Anna', roles: ['admin'] },
  mustChangePassword: false,
};

/** Stands in for the dialogs module: `answer` plays the user in the dialog. */
class FakeDialogs implements DialogService {
  opened: Array<{ component: unknown; options?: DialogOptions }> = [];
  /** What the "user" does in the next dialog; its result is the dialog's `save` answer. */
  answer: ((data: never) => Promise<string | null>) | null = null;
  /** The message `save` answered last (null: it worked). */
  saved: Promise<string | null> | null = null;
  open<R>(component: unknown, options?: DialogOptions) {
    this.opened.push({ component, options });
    const answer = this.answer;
    this.saved = answer === null ? null : answer(options?.data as never);
    return { closed: Promise.resolve(undefined as R | undefined), close() {} };
  }
  confirm() {
    return Promise.resolve(true);
  }
  close() {}
}

async function start(list: UserSummary[]) {
  const dialogs = new FakeDialogs();
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([auth]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: DIALOG_SERVICE, useValue: dialogs },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const navigation = harness.navigateByUrl('/admin/users');
  await tick();
  http.expectOne('/api/auth/me').flush(session);
  await navigation;
  await tick();
  http.expectOne('/api/auth/users').flush({ users: list });
  await harness.fixture.whenStable();
  harness.detectChanges();
  const page = harness.routeNativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 3; i++) await tick();
    await harness.fixture.whenStable();
    harness.detectChanges();
  };
  const names = () =>
    [...page.querySelectorAll('.mcrs-users-name')].map((name) =>
      name.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const button = (index: number, selector: string) =>
    page
      .querySelectorAll<HTMLButtonElement>('.mcrs-users-entry')
      [index]!.querySelector<HTMLButtonElement>(selector)!;
  return { http, page, dialogs, settle, names, button };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

function fail(code: string, status = 409, details = {}) {
  return [
    { error: { code, message: 'English text', details } },
    { status, statusText: 'No' },
  ] as const;
}

describe('user management (auth client)', () => {
  it('has an entry on the admin home page', async () => {
    TestBed.configureTestingModule({
      providers: [provideClientModules([auth]), provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl('/admin');
    await tick();
    http.expectOne('/api/auth/me').flush(session);
    await navigation;
    harness.detectChanges();

    const entry = harness.routeNativeElement?.querySelector<HTMLAnchorElement>(
      'mcrs-slot[name="area.menu.admin"] a',
    );
    expect(entry?.textContent).toContain('Users');
    expect(entry?.getAttribute('href')).toBe('/admin/users');
  });

  it('lists the users with their roles and state', async () => {
    const { page, names } = await start([anna, ben, kitchen]);

    expect(page.querySelector('h1')?.textContent).toContain('Users');
    expect(names()).toEqual(['Anna (you)', 'Ben', 'Kitchen']);
    const entries = page.querySelectorAll('.mcrs-users-entry');
    expect(entries[1]!.querySelector('.mcrs-users-roles')?.textContent).toContain('Waiter');
    expect(entries[2]!.classList).toContain('mcrs-users-off');
    expect(entries[2]!.textContent).toContain('Kitchen display');
    expect(entries[2]!.textContent).toContain('Deactivated');
    expect(entries[2]!.querySelector('.mcrs-users-active')?.textContent).toContain('Activate');
    expect(entries[0]!.querySelector('.mcrs-users-active')?.textContent).toContain('Deactivate');
  });

  it('creates a user with a temporary password', async () => {
    const { page, dialogs, http, settle, names } = await start([anna]);
    const form: UserForm = {
      username: 'kitchen',
      displayName: 'Kitchen',
      password: 'temporary1',
      roles: ['display'],
    };
    dialogs.answer = (data: UserDialogData) => data.save(form);

    page.querySelector<HTMLButtonElement>('.mcrs-users-add')!.click();
    await tick();
    const request = http.expectOne('/api/auth/users');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(form);
    request.flush({ user: summary('u3', 'Kitchen', ['display'], { mustChangePassword: true }) });
    expect(await dialogs.saved).toBeNull();
    await settle();

    expect(dialogs.opened[0]).toMatchObject({
      component: UserDialog,
      options: { title: 'New user' },
    });
    expect(names()).toEqual(['Anna (you)', 'Kitchen']);
    expect(page.textContent).toContain('Has to choose a new password');
  });

  it('answers a taken username with a message for the dialog', async () => {
    const { page, dialogs, http, names } = await start([anna]);
    dialogs.answer = (data: UserDialogData) =>
      data.save({
        username: 'anna',
        displayName: 'Anna 2',
        password: 'temporary1',
        roles: ['waiter'],
      });

    page.querySelector<HTMLButtonElement>('.mcrs-users-add')!.click();
    await tick();
    http.expectOne('/api/auth/users').flush(...fail('auth.usernameTaken'));

    expect(await dialogs.saved).toBe('This username is taken.');
    expect(names()).toEqual(['Anna (you)']);
  });

  it('edits the display name and the roles', async () => {
    const { dialogs, http, settle, names, button } = await start([anna, ben]);
    dialogs.answer = (data: UserDialogData) =>
      data.save({
        username: '',
        displayName: 'Benjamin',
        password: '',
        roles: ['waiter', 'display'],
      });

    button(1, '.mcrs-users-edit').click();
    await tick();
    const request = http.expectOne('/api/auth/users/u2');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ displayName: 'Benjamin', roles: ['waiter', 'display'] });
    request.flush({ user: { ...ben, displayName: 'Benjamin', roles: ['waiter', 'display'] } });
    expect(await dialogs.saved).toBeNull();
    await settle();

    expect(dialogs.opened[0]?.options).toMatchObject({ title: 'Edit Ben', data: { user: ben } });
    expect(names()).toEqual(['Anna (you)', 'Benjamin']);
  });

  it('says so when the last admin would lose the role', async () => {
    const { dialogs, http, button } = await start([anna]);
    dialogs.answer = (data: UserDialogData) =>
      data.save({ username: '', displayName: 'Anna', password: '', roles: ['waiter'] });

    button(0, '.mcrs-users-edit').click();
    await tick();
    http.expectOne('/api/auth/users/u1').flush(...fail('auth.lastAdmin'));

    expect(await dialogs.saved).toBe(
      'This is the last active admin. Make another user an admin first.',
    );
  });

  it('says so when too many wrong passwords were entered', async () => {
    const { dialogs, http, button } = await start([anna, ben]);
    dialogs.answer = (data: PasswordDialogData) => data.save({ adminPassword: 'wrong' });

    button(1, '.mcrs-users-active').click();
    await tick();
    http.expectOne('/api/auth/users/u2').flush(...fail('auth.tooManyAttempts', 429));

    expect(await dialogs.saved).toBe(
      'Too many wrong passwords. Please wait a few minutes and try again.',
    );
  });

  it('deactivates after the admin password, and activates without it', async () => {
    const { page, dialogs, http, settle, button } = await start([anna, ben]);
    let attempt: PasswordForm = { adminPassword: 'wrong' };
    dialogs.answer = (data: PasswordDialogData) => data.save(attempt);

    button(1, '.mcrs-users-active').click();
    await tick();
    const wrong = http.expectOne('/api/auth/users/u2');
    expect(wrong.request.body).toEqual({ active: false, adminPassword: 'wrong' });
    wrong.flush(...fail('auth.passwordRequired', 403));
    expect(await dialogs.saved).toBe('Your password is not correct.');
    expect(dialogs.opened[0]).toMatchObject({
      component: PasswordDialog,
      options: { title: 'Deactivate user', data: { danger: true, confirmLabel: 'Deactivate' } },
    });

    attempt = { adminPassword: 'secret-anna' };
    button(1, '.mcrs-users-active').click();
    await tick();
    http.expectOne('/api/auth/users/u2').flush({ user: { ...ben, active: false } });
    expect(await dialogs.saved).toBeNull();
    await settle();
    expect(page.querySelectorAll('.mcrs-users-entry')[1]!.classList).toContain('mcrs-users-off');

    dialogs.answer = null;
    button(1, '.mcrs-users-active').click();
    const activate = http.expectOne('/api/auth/users/u2');
    expect(activate.request.body).toEqual({ active: true });
    activate.flush({ user: ben });
    await settle();
    expect(dialogs.opened).toHaveLength(2);
    expect(page.querySelectorAll('.mcrs-users-entry')[1]!.classList).not.toContain(
      'mcrs-users-off',
    );
  });

  it('shows the last-admin message when deactivating the last admin', async () => {
    const { dialogs, http, button } = await start([anna]);
    dialogs.answer = (data: PasswordDialogData) => data.save({ adminPassword: 'secret-anna' });

    button(0, '.mcrs-users-active').click();
    await tick();
    http.expectOne('/api/auth/users/u1').flush(...fail('auth.lastAdmin'));

    expect(await dialogs.saved).toBe(
      'This is the last active admin. Make another user an admin first.',
    );
  });

  it('resets a password with a new temporary one', async () => {
    const { page, dialogs, http, settle, button } = await start([anna, ben]);
    dialogs.answer = (data: PasswordDialogData) =>
      data.save({ adminPassword: 'secret-anna', password: 'temporary2' });

    button(1, '.mcrs-users-reset').click();
    await tick();
    const request = http.expectOne('/api/auth/users/u2/reset-password');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ password: 'temporary2', adminPassword: 'secret-anna' });
    request.flush({ user: { ...ben, mustChangePassword: true } });
    expect(await dialogs.saved).toBeNull();
    await settle();

    expect(dialogs.opened[0]?.options).toMatchObject({
      title: 'Reset password',
      data: { newPassword: true },
    });
    expect(page.querySelectorAll('.mcrs-users-entry')[1]!.textContent).toContain(
      'Has to choose a new password',
    );
  });

  it('deletes a user after the admin password', async () => {
    const { dialogs, http, settle, names, button } = await start([anna, ben]);
    dialogs.answer = (data: PasswordDialogData) => data.save({ adminPassword: 'secret-anna' });

    button(1, '.mcrs-users-delete').click();
    await tick();
    const request = http.expectOne('/api/auth/users/u2');
    expect(request.request.method).toBe('DELETE');
    expect(request.request.body).toEqual({ adminPassword: 'secret-anna' });
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(await dialogs.saved).toBeNull();
    await settle();

    expect(dialogs.opened[0]?.options).toMatchObject({
      title: 'Delete user',
      data: { danger: true, message: expect.stringContaining('Ben') },
    });
    expect(names()).toEqual(['Anna (you)']);
  });
});

describe('the user dialogs (auth client)', () => {
  function open<T>(component: new () => T, data: unknown) {
    const ref = { closed: Promise.resolve(undefined), close: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([auth]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: DIALOG_REF, useValue: ref },
        { provide: DIALOG_DATA, useValue: data },
      ],
    });
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const type = (name: string, value: string) => {
      const input = element.querySelector<HTMLInputElement>(`input[formcontrolname="${name}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    const submit = async () => {
      element.querySelector('form')!.dispatchEvent(new Event('submit'));
      for (let i = 0; i < 3; i++) await tick();
      fixture.detectChanges();
    };
    return { ref, element, type, submit };
  }

  it('creates a user with checkboxes for waiter, admin and display', async () => {
    const save = vi.fn<UserDialogData['save']>().mockResolvedValueOnce('This username is taken.');
    const { ref, element, type, submit } = open(UserDialog, { save });

    const labels = [...element.querySelectorAll('.mcrs-auth-check')].map((l) =>
      l.textContent?.trim(),
    );
    expect(labels).toEqual(['Waiter', 'Admin', 'Kitchen display']);
    type('username', ' kitchen ');
    type('displayName', 'Kitchen');
    type('password', 'temporary1');
    element.querySelector<HTMLInputElement>('[data-role="waiter"]')!.click();
    element.querySelector<HTMLInputElement>('[data-role="display"]')!.click();
    await submit();

    expect(save).toHaveBeenCalledWith({
      username: 'kitchen',
      displayName: 'Kitchen',
      password: 'temporary1',
      roles: ['display'],
    });
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'This username is taken.',
    );
    expect(ref.close).not.toHaveBeenCalled();

    save.mockResolvedValueOnce(null);
    await submit();
    expect(ref.close).toHaveBeenCalledWith(true);
  });

  it('asks for a role and every field before saving', async () => {
    const save = vi.fn<UserDialogData['save']>();
    const { element, type, submit } = open(UserDialog, { save });

    await submit();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Please fill in every field.',
    );
    type('username', 'kitchen');
    type('displayName', 'Kitchen');
    type('password', 'temporary1');
    element.querySelector<HTMLInputElement>('[data-role="waiter"]')!.click();
    await submit();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Please choose at least one role.',
    );
    expect(save).not.toHaveBeenCalled();
  });

  it('edits a user without changing the username, keeping other roles', async () => {
    const save = vi.fn<UserDialogData['save']>().mockResolvedValue(null);
    const user = summary('u4', 'Cleo', ['waiter', 'cashier']);
    const { element, type, submit } = open(UserDialog, { user, save });

    expect(element.querySelector('input[formcontrolname="username"]')).toBeNull();
    expect(element.querySelector('input[formcontrolname="password"]')).toBeNull();
    expect(element.textContent).toContain('cleo');
    type('displayName', 'Cleo B.');
    element.querySelector<HTMLInputElement>('[data-role="admin"]')!.click();
    await submit();

    expect(save).toHaveBeenCalledWith({
      username: '',
      displayName: 'Cleo B.',
      password: '',
      roles: ['waiter', 'admin', 'cashier'],
    });
  });

  it('asks for the admin password, and clears it when it was wrong', async () => {
    const save = vi
      .fn<PasswordDialogData['save']>()
      .mockResolvedValueOnce('Your password is not correct.')
      .mockResolvedValueOnce(null);
    const { ref, element, type, submit } = open(PasswordDialog, {
      message: 'Ben gets a new temporary password.',
      confirmLabel: 'Reset password',
      newPassword: true,
      save,
    });

    expect(element.textContent).toContain('Ben gets a new temporary password.');
    const password = element.querySelector<HTMLInputElement>(
      'input[formcontrolname="adminPassword"]',
    )!;
    expect(password.type).toBe('password');
    type('password', 'temporary2');
    type('adminPassword', 'wrong');
    await submit();
    expect(save).toHaveBeenCalledWith({ adminPassword: 'wrong', password: 'temporary2' });
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Your password is not correct.',
    );
    expect(password.value).toBe('');
    expect(ref.close).not.toHaveBeenCalled();

    type('adminPassword', 'secret-anna');
    await submit();
    expect(ref.close).toHaveBeenCalledWith(true);
  });
});
