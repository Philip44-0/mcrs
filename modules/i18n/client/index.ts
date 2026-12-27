import { inject, provideAppInitializer } from '@angular/core';
import {
  AdminDefaults,
  GlobalSettings,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import en from '../i18n/en.json';
import { LanguageDefaultSection, LanguageSection, LanguageService } from './language';

/**
 * The i18n module (spec 11.5): other languages for every module and a language picker in the
 * settings, kept per device. Without it the app is English.
 */
const i18n: ClientModule = {
  id: 'i18n',
  providers: [
    provideAppInitializer(() => inject(LanguageService).start()),
    provideSettingsSection({
      id: 'i18n.language',
      titleKey: 'i18n.title',
      scope: 'user',
      roles: [],
      component: LanguageSection,
      order: 5,
      // Not listed when the admin fixed the language.
      available: () => inject(AdminDefaults).allowsChoice('i18n'),
    }),
    provideSettingsSection({
      id: 'i18n.default',
      titleKey: 'i18n.defaultTitle',
      scope: 'global',
      roles: ['admin'],
      component: LanguageDefaultSection,
      reset: async () => {
        const defaults = inject(AdminDefaults);
        await inject(GlobalSettings).reset('i18n');
        await defaults.load();
      },
      order: 905,
    }),
    provideTranslations(en),
  ],
};

export default i18n;
