import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, provideTranslations, type ClientModule } from '@mcrs/core-client';
import { ClosingReportLink } from './closing-link';
import en from '../i18n/en.json';

/** The entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-reports-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-reports-entry" routerLink="/admin/reports">{{
    'reports.title' | t
  }}</a>`,
  styles: `
    .mcrs-reports-entry {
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
export class ReportsMenuEntry {}

/**
 * The client part of the reports module: the page at /admin/reports (spec 13.6) and, when the till
 * module is installed, a link to the report of each closing (slot `till.closing.links`).
 */
const reports: ClientModule = {
  id: 'reports',
  routes: [
    {
      area: 'admin',
      path: 'reports',
      loadComponent: () => import('./reports.page').then((m) => m.ReportsPage),
      data: { parent: '/admin', back: 'history' },
    },
  ],
  slots: [
    { slot: 'area.menu.admin', component: ReportsMenuEntry, order: 50 },
    { slot: 'till.closing.links', component: ClosingReportLink, order: 20 },
  ],
  providers: [provideTranslations(en)],
};

export default reports;
