import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AuthUser } from '@mcrs/shared';
import { Subject } from 'rxjs';
import { LiveService } from './live';
import {
  PERSONAL_OWNER_KEY,
  PERSONAL_PENDING_KEY,
  PersonalSettings,
  personalSettingsIds,
} from './personal-settings';
import { CURRENT_USER, provideSettingsSection, type SettingsSection } from './settings-sections';
import { DeviceSettings, deviceSettingsKey } from './settings-store';

@Component({ template: '' })
class Nothing {}

const section = (id: string, scope: SettingsSection['scope'], settingsId?: string) =>
  provideSettingsSection({
    id,
    titleKey: id,
    scope,
    roles: [],
    component: Nothing,
    ...(settingsId === undefined ? {} : { settingsId }),
  });

const anna: AuthUser = { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] };
const bert: AuthUser = { id: '2', username: 'bert', displayName: 'Bert', roles: ['waiter'] };

function start(user: AuthUser | null = null) {
  const who = signal<AuthUser | null>(user);
  const live = new Subject<string>();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: CURRENT_USER, useValue: who },
      { provide: LiveService, useValue: { changes: () => live } },
      section('theme.mode', 'user'),
      section('i18n.language', 'user', 'i18n'),
      section('settings.features', 'user', 'features'),
      section('pwa.app', 'device'),
      section('stock.rules', 'global'),
    ],
  });
  const service = TestBed.inject(PersonalSettings);
  const device = TestBed.inject(DeviceSettings);
  const http = TestBed.inject(HttpTestingController);
  const changed: string[] = [];
  device.changes.subscribe((id) => changed.push(id));
  const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve));
  };
  /** Runs the effects, so a new user counts as logged in. */
  const tick = async () => {
    TestBed.tick();
    await settle();
  };
  /** Answers the request for the personal settings of the server. */
  const serverHas = async (modules: Record<string, { values: object; rev?: number }>) => {
    await tick();
    http.expectOne('/api/settings/_me').flush({
      modules: Object.fromEntries(
        Object.entries(modules).map(([id, entry]) => [id, { rev: 1, ...entry }]),
      ),
    });
    await settle();
  };
  return { service, device, http, who, live, changed, settle, tick, serverHas };
}

const read = (id: string) => JSON.parse(localStorage.getItem(deviceSettingsKey(id)) ?? 'null');
const write = (id: string, values: unknown) =>
  localStorage.setItem(deviceSettingsKey(id), JSON.stringify(values));

