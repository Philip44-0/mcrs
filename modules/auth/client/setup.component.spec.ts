import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { AuthUser } from '@mcrs/shared';
import { SetupComponent } from './setup.component';
import { SetupService } from './setup.service';
import { provideTranslations } from '@mcrs/core-client';
import en from '../i18n/en.json';

describe('first-run setup (client)', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [SetupComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslations(en)],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks the server whether setup is needed', async () => {
    const needed = TestBed.inject(SetupService).isNeeded();

    http.expectOne('/api/auth/setup-status').flush({ needed: true });

    expect(await needed).toBe(true);
  });

  /** Fills the form of a rendered setup screen. */
  async function fill(values: Record<string, string>) {
    const fixture = TestBed.createComponent(SetupComponent);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    for (const [name, value] of Object.entries(values)) {
      const input = element.querySelector<HTMLInputElement>(`input[formcontrolname="${name}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    const created: AuthUser[] = [];
    fixture.componentInstance.done.subscribe((user) => created.push(user));
    const submit = async () => {
      element.querySelector('form')!.dispatchEvent(new Event('submit'));
      await Promise.resolve();
    };
    const alert = async () => {
      await fixture.whenStable();
      return element.querySelector('[role="alert"]')?.textContent?.trim() ?? null;
    };
    return { fixture, created, submit, alert };
  }

  const complete = {
    username: 'anna',
    displayName: 'Anna Huber',
    password: 'correct horse',
    repeat: 'correct horse',
  };

  it('creates the first admin and reports it', async () => {
    const { created, submit, fixture } = await fill(complete);

    await submit();
    const request = http.expectOne('/api/auth/setup');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      username: 'anna',
      displayName: 'Anna Huber',
      password: 'correct horse',
    });
    const user = { id: '1', username: 'anna', displayName: 'Anna Huber', roles: ['admin'] };
    request.flush({ user }, { status: 201, statusText: 'Created' });
    await fixture.whenStable();

    expect(created).toEqual([user]);
  });

  it('does not send two different passwords', async () => {
    const { submit, alert } = await fill({ ...complete, repeat: 'other horse' });

    await submit();

    http.expectNone('/api/auth/setup');
    expect(await alert()).toBe('The two passwords are not the same.');
  });

  it('shows the message of a refusal, for example when the setup is done', async () => {
    const { submit, alert, created } = await fill(complete);

    await submit();
    http
      .expectOne('/api/auth/setup')
      .flush(
        { error: { code: 'auth.setupDone', message: 'The setup is done: a user exists already.' } },
        { status: 409, statusText: 'Conflict' },
      );

    expect(await alert()).toBe('The setup is done: a user exists already.');
    expect(created).toEqual([]);
  });
});
