import { provideTranslations, type ClientModule } from '@mcrs/core-client';
import { SettingsCog } from './settings-cog';

/**
 * The settings module (spec 12.2): the cog in the top bar and the settings page at /settings. Other
 * modules add sections with `provideSettingsSection()` from @mcrs/core-client.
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
    }),
  ],
};

export default settings;