describe('personal settings (#237)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    TestBed.inject(HttpTestingController).verify();
  });

  describe('which settings follow the person', () => {
    it('are those of the sections with the scope user: the settings id, or the module id of the section', () => {
      start();

      expect(personalSettingsIds(TestBed.inject(PersonalSettings).sections())).toEqual([
        'theme',
        'i18n',
        'features',
      ]);
    });
  });

  describe('at login', () => {
    it('does nothing before somebody is logged in', async () => {
      const { http, tick } = start(null);
      write('theme', { mode: 'dark' });

      await tick();

      http.expectNone('/api/settings/_me');
      expect(read('theme')).toEqual({ mode: 'dark' });
    });

    it('replaces the local copy by the copy of the server, and tells the screens', async () => {
      const { serverHas, changed, who } = start(null);
      write('theme', { mode: 'light' });
      write('features', { 'orders.move': false });
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      who.set(anna);

      await serverHas({
        theme: { values: { mode: 'dark' } },
        i18n: { values: { language: 'de' } },
        features: { values: { 'orders.move': true } },
      });

      expect(read('theme')).toEqual({ mode: 'dark' });
      expect(read('i18n')).toEqual({ language: 'de' });
      expect(read('features')).toEqual({ 'orders.move': true });
      expect(changed.sort()).toEqual(['features', 'i18n', 'theme']);
    });

    it('does not tell the screens about a copy that is the same, and does not send it back', async () => {
      const { serverHas, changed, who } = start(null);
      write('theme', { mode: 'dark' });
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      who.set(anna);

      await serverHas({ theme: { values: { mode: 'dark' } } });

      expect(changed).toEqual([]);
    });

    it('leaves what is no personal setting alone (the App section, admin settings)', async () => {
      const { serverHas, who } = start(null);
      write('pwa', { installed: true });
      write('stock', { x: 1 });
      who.set(anna);

      await serverHas({ pwa: { values: { installed: false } }, stock: { values: { x: 2 } } });

      expect(read('pwa')).toEqual({ installed: true });
      expect(read('stock')).toEqual({ x: 1 });
    });

    it('creates the copy of the server from this phone at the first login after the update', async () => {
      const { serverHas, http, who, settle } = start(null);
      write('theme', { mode: 'dark' });
      write('i18n', { language: 'de' });
      write('pwa', { installed: true });
      who.set(anna);

      await serverHas({ i18n: { values: { language: 'en' } } });
      const sent = http.expectOne('/api/settings/_me/theme');
      sent.flush({ moduleId: 'theme', values: { mode: 'dark' }, rev: 1 });
      await settle();

      expect(sent.request.method).toBe('PUT');
      expect(sent.request.body).toEqual({ values: { mode: 'dark' } });
      // the server had a language: it wins, and nothing is sent for it; the App section is not sent at all
      expect(read('i18n')).toEqual({ language: 'en' });
      http.expectNone('/api/settings/_me/i18n');
      http.expectNone('/api/settings/_me/pwa');
      expect(localStorage.getItem(PERSONAL_OWNER_KEY)).toBe('1');
    });

    it('gives a different user on the same phone their own settings, not a mix', async () => {
      const { serverHas, changed, who } = start(null);
      write('theme', { mode: 'dark' }); // anna's
      write('features', { 'orders.move': false }); // anna's
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      who.set(bert);

      await serverHas({ theme: { values: { mode: 'light' } } });

      expect(read('theme')).toEqual({ mode: 'light' });
      // bert has no feature choices: anna's are not kept and not sent to the server
      expect(read('features')).toBeNull();
      expect(changed.sort()).toEqual(['features', 'theme']);
      expect(localStorage.getItem(PERSONAL_OWNER_KEY)).toBe('2');
    });

    it('keeps the local copy when the server cannot be reached, and tries again when the phone is online', async () => {
      const { http, who, tick, settle } = start(null);
      write('theme', { mode: 'dark' });
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      who.set(anna);
      await tick();

      http.expectOne('/api/settings/_me').error(new ProgressEvent('error'));
      await settle();
      expect(read('theme')).toEqual({ mode: 'dark' });

      window.dispatchEvent(new Event('online'));
      await settle();
      http
        .expectOne('/api/settings/_me')
        .flush({ modules: { theme: { values: { mode: 'light' }, rev: 2 } } });
      await settle();

      expect(read('theme')).toEqual({ mode: 'light' });
    });
  });

  describe('a change on the phone', () => {
    async function loggedIn() {
      const app = start(null);
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      app.who.set(anna);
      await app.serverHas({});
      return app;
    }

    it('is saved on the server at once', async () => {
      const { device, http, settle } = await loggedIn();

      device.set('theme', { mode: 'dark' });
      await settle();

      const request = http.expectOne('/api/settings/_me/theme');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ values: { mode: 'dark' } });
      request.flush({ moduleId: 'theme', values: { mode: 'dark' }, rev: 1 });
      await settle();
      expect(localStorage.getItem(PERSONAL_PENDING_KEY)).toBeNull();
    });

    it('is removed on the server when it is removed on the phone (reset to default)', async () => {
      const { device, http, settle } = await loggedIn();
      device.set('features', { 'orders.move': false });
      await settle();
      http.expectOne('/api/settings/_me/features').flush({});
      await settle();

      device.remove('features');
      await settle();

      const request = http.expectOne('/api/settings/_me/features');
      expect(request.request.method).toBe('DELETE');
      request.flush(null);
    });

    it('is not sent for what belongs to the phone only', async () => {
      const { device, http, settle } = await loggedIn();

      device.set('pwa', { installed: true });
      device.set('core-slot-order', { admin: ['a'] });
      await settle();

      http.expectNone((request) => request.url.startsWith('/api/settings/_me/'));
    });

    it('is kept and sent later when the server does not answer; the latest change wins', async () => {
      const { device, http, settle } = await loggedIn();

      device.set('theme', { mode: 'dark' });
      await settle();
      http.expectOne('/api/settings/_me/theme').error(new ProgressEvent('error'));
      await settle();
      device.set('theme', { mode: 'light' });
      await settle();
      http.expectOne('/api/settings/_me/theme').error(new ProgressEvent('error'));
      await settle();
      expect(JSON.parse(localStorage.getItem(PERSONAL_PENDING_KEY)!)).toEqual({
        userId: '1',
        changes: { theme: { mode: 'light' } },
      });

      window.dispatchEvent(new Event('online'));
      await settle();
      const request = http.expectOne('/api/settings/_me/theme');
      expect(request.request.body).toEqual({ values: { mode: 'light' } });
      request.flush({ moduleId: 'theme', values: { mode: 'light' }, rev: 3 });
      await settle();
      expect(localStorage.getItem(PERSONAL_PENDING_KEY)).toBeNull();
    });

    it('survives a restart of the app while it is not sent yet', async () => {
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      localStorage.setItem(
        PERSONAL_PENDING_KEY,
        JSON.stringify({ userId: '1', changes: { theme: { mode: 'dark' }, features: null } }),
      );
      write('theme', { mode: 'dark' });
      const { who, serverHas, http, settle } = start(null);
      who.set(anna);

      // the server still has the older copies: what waits is newer, so it is sent and not replaced
      await serverHas({
        theme: { values: { mode: 'light' } },
        features: { values: { 'orders.move': false } },
      });
      const theme = http.expectOne('/api/settings/_me/theme');
      const features = http.expectOne('/api/settings/_me/features');
      expect(theme.request.method).toBe('PUT');
      expect(theme.request.body).toEqual({ values: { mode: 'dark' } });
      expect(features.request.method).toBe('DELETE');
      theme.flush({});
      features.flush(null);
      await settle();

      expect(read('theme')).toEqual({ mode: 'dark' });
      expect(read('features')).toBeNull();
      expect(localStorage.getItem(PERSONAL_PENDING_KEY)).toBeNull();
    });

    it('is forgotten when it waited for another user', async () => {
      localStorage.setItem(PERSONAL_OWNER_KEY, '2');
      localStorage.setItem(
        PERSONAL_PENDING_KEY,
        JSON.stringify({ userId: '1', changes: { theme: { mode: 'dark' } } }),
      );
      const { who, serverHas, http } = start(null);
      who.set(bert);

      await serverHas({ theme: { values: { mode: 'light' } } });

      http.expectNone('/api/settings/_me/theme');
      expect(read('theme')).toEqual({ mode: 'light' });
      expect(localStorage.getItem(PERSONAL_PENDING_KEY)).toBeNull();
    });
  });

  describe('at logout', () => {
    it('shows the defaults again: the copies on the phone go, the screens are told', async () => {
      const { who, serverHas, changed, tick } = start(null);
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      who.set(anna);
      await serverHas({
        theme: { values: { mode: 'dark' } },
        i18n: { values: { language: 'de' } },
      });
      changed.length = 0;
      write('pwa', { installed: true });

      who.set(null);
      await tick();

      expect(read('theme')).toBeNull();
      expect(read('i18n')).toBeNull();
      expect(read('pwa')).toEqual({ installed: true });
      expect(localStorage.getItem(PERSONAL_OWNER_KEY)).toBeNull();
      expect(changed.sort()).toEqual(['i18n', 'theme']);
    });

    it('does not send the removal to the server, and keeps what was not sent yet', async () => {
      const { who, serverHas, device, http, settle, tick } = start(null);
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      who.set(anna);
      await serverHas({});
      device.set('theme', { mode: 'dark' });
      await settle();
      http.expectOne('/api/settings/_me/theme').error(new ProgressEvent('error'));
      await settle();

      who.set(null);
      await tick();

      http.expectNone((request) => request.method === 'DELETE');
      expect(JSON.parse(localStorage.getItem(PERSONAL_PENDING_KEY)!)).toEqual({
        userId: '1',
        changes: { theme: { mode: 'dark' } },
      });
    });

    it('does not clear anything when the app starts without a user yet (no flash)', async () => {
      const { tick } = start(null);
      write('theme', { mode: 'dark' });

      await tick();

      expect(read('theme')).toEqual({ mode: 'dark' });
    });
  });

  describe('a change on another phone of the same user (live)', () => {
    async function loggedIn() {
      const app = start(null);
      localStorage.setItem(PERSONAL_OWNER_KEY, '1');
      app.who.set(anna);
      await app.serverHas({ theme: { values: { mode: 'dark' } } });
      return app;
    }

    it('is loaded and applied', async () => {
      const { live, http, settle, changed } = await loggedIn();
      changed.length = 0;

      live.next('settings.me.changed');
      await settle();
      http
        .expectOne('/api/settings/_me')
        .flush({ modules: { theme: { values: { mode: 'light' }, rev: 2 } } });
      await settle();

      expect(read('theme')).toEqual({ mode: 'light' });
      expect(changed).toEqual(['theme']);
    });

    it('does not undo a change that was made here meanwhile', async () => {
      const { live, http, settle, device } = await loggedIn();

      live.next('settings.me.changed');
      await settle();
      const load = http.expectOne('/api/settings/_me');
      device.set('theme', { mode: 'system' }); // made while the answer is on its way
      load.flush({ modules: { theme: { values: { mode: 'light' }, rev: 2 } } });
      await settle();
      http.expectOne('/api/settings/_me/theme').flush({});
      await settle();

      expect(read('theme')).toEqual({ mode: 'system' });
    });

    it('does not replace what waits to be sent', async () => {
      const { live, http, settle, device } = await loggedIn();
      device.set('theme', { mode: 'system' });
      await settle();
      http.expectOne('/api/settings/_me/theme').error(new ProgressEvent('error'));
      await settle();

      live.next('settings.me.changed');
      await settle();
      http
        .expectOne('/api/settings/_me')
        .flush({ modules: { theme: { values: { mode: 'light' }, rev: 2 } } });
      await settle();

      expect(read('theme')).toEqual({ mode: 'system' });
    });

    it('is reloaded after live.reset too, and a failure changes nothing', async () => {
      const { live, http, settle } = await loggedIn();

      live.next('live.reset');
      await settle();
      http.expectOne('/api/settings/_me').error(new ProgressEvent('error'));
      await settle();

      expect(read('theme')).toEqual({ mode: 'dark' });
    });
  });
});
