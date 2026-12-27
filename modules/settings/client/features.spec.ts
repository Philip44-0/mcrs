import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  CURRENT_USER,
  DIALOG_SERVICE,
  LiveService,
  SETTINGS_SECTIONS,
  provideClientModules,
  provideFeature,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import type { AuthUser } from '@mcrs/shared';
import { Subject } from 'rxjs';
import { FeaturesAdminSection, FeaturesDeviceSection } from './features-sections';
import settings from './index';

const demo: ClientModule = {
  id: 'demo',
  providers: [
    provideTranslations({
      'demo.group': 'Orders',
      'demo.move': 'Move',
      'demo.move.what': 'Move a bill to another table.',
      'demo.clear': 'Clear all',
    }),
    provideFeature({
      id: 'demo.move',
      titleKey: 'demo.move',
      descriptionKey: 'demo.move.what',
      groupKey: 'demo.group',
      defaultOn: true,
    }),
    provideFeature({
      id: 'demo.clear',
      titleKey: 'demo.clear',
      groupKey: 'demo.group',
      defaultOn: false,
    }),
  ],
};

const anna: AuthUser = { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] };

/** What the confirmation answers, and what it was asked. */
let confirmed = true;
const asked: unknown[] = [];

async function render(component: Type<unknown>, decided: object) {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([settings, demo]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: CURRENT_USER, useValue: signal(anna) },
      { provide: LiveService, useValue: { changes: () => new Subject<string>() } },
      {
        provide: DIALOG_SERVICE,
        useValue: {
          confirm: (options: unknown) => {
            asked.push(options);
            return Promise.resolve(confirmed);
          },
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(component);
  const http = TestBed.inject(HttpTestingController);
  const settle = async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  fixture.detectChanges();
  await settle();
  for (const request of http.match('/api/settings/_features')) request.flush({ features: decided });
  await settle();
  const element = fixture.nativeElement as HTMLElement;
  const rows = () =>
    [...element.querySelectorAll<HTMLElement>('.mcrs-features-row')].map((row) => ({
      name: row.querySelector('.mcrs-features-name')?.textContent?.trim(),
      row,
    }));
  const row = (name: string) => rows().find((r) => r.name === name)!.row;
  return { element, http, settle, rows, row, fixture };
}

describe('the features section for every waiter (#233)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('lists the features that are allowed, grouped, with what the default is', async () => {
    const { element, rows, row } = await render(FeaturesDeviceSection, {
      'demo.move': { allowed: true, defaultOn: true },
      'demo.clear': { allowed: false, defaultOn: true },
    });

    expect(rows().map((r) => r.name)).toEqual(['Move']); // what the admin switched off is not listed
    expect(element.querySelector('.mcrs-features-group')!.textContent).toContain('Orders');
    expect(row('Move').textContent).toContain('Move a bill to another table.');
    expect(row('Move').textContent).toContain('Default: on');
    expect(row('Move').querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('shows each feature with a toggle switch on the right, on when the feature is on by default', async () => {
    const { row } = await render(FeaturesDeviceSection, {});
    const move = row('Move').querySelector<HTMLButtonElement>('[role="switch"]')!;

    expect(move.querySelector('.mcrs-features-track')).not.toBeNull();
    expect(move.getAttribute('aria-checked')).toBe('true');
    expect(move.textContent!.trim()).toBe(''); // the switch says it, not a word on a button
    expect(move.getAttribute('aria-label')).toBe('Use for me: Move');
    // after the name, so it sits on the right
    const name = row('Move').querySelector('.mcrs-features-name')!;
    expect(name.compareDocumentPosition(move) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('changes the choice of this phone, and goes back to the default with Reset', async () => {
    const { row, settle } = await render(FeaturesDeviceSection, {});
    const toggle = () => row('Clear all').querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(toggle().getAttribute('aria-checked')).toBe('false'); // declared default
    expect(row('Clear all').querySelector('.mcrs-features-reset')).toBeNull();

    toggle().click();
    await settle();

    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(JSON.parse(localStorage.getItem('mcrs.settings.features')!)).toEqual({
      'demo.clear': true,
    });
    row('Clear all').querySelector<HTMLButtonElement>('.mcrs-features-reset')!.click();
    await settle();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(localStorage.getItem('mcrs.settings.features')).toBeNull();
  });

  it('says so when nothing can be switched', async () => {
    const { element } = await render(FeaturesDeviceSection, {
      'demo.move': { allowed: false, defaultOn: true },
      'demo.clear': { allowed: false, defaultOn: true },
    });

    expect(element.querySelector('.mcrs-features-row')).toBeNull();
    expect(element.textContent).toContain('Nothing to switch here.');
  });
});

describe('the Features tab while logged out', () => {
  async function available(user: AuthUser | null) {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([settings, demo]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: CURRENT_USER, useValue: signal(user) },
        { provide: LiveService, useValue: { changes: () => new Subject<string>() } },
      ],
    });
    const section = TestBed.inject(SETTINGS_SECTIONS).find((s) => s.id === 'settings.features')!;
    return TestBed.runInInjectionContext(() => section.available!());
  }

  it('is not there', async () => {
    expect(await available(null)).toBe(false);
  });

  it('is there for somebody who is logged in', async () => {
    expect(await available(anna)).toBe(true);
  });
});

describe('setting every feature back to its default', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('removes all choices with one button above the features', async () => {
    const { element, row, settle } = await render(FeaturesDeviceSection, {});
    const all = () => element.querySelector<HTMLButtonElement>('.mcrs-features-reset-all')!;
    const checked = (name: string) =>
      row(name).querySelector('[role="switch"]')!.getAttribute('aria-checked');
    expect(all().disabled).toBe(true); // nothing was chosen yet
    const first = element.querySelector('.mcrs-features-row')!;
    expect(all().compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    row('Move').querySelector<HTMLButtonElement>('[role="switch"]')!.click();
    row('Clear all').querySelector<HTMLButtonElement>('[role="switch"]')!.click();
    await settle();
    expect(all().disabled).toBe(false);
    confirmed = false;
    all().click();
    await settle();
    expect(localStorage.getItem('mcrs.settings.features')).not.toBeNull(); // answered no

    confirmed = true;
    all().click();
    await settle();
    expect(asked).toHaveLength(2);

    expect([checked('Move'), checked('Clear all')]).toEqual(['true', 'false']);
    expect(localStorage.getItem('mcrs.settings.features')).toBeNull();
    expect(all().disabled).toBe(true);
  });
});

describe('the features section for admins (#233)', () => {
  it('shows Allowed and Default of every feature, as the admin decided', async () => {
    const { row } = await render(FeaturesAdminSection, {
      'demo.move': { allowed: false, defaultOn: true },
    });

    const switches = (name: string) =>
      [...row(name).querySelectorAll<HTMLButtonElement>('[role="switch"]')].map((s) => [
        s.getAttribute('aria-label'),
        s.getAttribute('aria-checked'),
        s.disabled,
      ]);
    expect(switches('Move')).toEqual([
      ['Allowed: Move', 'false', false],
      ['Default on: Move', 'true', true], // no default while it is not allowed
    ]);
    expect(switches('Clear all')).toEqual([
      ['Allowed: Clear all', 'true', false], // nobody decided yet
      ['Default on: Clear all', 'false', false],
    ]);
  });

  const boxes = (row: HTMLElement) =>
    [...row.querySelectorAll<HTMLButtonElement>('.mcrs-features-box')].map((box) => ({
      title: box.querySelector('.mcrs-features-title')!.textContent!.trim(),
      checked: box.getAttribute('aria-checked'),
      track: box.querySelector('.mcrs-features-track') !== null,
      role: box.getAttribute('role'),
    }));

  it('has two boxes on the right of each feature, each a toggle switch with a title that says its state', async () => {
    const { row } = await render(FeaturesAdminSection, {
      'demo.move': { allowed: true, defaultOn: true },
      'demo.clear': { allowed: false, defaultOn: false },
    });

    expect(boxes(row('Move'))).toEqual([
      { title: 'Allowed', checked: 'true', track: true, role: 'switch' },
      { title: 'Default on', checked: 'true', track: true, role: 'switch' },
    ]);
    expect(boxes(row('Clear all'))).toEqual([
      { title: 'Not allowed', checked: 'false', track: true, role: 'switch' },
      { title: 'Default off', checked: 'false', track: true, role: 'switch' },
    ]);
    const name = row('Move').querySelector('.mcrs-features-name')!;
    const first = row('Move').querySelector('.mcrs-features-box')!;
    expect(name.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('changes the title with the switch', async () => {
    const { row, http, settle } = await render(FeaturesAdminSection, {});
    const answer = async () => {
      const request = http.expectOne('/api/settings/_features');
      request.flush({ features: request.request.body.features });
      await settle();
    };

    row('Move').querySelectorAll<HTMLButtonElement>('[role="switch"]')[1]!.click(); // the default
    await settle();
    await answer();
    expect(boxes(row('Move')).map((box) => box.title)).toEqual(['Allowed', 'Default off']);

    row('Move').querySelectorAll<HTMLButtonElement>('[role="switch"]')[0]!.click(); // not allowed
    await settle();
    await answer();
    expect(boxes(row('Move')).map((box) => box.title)).toEqual(['Not allowed', 'Default off']);
  });

  it('saves every change with all decisions, and keeps those of features nobody registers', async () => {
    const { row, http, settle } = await render(FeaturesAdminSection, {
      'gone.thing': { allowed: false, defaultOn: false },
    });

    row('Move').querySelectorAll<HTMLButtonElement>('[role="switch"]')[0]!.click(); // not allowed
    await settle();

    const request = http.expectOne('/api/settings/_features');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      features: {
        'gone.thing': { allowed: false, defaultOn: false },
        'demo.move': { allowed: false, defaultOn: true },
        'demo.clear': { allowed: true, defaultOn: false },
      },
    });
    request.flush({ features: request.request.body.features });
    await settle();
    expect(
      row('Move')
        .querySelectorAll<HTMLButtonElement>('[role="switch"]')[0]!
        .getAttribute('aria-checked'),
    ).toBe('false');
  });

  it('says when saving failed', async () => {
    const { element, row, http, settle } = await render(FeaturesAdminSection, {});

    row('Move').querySelectorAll<HTMLButtonElement>('[role="switch"]')[1]!.click(); // the default
    await settle();
    http
      .expectOne('/api/settings/_features')
      .flush({ error: { code: 'settings.invalid' } }, { status: 400, statusText: 'Bad Request' });
    await settle();

    expect(element.querySelector('[role="alert"]')!.textContent).toContain('could not be saved');
  });
});
