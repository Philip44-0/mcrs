import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  CURRENT_USER,
  DIALOG_SERVICE,
  LIST_ROW,
  ShellComponent,
  provideClientModules,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import type { AuthUser, ConfirmOptions } from '@mcrs/shared';
import settings from './index';

@Component({ selector: 'test-theme', template: '<p>theme choice</p>' })
class ThemeSection {}

@Component({ selector: 'test-printer', template: '<p>printer setup</p>' })
class PrinterSection {}

@Component({ selector: 'test-tables', template: '<p>table layout</p>' })
class WaiterSection {}

let rendered = 0;
@Component({ selector: 'test-counted', template: '<p>counted</p>' })
class CountedSection {
  constructor() {
    rendered++;
  }
}

/** Other modules contribute sections, as they would in their own providers. */
const contributors: ClientModule = {
  id: 'contributors',
  providers: [
    provideTranslations({
      'output.printer': 'Printer',
      'theme.mode': 'Theme',
      'tables.layout': 'Table layout',
      'demo.counted': 'Counted',
    }),
    provideSettingsSection({
      id: 'output.printer',
      titleKey: 'output.printer',
      scope: 'global',
      roles: [],
      component: PrinterSection,
      order: 20,
    }),
    provideSettingsSection({
      id: 'theme.mode',
      titleKey: 'theme.mode',
      scope: 'device',
      roles: [],
      component: ThemeSection,
      order: 10,
    }),
    provideSettingsSection({
      id: 'tables.layout',
      titleKey: 'tables.layout',
      scope: 'device',
      roles: ['waiter'],
      component: WaiterSection,
    }),
    provideSettingsSection({
      id: 'demo.counted',
      titleKey: 'demo.counted',
      scope: 'device',
      roles: [],
      component: CountedSection,
    }),
  ],
};

const user = (roles: string[]): AuthUser => ({ id: '1', username: 'u', displayName: 'U', roles });

async function open(current: AuthUser | null, modules: ClientModule[] = [settings, contributors]) {
  const who = signal(current);
  TestBed.configureTestingModule({
    providers: [provideClientModules(modules), { provide: CURRENT_USER, useValue: who }],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/settings');
  const page = harness.routeNativeElement as HTMLElement;
  const titles = () =>
    [...page.querySelectorAll('details.mcrs-settings-section > summary')].map((s) =>
      s.textContent?.trim(),
    );
  return { harness, page, titles, who };
}

@Component({ template: '<p>a page</p>' })
class Page {}

describe('the settings cog', () => {
  it('sits in the top bar and leads to /settings', async () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([settings])] });
    const harness = await RouterTestingHarness.create();
    const shell = TestBed.createComponent(ShellComponent);
    shell.detectChanges();

    const cog = shell.nativeElement.querySelector(
      'mcrs-slot[name="shell.topbar.right"] a.mcrs-settings-cog',
    ) as HTMLAnchorElement;
    expect(cog).not.toBeNull();
    expect(cog.getAttribute('aria-label')).toBe('Settings');
    expect(cog.querySelector('svg')).not.toBeNull();

    cog.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/settings');
  });

  it('leads back to where it was opened from on a second press', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([
          settings,
          {
            id: 'pages',
            routes: [
              { area: 'admin', path: 'catalog', loadComponent: () => Promise.resolve(Page) },
            ],
          },
        ]),
      ],
    });
    const harness = await RouterTestingHarness.create();
    const shell = TestBed.createComponent(ShellComponent);
    const router = TestBed.inject(Router);
    const cog = () => shell.nativeElement.querySelector('a.mcrs-settings-cog') as HTMLAnchorElement;
    const press = async () => {
      cog().click();
      await harness.fixture.whenStable();
      shell.detectChanges();
    };
    await harness.navigateByUrl('/admin/catalog?view=all');
    shell.detectChanges();

    await press();
    expect(router.url).toBe('/settings');
    expect(cog().getAttribute('aria-label')).toBe('Close the settings');
    expect(cog().getAttribute('aria-pressed')).toBe('true');

    await press();
    expect(router.url).toBe('/admin/catalog?view=all');
    expect(cog().getAttribute('aria-label')).toBe('Settings');
  });

  it('leads to the start when the settings page was opened directly', async () => {
    TestBed.configureTestingModule({ providers: [provideClientModules([settings])] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/settings');
    const shell = TestBed.createComponent(ShellComponent);
    shell.detectChanges();
    expect(
      (shell.nativeElement.querySelector('a.mcrs-settings-cog') as HTMLAnchorElement).getAttribute(
        'href',
      ),
    ).toBe('/');
  });
});

