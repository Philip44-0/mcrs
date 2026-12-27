import { HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApplicationInitStatus } from '@angular/core';
import { appConfig } from './app.config';
import { clientModuleVersions } from './modules.generated';

describe('the app on startup', () => {
  it('runs the handshake with the generated module list', () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    TestBed.inject(ApplicationInitStatus);

    const request = TestBed.inject(HttpTestingController).expectOne('/api/_core/handshake');
    expect(request.request.body).toEqual({ clientApi: '1', modules: clientModuleVersions });
    request.flush({});
  });
});

describe('the HTTP client of the app', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    document.cookie = 'mcrs_csrf=token-from-the-server; path=/';
    // The personal settings (#237) are ready before anybody logs in, so the app asks who is logged in
    // right at the start. That is not what these tests count.
    TestBed.inject(ApplicationInitStatus);
    for (const request of TestBed.inject(HttpTestingController).match('/api/auth/me'))
      request.flush(null);
    // So are the admin's defaults for theme and language (#245).
    for (const request of TestBed.inject(HttpTestingController).match('/api/settings/_public'))
      request.flush({ modules: {} });
  });

  afterEach(() => {
    const backend = TestBed.inject(HttpTestingController);
    for (const request of backend.match('/api/_core/handshake')) request.flush({});
    backend.verify();
    document.cookie = 'mcrs_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  });

  it('sends the CSRF cookie as X-CSRF-Token with POST, PUT, PATCH and DELETE', () => {
    const http = TestBed.inject(HttpClient);
    const backend = TestBed.inject(HttpTestingController);

    http.post('/api/auth/login', {}).subscribe();
    http.put('/api/demo/thing', {}).subscribe();
    http.patch('/api/demo/thing', {}).subscribe();
    http.delete('/api/demo/thing').subscribe();

    const requests = backend.match((request) => request.url !== '/api/_core/handshake');
    expect(requests).toHaveLength(4);
    for (const request of requests) {
      expect(request.request.headers.get('X-CSRF-Token')).toBe('token-from-the-server');
      request.flush({});
    }
  });

  it('does not send it with GET, nor to other servers', () => {
    const http = TestBed.inject(HttpClient);
    const backend = TestBed.inject(HttpTestingController);

    http.get('/api/auth/me').subscribe();
    http.post('https://elsewhere.example/api', {}).subscribe();

    const requests = backend.match((request) => request.url !== '/api/_core/handshake');
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.request.headers.has('X-CSRF-Token')).toBe(false);
      request.flush({});
    }
  });
});
