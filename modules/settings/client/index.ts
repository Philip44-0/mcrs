import { inject } from '@angular/core';
import {
  CURRENT_USER,
  FeatureFlags,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { FeaturesAdminSection, FeaturesDeviceSection } from './features-sections';
import { ModuleOverviewSection } from './module-overview';
import { SettingsCog } from './settings-cog';
import en from '../i18n/en.json';

/** The feature sections are listed only when a module registered a feature. */
const hasFeatures = () => inject(FeatureFlags).list().length > 0;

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
    // The feature switches (spec 11.7): what this phone uses, and what the admin allows.
    provideSettingsSection({
      id: 'settings.features',
      titleKey: 'settings.features',
      scope: 'user',
      settingsId: 'features', // the choices are kept under this id (`FEATURE_CHOICES_ID`)
      roles: [],
      component: FeaturesDeviceSection,
      order: 900,
      // Only for somebody who is logged in: the choices are a person's.
      available: () => inject(CURRENT_USER)() !== null && hasFeatures(),
    }),
    provideSettingsSection({
      id: 'settings.featuresAdmin',
      titleKey: 'settings.featuresAdmin',
      scope: 'global',
      roles: ['admin'],
      component: FeaturesAdminSection,
      order: 950,
      reset: () => inject(FeatureFlags).resetDecisions(),
      available: hasFeatures,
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
