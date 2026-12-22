import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AREA_START } from './areas';
import { provideClientModules } from './client-module';
import { ShellComponent } from './shell';
// The Angular build reads the stylesheet as text (esbuild's text loader).
import css from './styles/tokens.css' with { loader: 'text' };

@Component({ selector: 'test-back', template: '<button>back</button>' })
class Back {}

@Component({ template: '<p>the tables</p>' })
class Tables {}

describe('the shell', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([
          {
            id: 'back-button',
            slots: [{ slot: 'shell.topbar.left', component: Back }],
            routes: [
              { area: 'waiter', path: 'tables', loadComponent: () => Promise.resolve(Tables) },
            ],
          },
        ]),
      ],
    });
  });

  it('shows the name as a logo in the top bar, and still says "MCRS" to screen readers', () => {
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const title = (fixture.nativeElement as HTMLElement).querySelector('a.mcrs-topbar-title')!;

    expect(title.getAttribute('aria-label')).toBe('MCRS');
    const drawing = title.querySelector('mcrs-logo svg')!;
    expect(drawing.getAttribute('aria-hidden')).toBe('true');
    const [, , width, height] = drawing.getAttribute('viewBox')!.split(' ').map(Number);
    expect(width).toBeGreaterThan(2 * height!); // the mark with the name beside it
    expect(drawing.querySelector('.mcrs-logo-mark rect')).not.toBeNull();
    expect(drawing.querySelectorAll('.mcrs-logo-name path')).toHaveLength(4); // M C R S
    expect(title.textContent!.trim()).toBe(''); // drawn, not typed
  });

  it('has a top bar with the two slots and a router outlet', async () => {
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    const bar = element.querySelector('header.mcrs-topbar')!;
    expect(bar.querySelector('mcrs-slot[name="shell.topbar.left"]')?.textContent).toContain('back');
    expect(bar.querySelector('mcrs-slot[name="shell.topbar.right"]')).not.toBeNull();
    expect(element.querySelector('main router-outlet')).not.toBeNull();
  });

  it('has the slot shell.bottom below the page', () => {
    const fixture = TestBed.createComponent(ShellComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    const bottom = element.querySelector('mcrs-slot[name="shell.bottom"]')!;
    expect(bottom).not.toBeNull();
    expect(bottom.previousElementSibling?.tagName).toBe('MAIN');
  });

  it('marks <main> with the module of the page that is shown', async () => {
    const fixture = TestBed.createComponent(ShellComponent);
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/waiter/tables');
    fixture.detectChanges();
    const main = (fixture.nativeElement as HTMLElement).querySelector('main')!;
    expect(main.getAttribute('data-mcrs-module')).toBe('back-button');

    await router.navigateByUrl('/waiter'); // the area's home page belongs to the core
    fixture.detectChanges();
    expect(main.hasAttribute('data-mcrs-module')).toBe(false);
  });

  it('shows the page of the route inside the frame', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/waiter/tables');

    expect(harness.routeNativeElement?.textContent).toContain('the tables');
  });
});
describe('the MCRS title', () => {
  async function start(starts?: Record<string, string>) {
    TestBed.configureTestingModule({
      providers: [
        provideClientModules([
          {
            id: 'pages',
            routes: [
              { area: 'waiter', path: 'tables', loadComponent: () => Promise.resolve(Tables) },
              { area: 'admin', path: 'catalog', loadComponent: () => Promise.resolve(Tables) },
              { area: 'public', path: 'settings', loadComponent: () => Promise.resolve(Tables) },
            ],
          },
        ]),
        ...(starts ? [{ provide: AREA_START, useValue: starts }] : []),
      ],
    });
    const harness = await RouterTestingHarness.create();
    const shell = TestBed.createComponent(ShellComponent);
    const go = async (url: string) => {
      await harness.navigateByUrl(url);
      shell.detectChanges();
    };
    const href = () =>
      (shell.nativeElement.querySelector('a.mcrs-topbar-title') as HTMLAnchorElement).getAttribute(
        'href',
      );
    return { go, href };
  }

  it('leads to the start page of the area the user is in', async () => {
    const { go, href } = await start({ waiter: '/waiter/tables', admin: '/admin' });
    await go('/admin/catalog');
    expect(href()).toBe('/admin');
    await go('/waiter/tables');
    expect(href()).toBe('/waiter/tables');
    await go('/settings'); // outside the areas: the last area
    expect(href()).toBe('/waiter/tables');
  });

  it('uses /<area> without contributed start pages, and / before any area', async () => {
    const { go, href } = await start();
    await go('/settings');
    expect(href()).toBe('/');
    await go('/waiter/tables');
    expect(href()).toBe('/waiter');
  });
});

describe('the design tokens', () => {
  it('define every token of the specification, in light and in dark', () => {
    for (const token of [
      '--mcrs-color-bg',
      '--mcrs-color-surface',
      '--mcrs-color-text',
      '--mcrs-color-muted',
      '--mcrs-color-accent',
      '--mcrs-color-danger',
      '--mcrs-color-on-danger',
      '--mcrs-color-backdrop',
      '--mcrs-shadow',
      '--mcrs-radius',
      '--mcrs-space-1',
      '--mcrs-space-4',
      '--mcrs-font-size-base',
      '--mcrs-tap-target',
    ])
      expect(css).toContain(`${token}:`);
    expect(css).toContain('prefers-color-scheme: dark');
  });

  it('give the dark palette every colour of the light one', () => {
    const light = /:root \{([^}]*)\}/.exec(css)![1]!;
    const dark = /:root\[data-theme='dark'\] \{([^}]*)\}/.exec(css)![1]!;
    const colours = (block: string) =>
      [...block.matchAll(/(--mcrs-(?:color-[a-z-]+|shadow)):/g)].map((m) => m[1]).sort();
    expect(colours(dark)).toEqual(colours(light));
  });

  it('tell the browser which palette is forced, for the controls it draws itself (#190)', () => {
    // Without this, dropdown lists follow the device and not the chosen theme.
    for (const mode of ['light', 'dark']) {
      const blocks = [
        ...css.matchAll(new RegExp(`:root\\[data-theme='${mode}'\\] \\{([^}]*)\\}`, 'g')),
      ];
      expect(blocks.map((b) => b[1]).join('')).toMatch(new RegExp(`color-scheme:\\s*${mode};`));
    }
  });

  it('make tap targets at least 44 px', () => {
    expect(css).toMatch(/--mcrs-tap-target:\s*44px/);
  });
});
