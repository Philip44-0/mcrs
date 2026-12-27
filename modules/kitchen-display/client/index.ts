import { inject } from '@angular/core';
import {
  GlobalSettings,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import en from '../i18n/en.json';
import { LateSection } from './late-section';

/**
 * The client part of the kitchen display: the board of open tickets at `/display`, the home of the
 * area for the role `display` (spec 13.5).
 */
const kitchenDisplay: ClientModule = {
  id: 'kitchen-display',
  routes: [
    {
      area: 'display',
      path: '',
      loadComponent: () => import('./board.page').then((m) => m.KitchenBoardPage),
    },
  ],
  providers: [
    provideTranslations(en),
    provideSettingsSection({
      id: 'kitchen-display.late',
      titleKey: 'kitchen-display.title',
      scope: 'global',
      roles: ['admin'],
      component: LateSection,
      reset: async () => void (await inject(GlobalSettings).reset('kitchen-display')),
      order: 920,
    }),
  ],
  // A wall screen uses its whole width: more tickets side by side (the shell keeps pages narrow).
  styles: [
    `
    main.mcrs-page[data-mcrs-module='kitchen-display'] {
      max-width: none;
    }
  `,
  ],
};

export default kitchenDisplay;
