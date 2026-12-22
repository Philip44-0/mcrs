import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AuthUser } from '@mcrs/shared';
import { Subject } from 'rxjs';
import { FeatureFlags, provideFeature } from './features';
import { LiveService } from './live';
import { CURRENT_USER } from './settings-sections';
import { DeviceSettings } from './settings-store';

const anna: AuthUser = { id: '1', username: 'anna', displayName: 'Anna', roles: ['admin'] };

function start(user: AuthUser | null = anna) {
  const who = signal<AuthUser | null>(user);
  const live = new Subject<string>();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: CURRENT_USER, useValue: who },
      { provide: LiveService, useValue: { changes: () => live } },
      provideFeature({ id: 'orders.move', titleKey: 'x', defaultOn: true }),
      provideFeature({ id: 'orders.clearAll', titleKey: 'y', defaultOn: false }),
    ],
  });
  const flags = TestBed.inject(FeatureFlags);
  const http = TestBed.inject(HttpTestingController);
  const settle = async () => {
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
  };
  /** Answers the request for the admin's decisions. */
  const answer = async (features: object) => {
    TestBed.tick();
    await settle();
    http.expectOne('/api/settings/_features').flush({ features });
    await settle();
  };
  return { flags, http, who, live, answer, settle };
}

describe('feature switches (#233)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('are on or off by what the feature declares until somebody decided', () => {
    const { flags } = start(null);

    expect(flags.on('orders.move')).toBe(true);
    expect(flags.on('orders.clearAll')).toBe(false);
    expect(flags.on('nobody.registered')).toBe(true);
    expect(flags.list().map((feature) => feature.id)).toEqual(['orders.move', 'orders.clearAll']);
  });

  it('load what the admin decided once somebody is logged in, and not before', async () => {
    const { flags, http, who, answer } = start(null);
    TestBed.tick();
    http.expectNone('/api/settings/_features');

    who.set(anna);
    await answer({ 'orders.clearAll': { allowed: true, defaultOn: true } });

    expect(flags.on('orders.clearAll')).toBe(true); // the admin's default
  });

  it('follow a copy of the choices that replaces the local one (#237)', async () => {
    const { flags } = start();
    const device = TestBed.inject(DeviceSettings);
    expect(flags.on('orders.move')).toBe(true);

    device.set('features', { 'orders.move': false, bad: 'x' });
    expect(flags.choice('orders.move')).toBe(false);
    expect(flags.on('orders.move')).toBe(false);

    device.remove('features');
    expect(flags.choice('orders.move')).toBeNull();
    expect(flags.on('orders.move')).toBe(true);
  });

  it('are off for everybody when the admin does not allow them, whatever a phone chose', async () => {
    const { flags, answer } = start();
    flags.setChoice('orders.move', true);
    await answer({ 'orders.move': { allowed: false, defaultOn: true } });

    expect(flags.allowed('orders.move')).toBe(false);
    expect(flags.on('orders.move')).toBe(false);
  });

  it('follow the default of the admin until the phone chooses, and again after a reset', async () => {
    const { flags, answer } = start();
    await answer({ 'orders.move': { allowed: true, defaultOn: false } });
    expect(flags.on('orders.move')).toBe(false);

    flags.setChoice('orders.move', true);
    expect(flags.on('orders.move')).toBe(true);
    expect(flags.choice('orders.move')).toBe(true);
    expect(JSON.parse(localStorage.getItem('mcrs.settings.features')!)).toEqual({
      'orders.move': true,
    });

    flags.setChoice('orders.move', null);
    expect(flags.choice('orders.move')).toBeNull();
    expect(flags.on('orders.move')).toBe(false);
    expect(localStorage.getItem('mcrs.settings.features')).toBeNull();
  });

  it('remember the choice of the phone after a restart', () => {
    localStorage.setItem('mcrs.settings.features', '{"orders.clearAll":true,"junk":"yes"}');

    const { flags } = start(null);

    expect(flags.on('orders.clearAll')).toBe(true);
    expect(flags.choice('junk')).toBeNull(); // only true and false count
  });

  it('load the decisions again when the admin changes them', async () => {
    const { flags, http, live, answer, settle } = start();
    await answer({});
    expect(flags.on('orders.move')).toBe(true);

    live.next('features.changed');
    await settle();
    http
      .expectOne('/api/settings/_features')
      .flush({ features: { 'orders.move': { allowed: false, defaultOn: true } } });
    await settle();

    expect(flags.on('orders.move')).toBe(false);
  });

  it('keep the declared defaults when the decisions cannot be loaded (no settings module)', async () => {
    const { flags, http, settle } = start();
    TestBed.tick();
    await settle();

    http.expectOne('/api/settings/_features').flush(null, { status: 404, statusText: 'Not Found' });
    await settle();

    expect(flags.on('orders.move')).toBe(true);
    expect(flags.allowed('orders.move')).toBe(true);
  });

  it('are saved by an admin as they are', async () => {
    const { flags, http, answer, settle } = start();
    await answer({});

    const saving = flags.saveDecisions({ 'orders.move': { allowed: false, defaultOn: true } });
    const request = http.expectOne('/api/settings/_features');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      features: { 'orders.move': { allowed: false, defaultOn: true } },
    });
    request.flush({ features: { 'orders.move': { allowed: false, defaultOn: true } } });
    await saving;
    await settle();

    expect(flags.on('orders.move')).toBe(false);
  });
});
