import { provideSettingsSection, provideTranslations, type ClientModule } from '@mcrs/core-client';
import { ModuleOverviewSection } from './module-overview';
import { SettingsCog } from './settings-cog';
import en from '../i18n/en.json';

/**
 * The settings module (spec 12.2): the cog in the top bar, the settings page at /settings, and the
 * built-in admin section "Modules". Other modules add sections with `provideSettingsSection()` from
 * @mcrs/core-client.
 */
const settings: ClientModule = {
  id: 'settings',
  routes: [
    {
      area: 'public',
      path: 'settings',
      loadComponent: () => import('./settings.page').then((m) => m.SettingsPage),
    },
  ],
  slots: [{ slot: 'shell.topbar.right', component: SettingsCog, order: 10 }],
  providers: [
    provideTranslations(en),
    // Built-in admin section: what is installed (read-only).
    provideSettingsSection({
      id: 'settings.modules',
      titleKey: 'settings.modules',
      scope: 'global',
      roles: ['admin'],
      component: ModuleOverviewSection,
      order: 1000,
    }),
  ],
};

export default settings;
