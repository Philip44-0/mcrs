import { inject, provideAppInitializer } from '@angular/core';
import { provideSettingsSection, provideTranslations, type ClientModule } from '@mcrs/core-client';
import { ThemeSection, ThemeService } from './theme';

/**
 * The theme module (spec 11.4): a settings section to choose light, dark or like the device, kept on
 * this device. Without it the app follows the device's preference.
 */
const theme: ClientModule = {
  id: 'theme',
  providers: [
    provideAppInitializer(() => inject(ThemeService).apply()),
    provideSettingsSection({
      id: 'theme.mode',
      titleKey: 'theme.title',
      scope: 'device',
      roles: [],
      component: ThemeSection,
      order: 10,
    }),
    provideTranslations({
      'theme.title': 'Appearance',
      'theme.system': 'Like the device',
      'theme.light': 'Light',
      'theme.dark': 'Dark',
    }),
  ],
};

export default theme;
