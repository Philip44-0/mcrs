import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, provideTranslations, type ClientModule } from '@mcrs/core-client';
import en from '../i18n/en.json';

/** The tables' entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-tables-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-tables-entry-link" routerLink="/admin/tables">{{
    'tables.title' | t
  }}</a>`,
  styles: `
    .mcrs-tables-entry-link {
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
export class TablesMenuEntry {}

/** The client part of the tables module: the admin list at /admin/tables (spec 13.2). */
const tables: ClientModule = {
  id: 'tables',
  routes: [
    {
      area: 'admin',
      path: 'tables',
      loadComponent: () => import('./tables-admin.page').then((m) => m.TablesAdminPage),
      data: { parent: '/admin' },
    },
  ],
  slots: [{ slot: 'area.menu.admin', component: TablesMenuEntry, order: 20 }],
  providers: [provideTranslations(en)],
};

export default tables;
