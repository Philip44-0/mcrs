import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, provideTranslations, type ClientModule } from '@mcrs/core-client';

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
  ],
  slots: [{ slot: 'area.menu.admin', component: CatalogMenuEntry, order: 10 }],
  providers: [
    provideTranslations({
      'catalog.title': 'Catalog',
      'catalog.path': 'Where you are',
      'catalog.loading': 'Loading…',
      'catalog.loadFailed': 'The catalog could not be loaded.',
      'catalog.newCategory': 'New category',
      'catalog.newSubCategory': 'New sub-category',
      'catalog.newItem': 'New item',
      'catalog.name': 'Name',
      'catalog.price': 'Price',
      'catalog.create': 'Create',
      'catalog.save': 'Save',
      'catalog.available': 'Available',
      'catalog.edit': 'Edit',
      'catalog.rename': 'Rename',
      'catalog.delete': 'Delete',
      'catalog.cancel': 'Cancel',
      'catalog.deleteTitle': 'Delete "{name}"?',
      'catalog.deleteContents':
        'It contains {subCategories} sub-categories and {items} items. They are deleted with it.',
      'catalog.conflict': 'Somebody else changed this meanwhile. The list was reloaded.',
      'catalog.conflictInForm':
        'Somebody else changed this meanwhile. Close the form and open it again.',
      'catalog.item.unavailable': '(No longer available)',
      'catalog.item.soldOut': 'Sold out',
      'catalog.menu': 'Menu',
      'catalog.inDraft': '{count} in the bill',
      'catalog.retry': 'Try again',
      'catalog.nothingHere': 'Nothing here yet.',
      'catalog.inheritedOff': '{name} is switched off, so nothing in it can be ordered.',
      'catalog.editItem': 'Edit item',
      'catalog.nameRequired': 'Please enter a name.',
      'catalog.nameInvalid': 'A name has at most 100 characters.',
      'catalog.priceInvalid': 'Please enter a price like 3.50.',
      'catalog.saveFailed': 'Saving did not work. Please try again.',
      'catalog.fieldsFailed':
        'The item was saved, but not all of its extra fields. Please try again.',
    }),
  ],
};

export default catalog;
