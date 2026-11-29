import { provideSettingsSection, provideTranslations, type ClientModule } from '@mcrs/core-client';
import { ModuleOverviewSection } from './module-overview';
import { SettingsCog } from './settings-cog';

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
    provideTranslations({
      'settings.title': 'Settings',
      'settings.open': 'Settings',
      'settings.empty': 'There is nothing to set here.',
      'settings.modules': 'Modules',
      'settings.module': 'Module',
      'settings.version': 'Version',
      'settings.parts': 'Parts',
      'settings.provides': 'Provides',
      'settings.requires': 'Requires',
      'settings.optional': 'optional',
      'settings.copy': 'Copy',
      'settings.copied': 'Copied',
      'settings.loading': 'Loading…',
      'settings.modulesFailed': 'The list of modules could not be loaded.',
      'settings.modulesNote':
        'Modules are changed in mcrs.config.json, followed by a restart and a new client build.',
    }),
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
