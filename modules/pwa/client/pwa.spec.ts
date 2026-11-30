import { TestBed } from '@angular/core/testing';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { provideClientModules } from '@mcrs/core-client';
import { Subject } from 'rxjs';
import pwa from './index';
import { PWA_ENVIRONMENT, PwaSection, PwaState, type PwaEnvironment } from './pwa';

class FakeUpdates {
  isEnabled = true;
  readonly versionUpdates = new Subject<VersionEvent>();
  found = false;
  checkForUpdate = () => Promise.resolve(this.found);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function render(environment: Partial<PwaEnvironment>, enabled = true, running = true) {
  const updates = new FakeUpdates();
  updates.isEnabled = enabled;
  TestBed.configureTestingModule({
    providers: [
      provideClientModules([pwa]),
      {
        provide: PWA_ENVIRONMENT,
        useValue: {
          secure: true,
          supported: true,
          standalone: false,
          workerActive: () => Promise.resolve(running),
          ...environment,
        },
      },
      { provide: SwUpdate, useValue: updates },
    ],
  });
  const fixture = TestBed.createComponent(PwaSection); // runs the app initializers too
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const text = (selector: string) => element.querySelector(selector)?.textContent!.trim();
  const button = (label: string) =>
    [...element.querySelectorAll('button')].find((b) => b.textContent!.trim() === label);
  return { fixture, element, updates, text, button };
}

describe('the pwa module', () => {
  afterEach(() => {
    for (const node of document.head.querySelectorAll(
      'link[rel="manifest"], link[rel="apple-touch-icon"], meta[name="theme-color"]',
    ))
      node.remove();
  });

  it('adds the web manifest, icon and theme colour to the page', () => {
    render({});
    expect(document.head.querySelector('link[rel="manifest"]')!.getAttribute('href')).toBe(
      '/pwa/manifest.webmanifest',
    );
    expect(document.head.querySelector('meta[name="theme-color"]')).not.toBeNull();
  });

  it('says why it is not available on plain HTTP', () => {
    const { text, button } = render({ secure: false }, false);
    expect(text('.mcrs-pwa-status')).toContain('plain HTTP');
    expect(button('Check for updates')).toBeUndefined();
  });

  it('says when the build has no service worker', () => {
    const { text } = render({}, false);
    expect(text('.mcrs-pwa-status')).toContain('Not active in this build');
  });

  it('waits for the worker to run before it says ready', async () => {
    const { fixture, text } = render({}, true, false);
    await settle();
    fixture.detectChanges();
    expect(text('.mcrs-pwa-status')).toContain('Getting ready');
  });

  it('is ready when the service worker runs, and finds updates', async () => {
    const { fixture, text, button, updates } = render({});
    await settle();
    fixture.detectChanges();
    expect(text('.mcrs-pwa-status')).toContain('Ready');

    button('Check for updates')!.click();
    await settle();
    fixture.detectChanges();
    expect(text('.mcrs-pwa-note')).toBe('The app is up to date.');

    updates.versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: { hash: 'a' },
      latestVersion: { hash: 'b' },
    });
    fixture.detectChanges();
    expect(button('New version ready: reload')).toBeDefined();
  });

  it('offers the browser install prompt with its own button', async () => {
    const { fixture, button } = render({});
    expect(button('Install as app')).toBeUndefined();

    let prompted = false;
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: () => {
        prompted = true;
        return Promise.resolve();
      },
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    window.dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBe(true);

    button('Install as app')!.click();
    await settle();
    fixture.detectChanges();
    expect(prompted).toBe(true);
    expect(button('Install as app')).toBeUndefined();
    expect(TestBed.inject(PwaState).installed()).toBe(true);
  });
});
