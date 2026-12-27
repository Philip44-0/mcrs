import { inject } from '@angular/core';
import {
  GlobalSettings,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { SpecialCard } from './special-card';
import { SpecialSettings } from './special-settings';
import en from '../i18n/en.json';

/**
 * The client part of the daily special: a card on the waiter's home page (slot
 * `area.menu.waiter`) and a section on the settings page for admins.
 */
const dailySpecial: ClientModule = {
  id: 'daily-special',
  slots: [{ slot: 'area.menu.waiter', component: SpecialCard, order: 1 }],
  providers: [
    provideTranslations(en),
    provideSettingsSection({
      id: 'daily-special.settings',
      titleKey: 'daily-special.title',
      scope: 'global',
      roles: ['admin'],
      component: SpecialSettings,
      reset: async () => void (await inject(GlobalSettings).reset('daily-special')),
    }),
  ],
};

export default dailySpecial;
