import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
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

  it('shows the page of the route inside the frame', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/waiter/tables');

    expect(harness.routeNativeElement?.textContent).toContain('the tables');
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
      '--mcrs-radius',
      '--mcrs-space-1',
      '--mcrs-space-4',
      '--mcrs-font-size-base',
      '--mcrs-tap-target',
    ])
      expect(css).toContain(`${token}:`);
    expect(css).toContain('prefers-color-scheme: dark');
  });

  it('make tap targets at least 44 px', () => {
    expect(css).toMatch(/--mcrs-tap-target:\s*44px/);
  });
});
