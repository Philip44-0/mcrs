import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  TranslatePipe,
  provideFeature,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { DiscountClosingFigures } from './closing-figures';
import { DiscountBillAction, DiscountLineAction } from './discount-buttons';
import en from '../i18n/en.json';

/** The entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-discounts-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-discounts-entry" routerLink="/admin/discounts">{{
    'discounts.pageTitle' | t
  }}</a>`,
  styles: `
    .mcrs-discounts-entry {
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
export class DiscountsMenuEntry {}

/**
 * The client part of the discounts module (spec 13.11): the actions on a sent row (`bill.line.actions`)
 * and on the whole bill (`bill.footer.actions`), the rules, quick reasons and audit log at
 * /admin/discounts, and the figures on a closing of the till (`till.closing.figures`). The feature
 * `discounts.use` (spec 11.7) switches it off.
 */
const discounts: ClientModule = {
  id: 'discounts',
  routes: [
    {
      area: 'admin',
      path: 'discounts',
      loadComponent: () => import('./discounts.page').then((m) => m.DiscountsPage),
      data: { parent: '/admin', back: 'history' },
    },
  ],
  slots: [
    { slot: 'bill.line.actions', component: DiscountLineAction, order: 20 },
    { slot: 'bill.footer.actions', component: DiscountBillAction, order: 30 },
    { slot: 'area.menu.admin', component: DiscountsMenuEntry, order: 56 },
    { slot: 'till.closing.figures', component: DiscountClosingFigures },
  ],
  providers: [
    provideTranslations(en),
    provideFeature({
      id: 'discounts.use',
      titleKey: 'discounts.feature',
      descriptionKey: 'discounts.feature.what',
      groupKey: 'discounts.feature.group',
      defaultOn: true,
    }),
  ],
};

export default discounts;
