import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DeviceSettings, GlobalSettings } from './settings-store';

describe('device settings', () => {
  afterEach(() => localStorage.clear());

  it('are kept in the browser under mcrs.settings.<moduleId>', () => {
    const device = TestBed.inject(DeviceSettings);

    expect(device.set('theme', { mode: 'dark' })).toBe(true);

    expect(localStorage.getItem('mcrs.settings.theme')).toBe('{"mode":"dark"}');
    expect(device.get('theme')).toEqual({ mode: 'dark' });
    expect(device.get('i18n')).toBeNull();
    device.remove('theme');
    expect(device.get('theme')).toBeNull();
  });

  it('give null for damaged values, and do not break when storage is not allowed', () => {
    const device = TestBed.inject(DeviceSettings);
    localStorage.setItem('mcrs.settings.theme', '{ broken');
    expect(device.get('theme')).toBeNull();

    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(device.set('theme', { mode: 'light' })).toBe(false);
    blocked.mockRestore();
  });
});

describe('global settings', () => {
  it('are read and saved through /api/settings/:moduleId', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const global = TestBed.inject(GlobalSettings);
    const http = TestBed.inject(HttpTestingController);

    const read = global.get('output');
    http
      .expectOne({ method: 'GET', url: '/api/settings/output' })
      .flush({ moduleId: 'output', values: { host: 'a' }, source: 'config' });
    expect((await read).values).toEqual({ host: 'a' });

    const saved = global.save('output', { host: 'b' });
    const request = http.expectOne({ method: 'PUT', url: '/api/settings/output' });
    expect(request.request.body).toEqual({ values: { host: 'b' } });
    request.flush({ moduleId: 'output', values: { host: 'b', port: 9100 }, source: 'stored' });
    expect((await saved).source).toBe('stored');
    http.verify();
  });
});