describe('the settings page', () => {
  it('shows the sections in their order, as collapsed accordions', async () => {
    const { titles, page } = await open(user(['admin']));

    expect(titles()).toEqual(['Theme', 'Printer', 'Counted', 'Modules']);
    expect(page.querySelector('h1')?.textContent).toContain('Settings');
    for (const details of page.querySelectorAll('details')) expect(details.open).toBe(false);
  });

  it('shows only what the user may see', async () => {
    expect((await open(null)).titles()).toEqual(['Theme', 'Counted']);
    TestBed.resetTestingModule();
    expect((await open(user(['waiter']))).titles()).toEqual(['Theme', 'Table layout', 'Counted']);
  });

  it('follows the user when they log in or out', async () => {
    const { titles, who, harness } = await open(null);
    expect(titles()).not.toContain('Printer');

    who.set(user(['admin']));
    harness.detectChanges();

    expect(titles()).toContain('Printer');
  });

  it('creates a section only when it is opened, and opens several at once', async () => {
    rendered = 0;
    const { page, harness } = await open(user(['admin']));
    expect(rendered).toBe(0);
    expect(page.textContent).not.toContain('theme choice');

    const sections = [
      ...page.querySelectorAll<HTMLDetailsElement>('details.mcrs-settings-section'),
    ];
    for (const index of [0, 2]) {
      sections[index]!.open = true;
      sections[index]!.dispatchEvent(new Event('toggle'));
    }
    harness.detectChanges();

    expect(page.textContent).toContain('theme choice');
    expect(rendered).toBe(1);
    expect(sections[1]!.textContent).not.toContain('printer setup');
  });

  it('says so when there is nothing to set', async () => {
    const { page, titles } = await open(null, [settings]);

    expect(titles()).toEqual([]);
    expect(page.textContent).toContain('There is nothing to set here.');
  });
});

/** Stands in for the reorder module: one button that moves the row down. */
@Component({
  selector: 'test-down',
  template: `<button type="button" class="down" (click)="row.move(row.index + 1)">down</button>`,
})
class MoveDown {
  protected readonly row = inject(LIST_ROW);
}
const reorder: ClientModule = {
  id: 'reorder',
  slots: [{ slot: 'list.row.controls', component: MoveDown }],
};

describe('the order of the sections', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('can be changed with what is in list.row.controls, and is kept on this phone', async () => {
    const { page, titles, harness } = await open(user(['admin']), [
      settings,
      contributors,
      reorder,
    ]);
    expect(titles()).toEqual(['Theme', 'Printer', 'Counted', 'Modules']);

    page.querySelector<HTMLButtonElement>('.down')!.click();
    harness.detectChanges();
    expect(titles()).toEqual(['Printer', 'Theme', 'Counted', 'Modules']);

    TestBed.resetTestingModule();
    const again = await open(user(['admin']), [settings, contributors, reorder]);
    expect(again.titles()).toEqual(['Printer', 'Theme', 'Counted', 'Modules']);
  });

  it('has the arrow of the accordion after the controls, each row for itself', async () => {
    const { page } = await open(user(['admin']), [settings, contributors, reorder]);
    const rows = [...page.querySelectorAll('.mcrs-settings-row')];

    expect(rows).toHaveLength(4);
    for (const row of rows) {
      expect(row.querySelector(':scope > mcrs-slot')).not.toBeNull();
      expect(row.querySelector('summary .mcrs-settings-chevron')).not.toBeNull();
    }
  });
});

describe('setting a section back to its default', () => {
  let resets = 0;
  const resettable: ClientModule = {
    id: 'resettable',
    providers: [
      provideTranslations({ 'demo.kitchen': 'Kitchen' }),
      provideSettingsSection({
        id: 'demo.kitchen',
        titleKey: 'demo.kitchen',
        scope: 'global',
        roles: [],
        component: CountedSection,
        order: 1,
        reset: () => {
          resets++;
        },
      }),
    ],
  };

  async function opened(answer: boolean) {
    const asked: ConfirmOptions[] = [];
    const dialogs = {
      confirm: (options: ConfirmOptions) => {
        asked.push(options);
        return Promise.resolve(answer);
      },
    };
    resets = 0;
    rendered = 0;
    const who = signal(user(['admin']));
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([settings, resettable, contributors]),
        { provide: CURRENT_USER, useValue: who },
        { provide: DIALOG_SERVICE, useValue: dialogs },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/settings');
    const page = harness.routeNativeElement as HTMLElement;
    const section = page.querySelector<HTMLDetailsElement>('details[data-section="demo.kitchen"]')!;
    section.open = true;
    section.dispatchEvent(new Event('toggle'));
    harness.detectChanges();
    const press = async () => {
      section.querySelector<HTMLButtonElement>('.mcrs-settings-reset')!.click();
      for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
    };
    return { page, section, asked, press };
  }

  it('asks first, then resets and shows the section anew', async () => {
    const { asked, press } = await opened(true);

    await press();

    expect(asked[0]!.title).toContain('Kitchen');
    expect(asked[0]!.danger).toBe(true);
    expect(resets).toBe(1);
    expect(rendered).toBe(2);
  });

  it('does nothing when the answer is no', async () => {
    const { press } = await opened(false);

    await press();

    expect(resets).toBe(0);
    expect(rendered).toBe(1);
  });

  it('has no button on a section that cannot be reset', async () => {
    const { page } = await opened(true);
    const theme = page.querySelector<HTMLDetailsElement>('details[data-section="theme.mode"]')!;
    theme.open = true;
    theme.dispatchEvent(new Event('toggle'));
    await new Promise((resolve) => setTimeout(resolve));

    expect(theme.querySelector('.mcrs-settings-reset')).toBeNull();
  });
});
