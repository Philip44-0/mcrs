import { InjectionToken, signal, type Provider, type Signal, type Type } from '@angular/core';
import type { AuthUser } from '@mcrs/shared';

/**
 * Contract of the settings module (spec 12.2): other modules add sections to the settings page without
 * knowing the settings module. They put `provideSettingsSection({...})` into their providers; without
 * an installed settings module the sections are simply not shown anywhere.
 */
export interface SettingsSection {
  /** Unique, with the module's id as prefix, for example `theme.mode`. */
  id: string;
  /** Translation key of the title (see TranslateService). */
  titleKey: string;
  /**
   * `user`: personal settings (theme, language, feature choices). They are kept on this phone and
   * saved per user on the server, so they follow the person to another phone (`PersonalSettings`).
   * `device`: stored on this phone or browser only, for what describes the device itself.
   * `global`: stored on the server, for admins only (printer setup, stock rules).
   */
  scope: 'user' | 'device' | 'global';
  /**
   * For `user` sections: the id under which the phone keeps the settings (`DeviceSettings`), and under
   * which the server saves them. Default: the module id, the part of `id` before the first dot.
   */
  settingsId?: string;
  /** Only users with one of these roles see the section; an empty list means everybody allowed by the scope. */
  roles: string[];
  component: Type<unknown>;
  /**
   * Sets what the section edits back to its default. With it the settings page shows **Set all to
   * default** on the section, asks first, and builds the section anew afterwards. Called in an
   * injection context: `inject()` everything before the first `await`.
   */
  reset?: () => void | Promise<void>;
  /** Translation key of what the question says is lost. Default: everybody gets the defaults. */
  resetMessageKey?: string;
  /** Lower numbers come first. Default 100. */
  order?: number;
  /**
   * Asked in an injection context each time the page is built: a section that says false is not
   * listed (for example "Features" while no module registered a feature). Default: shown.
   */
  available?: () => boolean;
}

export const SETTINGS_SECTIONS = new InjectionToken<SettingsSection[]>('mcrs settings sections');

export function provideSettingsSection(section: SettingsSection): Provider {
  return { provide: SETTINGS_SECTIONS, useValue: section, multi: true };
}

/** Whether a user may see a section: `global` needs the role admin, `roles` (if any) one of them. */
export function canSeeSection(section: SettingsSection, user: AuthUser | null): boolean {
  const roles = user?.roles ?? [];
  if (section.scope === 'global' && !roles.includes('admin')) return false;
  return section.roles.length === 0 || section.roles.some((role) => roles.includes(role));
}

/**
 * The logged-in user, for modules that show things by role (the settings page) without depending on
 * the auth module. The auth module provides it; without it nobody counts as logged in.
 */
export const CURRENT_USER = new InjectionToken<Signal<AuthUser | null>>('mcrs current user', {
  providedIn: 'root',
  factory: () => signal(null).asReadonly(),
});
