import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  TranslatePipe,
  provideFeature,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { CancelButton } from './cancel-button';
import { ClosingFigures } from './closing-figures';
import { ClosingLogLink } from './closing-link';
import en from '../i18n/en.json';

/** The entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-cancellations-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-cancellations-entry" routerLink="/admin/cancellations">{{
    'cancellations.logTitle' | t
  }}</a>`,
  styles: `
    .mcrs-cancellations-entry {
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
export class CancellationsMenuEntry {}

/**
 * The client part of the cancellations module (spec 13.7): the cancel action on sent lines (slot
 * `bill.line.actions`, feature `cancellations.use`), the rules and the audit log at /admin/cancellations (also for one period) and, when the
 * till module is installed, its figures on each closing (slot `till.closing.figures`) and a link to
 * the cancellations of that period (slot `till.closing.links`).
 */
const cancellations: ClientModule = {
  id: 'cancellations',
  routes: [
    {
      area: 'admin',
      path: 'cancellations',
      loadComponent: () => import('./log.page').then((m) => m.CancellationsLogPage),
      data: { parent: '/admin', back: 'history' },
    },
  ],
  slots: [
    { slot: 'bill.line.actions', component: CancelButton },
    { slot: 'area.menu.admin', component: CancellationsMenuEntry, order: 55 },
    { slot: 'till.closing.figures', component: ClosingFigures },
    { slot: 'till.closing.links', component: ClosingLogLink, order: 10 },
  ],
  providers: [
    provideTranslations(en),
    provideFeature({
      id: 'cancellations.use',
      titleKey: 'cancellations.feature',
      descriptionKey: 'cancellations.feature.what',
      groupKey: 'cancellations.feature.group',
      defaultOn: true,
    }),
  ],
};

export default cancellations;
