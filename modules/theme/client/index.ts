import { inject, provideAppInitializer } from '@angular/core';
import {
  AdminDefaults,
  GlobalSettings,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { ThemeDefaultSection, ThemeSection, ThemeService } from './theme';
import en from '../i18n/en.json';

/**
 * The theme module (spec 11.4): a settings section to choose light, dark or like the device, kept on
 * this device. Without it the app follows the device's preference.
 */
const theme: ClientModule = {
  id: 'theme',
  providers: [
    provideAppInitializer(() => {
      const theme = inject(ThemeService);
      // Waits only at the very first start; later the kept default is there at once (spec 11.4).
      return inject(AdminDefaults)
        .ensure()
        .then(() => theme.apply());
    }),
    provideSettingsSection({
      id: 'theme.mode',
      titleKey: 'theme.title',
      scope: 'user',
      roles: [],
      component: ThemeSection,
      order: 10,
      // Not listed when the admin fixed the appearance.
      available: () => inject(AdminDefaults).allowsChoice('theme'),
    }),
    provideSettingsSection({
      id: 'theme.default',
      titleKey: 'theme.defaultTitle',
      scope: 'global',
      roles: ['admin'],
      component: ThemeDefaultSection,
      reset: async () => {
        const defaults = inject(AdminDefaults);
        await inject(GlobalSettings).reset('theme');
        await defaults.load();
      },
      order: 910,
    }),
    provideTranslations(en),
  ],
};

export default theme;
