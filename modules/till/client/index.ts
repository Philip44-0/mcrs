import { inject } from '@angular/core';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  TranslatePipe,
  GlobalSettings,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import en from '../i18n/en.json';
import { TillSettings } from './till-settings';

/** The entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-till-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-till-entry" routerLink="/admin/till">{{ 'till.title' | t }}</a>`,
  styles: `
    .mcrs-till-entry {
      display: flex;
      align-items: center;
      min-height: 4rem;
      padding: 0 var(--mcrs-space-3);
      border: 1px solid var(--mcrs-color-border);
      border-radius: var(--mcrs-radius);
      background: var(--mcrs-color-surface);
      color: var(--mcrs-color-text);
      font-weight: 600;
      text-decoration: none;
    }
  `,
})
export class TillMenuEntry {}

/** The client part of the till module: the page at /admin/till (spec 13.10). */
const till: ClientModule = {
  id: 'till',
  routes: [
    {
      area: 'admin',
      path: 'till',
      loadComponent: () => import('./till.page').then((m) => m.TillPage),
      data: { parent: '/admin' },
    },
  ],
  slots: [{ slot: 'area.menu.admin', component: TillMenuEntry, order: 45 }],
  providers: [
    provideTranslations(en),
    provideSettingsSection({
      id: 'till.settings',
      titleKey: 'till.title',
      scope: 'global',
      roles: ['admin'],
      component: TillSettings,
      reset: async () => void (await inject(GlobalSettings).reset('till')),
      order: 915,
    }),
  ],
};

export default till;
