import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AuthUser } from '@mcrs/shared';
import {
  CURRENT_USER,
  SETTINGS_SECTIONS,
  canSeeSection,
  provideSettingsSection,
  type SettingsSection,
} from './settings-sections';

@Component({ template: '' })
class Empty {}

const section = (overrides: Partial<SettingsSection>): SettingsSection => ({
  id: 'demo.section',
  titleKey: 'demo.section',
  scope: 'device',
  roles: [],
  component: Empty,
  ...overrides,
});

const user = (roles: string[]): AuthUser => ({ id: '1', username: 'u', displayName: 'U', roles });

describe('settings sections', () => {
  it('are collected from the providers of the modules', () => {
    TestBed.configureTestingModule({
      providers: [
        provideSettingsSection(section({ id: 'theme.mode' })),
        provideSettingsSection(section({ id: 'output.printer', scope: 'global' })),
      ],
    });

    expect(TestBed.inject(SETTINGS_SECTIONS).map((entry) => entry.id)).toEqual([
      'theme.mode',
      'output.printer',
    ]);
  });

  it('show device sections to everybody, global ones only to admins', () => {
    const device = section({ scope: 'device' });
    const global = section({ scope: 'global' });

    expect(canSeeSection(device, null)).toBe(true);
    expect(canSeeSection(device, user(['waiter']))).toBe(true);
    expect(canSeeSection(global, null)).toBe(false);
    expect(canSeeSection(global, user(['waiter']))).toBe(false);
    expect(canSeeSection(global, user(['admin']))).toBe(true);
  });

  it('narrow down by roles when a section lists some', () => {
    const forWaiters = section({ roles: ['waiter'] });

    expect(canSeeSection(forWaiters, null)).toBe(false);
    expect(canSeeSection(forWaiters, user(['admin']))).toBe(false);
    expect(canSeeSection(forWaiters, user(['waiter', 'display']))).toBe(true);
  });

  it('know nobody as logged in when no module provides the user', () => {
    expect(TestBed.inject(CURRENT_USER)()).toBeNull();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: CURRENT_USER, useValue: signal(user(['admin'])) }],
    });
    expect(TestBed.inject(CURRENT_USER)()?.roles).toEqual(['admin']);
  });
});
