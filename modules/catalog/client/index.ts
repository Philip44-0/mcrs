import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  TranslatePipe,
  provideFeature,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import en from '../i18n/en.json';

/** The catalog's entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-catalog-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-catalog-entry" routerLink="/admin/catalog">{{
    'catalog.title' | t
  }}</a>`,
  styles: `
    .mcrs-catalog-entry {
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
export class CatalogMenuEntry {}

const page = () => import('./catalog-admin.page').then((m) => m.CatalogAdminPage);
const waiter = () => import('./catalog-waiter.page').then((m) => m.CatalogWaiterPage);

/**
 * The client part of the catalog module: the admin screens for categories, sub-categories and items
 * (spec 13.1), reached from the admin home page, and the waiter screens below a table (spec 11.3).
 */
const catalog: ClientModule = {
  id: 'catalog',
  routes: [
    // data.parent: where the back button leads after a direct open (spec 11.3)
    { area: 'admin', path: 'catalog', loadComponent: page, data: { parent: '/admin' } },
    {
      area: 'admin',
      path: 'catalog/:categoryId',
      loadComponent: page,
      data: { parent: '/admin/catalog' },
    },
    {
      area: 'admin',
      path: 'catalog/:categoryId/:subCategoryId',
      loadComponent: page,
      data: { parent: '/admin/catalog/:categoryId' },
    },
    {
      area: 'admin',
      path: 'catalog/:categoryId/:subCategoryId/:itemId',
      loadComponent: page,
      data: { parent: '/admin/catalog/:categoryId/:subCategoryId' },
    },
    {
      area: 'waiter',
      path: 't/:tableId',
      loadComponent: waiter,
      data: { parent: '/waiter/tables' },
    },
    {
      area: 'waiter',
      path: 't/:tableId/c/:categoryId',
      loadComponent: waiter,
      data: { parent: '/waiter/t/:tableId' },
    },
    {
      area: 'waiter',
      path: 't/:tableId/c/:categoryId/s/:subId',
      loadComponent: waiter,
      data: { parent: '/waiter/t/:tableId/c/:categoryId' },
    },
    {
      area: 'waiter',
      path: 't/:tableId/c/:categoryId/s/:subId/i/:itemId',
      loadComponent: waiter,
      data: { parent: '/waiter/t/:tableId/c/:categoryId/s/:subId' },
    },
  ],
  slots: [{ slot: 'area.menu.admin', component: CatalogMenuEntry, order: 10 }],
  providers: [
    provideTranslations(en),
    // Item choices in the admin screens (spec 13.1); choices that exist keep working when it is off.
    provideFeature({
      id: 'catalog.choices',
      titleKey: 'catalog.feature.choices',
      descriptionKey: 'catalog.feature.choices.what',
      groupKey: 'catalog.title',
      defaultOn: true,
    }),
  ],
};

export default catalog;
