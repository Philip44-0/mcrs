import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationInitStatus, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import type { HandshakeResponse } from '@mcrs/shared';
import { provideClientModules } from './client-module';
import { CLIENT_API, HandshakeService } from './handshake';
import { ShellComponent } from './shell';

@Component({ template: '<p>the app page</p>' })
class Page {}

const versions = [
  { id: 'catalog', version: '1.0.0' },
  { id: 'orders', version: '1.0.0' },
];

const SERVER_FP = 'c01d8e5a3b92'.padEnd(64, 'a');
const SERVER_CLIENT_FP = '9f2c41aa07be'.padEnd(64, 'b');
const CLIENT_FP = '51ab99e0c4d7'.padEnd(64, 'c');

function answer(overrides: Partial<HandshakeResponse> = {}): HandshakeResponse {
  return {
    compatible: true,
    policy: 'block',
    api: { server: '1', client: '1' },
    server: { fingerprint: SERVER_FP, clientFingerprint: SERVER_CLIENT_FP },
    client: { clientFingerprint: SERVER_CLIENT_FP },
    diff: { missingOnClient: [], missingOnServer: [], versionMismatch: [] },
    serviceWorker: true,
    ...overrides,
  };
}

const mismatch = (policy: 'block' | 'warn') =>
  answer({
    compatible: false,
    policy,
    client: { clientFingerprint: CLIENT_FP },
    diff: {
      missingOnClient: ['stock@1.0.0'],
      missingOnServer: ['legacy@0.9.0'],
      versionMismatch: [{ id: 'orders', server: '1.1.0', client: '1.0.0' }],
    },
  });

/** Starts the app's providers: the handshake runs as an app initializer. */
async function start(respond: (http: HttpTestingController) => void) {
  TestBed.configureTestingModule({
    providers: [
      provideClientModules(
        [
          {
            id: 'catalog',
            routes: [{ area: 'public', path: '', loadComponent: () => Promise.resolve(Page) }],
          },
        ],
        { versions },
      ),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const done = TestBed.inject(ApplicationInitStatus).donePromise;
  respond(http);
  await done;
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/');
  const fixture = TestBed.createComponent(ShellComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, element: fixture.nativeElement as HTMLElement, http };
}

describe('the handshake', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('runs on startup and sends the generated module list', async () => {
    const { http } = await start((backend) => {
      const request = backend.expectOne('/api/_core/handshake');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ clientApi: CLIENT_API, modules: versions });
      request.flush(answer());
    });

    expect(TestBed.inject(HandshakeService).result()?.compatible).toBe(true);
    http.verify();
  });

  it('shows the app when both sides have the same modules', async () => {
    const { element } = await start((backend) =>
      backend.expectOne('/api/_core/handshake').flush(answer()),
    );

    expect(element.querySelector('mcrs-mismatch-screen')).toBeNull();
    expect(element.querySelector('main router-outlet')).not.toBeNull();
  });

  it('with policy "block", stops the app at the mismatch screen', async () => {
    const { element } = await start((backend) =>
      backend.expectOne('/api/_core/handshake').flush(mismatch('block')),
    );

    const screen = element.querySelector('mcrs-mismatch-screen')!;
    expect(screen).not.toBeNull();
    expect(element.querySelector('router-outlet')).toBeNull();
    expect(screen.querySelector('button.mcrs-mismatch-dismiss')).toBeNull();

    const text = screen.textContent!;
    expect(text).toContain('9f2c41aa07be'); // the server's client fingerprint, first 12 characters
    expect(text).toContain('51ab99e0c4d7'); // the client's
    expect(text).not.toContain(SERVER_CLIENT_FP); // never the full 64
    expect(screen.querySelector('[data-list="missingOnClient"]')?.textContent).toContain(
      'stock@1.0.0',
    );
    expect(screen.querySelector('[data-list="missingOnServer"]')?.textContent).toContain(
      'legacy@0.9.0',
    );
    expect(screen.querySelector('[data-list="versionMismatch"]')?.textContent).toMatch(
      /orders.*server 1\.1\.0.*client 1\.0\.0/s,
    );
    expect(text).toMatch(/reload/i);
  });

  it('with policy "warn", lets the user dismiss the screen and go on', async () => {
    const { element, fixture } = await start((backend) =>
      backend.expectOne('/api/_core/handshake').flush(mismatch('warn')),
    );
    expect(element.querySelector('router-outlet')).toBeNull();

    element.querySelector<HTMLButtonElement>('button.mcrs-mismatch-dismiss')!.click();
    fixture.detectChanges();

    expect(element.querySelector('mcrs-mismatch-screen')).toBeNull();
    expect(element.querySelector('main router-outlet')).not.toBeNull();
  });

  it('reports a different skeleton API version too', async () => {
    const { element } = await start((backend) =>
      backend
        .expectOne('/api/_core/handshake')
        .flush(answer({ compatible: false, api: { server: '2', client: '1' } })),
    );

    expect(element.querySelector('mcrs-mismatch-screen')?.textContent).toMatch(
      /API.*server 2.*client 1/s,
    );
  });

  it('does not stop the app when the server cannot be asked', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { element } = await start((backend) =>
      backend
        .expectOne('/api/_core/handshake')
        .flush('down', { status: 502, statusText: 'Bad Gateway' }),
    );

    expect(element.querySelector('mcrs-mismatch-screen')).toBeNull();
    expect(element.querySelector('main router-outlet')).not.toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
