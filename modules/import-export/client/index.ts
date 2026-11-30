import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, provideTranslations, type ClientModule } from '@mcrs/core-client';
import en from '../i18n/en.json';

/** The entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-import-export-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-import-export-entry" routerLink="/admin/import-export">{{
    'import-export.title' | t
  }}</a>`,
  styles: `
    .mcrs-import-export-entry {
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
export class ImportExportMenuEntry {}

/** The client part of the import-export module: the page at /admin/import-export (spec 15). */
const importExport: ClientModule = {
  id: 'import-export',
  routes: [
    {
      area: 'admin',
      path: 'import-export',
      loadComponent: () => import('./import-export.page').then((m) => m.ImportExportPage),
      data: { parent: '/admin' },
    },
  ],
  slots: [{ slot: 'area.menu.admin', component: ImportExportMenuEntry, order: 80 }],
  providers: [provideTranslations(en)],
};

export default importExport;
