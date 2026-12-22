import { ChangeDetectionStrategy, Component, inject, provideAppInitializer } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ORDER_DRAFT,
  TranslatePipe,
  provideFeature,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { BillBar } from './bill-bar';
import { MoveButton } from './move-button';
import { PayButton } from './pay-button';
import { BillStore } from './bill.store';
import { DraftService } from './draft.service';
import { OrderQueue } from './order-queue';
import en from '../i18n/en.json';

/** The table selection's entry on the waiter home page (slot `area.menu.waiter`). */
@Component({
  selector: 'mcrs-orders-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-orders-entry-link" routerLink="/waiter/tables">{{
    'orders.tables' | t
  }}</a>`,
  styles: `
    .mcrs-orders-entry-link {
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
export class OrdersMenuEntry {}

/** The noted bills on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-orders-noted-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-orders-entry-link" routerLink="/admin/noted">{{
    'orders.noted.title' | t
  }}</a>`,
  styles: `
    .mcrs-orders-entry-link {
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
export class NotedMenuEntry {}

/** The quick notes on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-orders-quick-notes-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-orders-entry-link" routerLink="/admin/quick-notes">{{
    'orders.quickNotes.entry' | t
  }}</a>`,
  styles: `
    .mcrs-orders-entry-link {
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
export class QuickNotesMenuEntry {}

/**
 * The client part of the orders module (spec 13.3): the waiter's table selection, the draft bill of
 * every table (`ORDER_DRAFT`, used by the catalog's item tiles), the bill bar (`shell.bottom`), the
 * bill view at /waiter/t/:tableId/bill and, for admins, the noted bills at /admin/noted and the
 * quick notes at /admin/quick-notes.
 */
const orders: ClientModule = {
  id: 'orders',
  routes: [
    {
      area: 'admin',
      path: 'noted',
      loadComponent: () => import('./noted.page').then((m) => m.NotedPage),
      data: { parent: '/admin' },
    },
    {
      area: 'admin',
      path: 'quick-notes',
      loadComponent: () => import('./quick-notes.page').then((m) => m.QuickNotesPage),
      data: { parent: '/admin' },
    },
    {
      area: 'waiter',
      path: 'tables',
      loadComponent: () => import('./waiter-tables.page').then((m) => m.WaiterTablesPage),
      data: { parent: '/waiter' },
    },
    {
      area: 'waiter',
      path: 't/:tableId/bill',
      loadComponent: () => import('./bill.page').then((m) => m.BillPage),
      // The bill returns to the menu page the waiter came from (back-button: data.back).
      data: { parent: '/waiter/t/:tableId', back: 'history' },
    },
  ],
  slots: [
    { slot: 'area.menu.waiter', component: OrdersMenuEntry, order: 10 },
    { slot: 'area.menu.admin', component: NotedMenuEntry, order: 50 },
    { slot: 'area.menu.admin', component: QuickNotesMenuEntry, order: 55 },
    { slot: 'shell.bottom', component: BillBar },
    { slot: 'bill.footer.actions', component: PayButton, order: 10 },
    { slot: 'bill.footer.actions', component: MoveButton, order: 20 },
  ],
  providers: [
    DraftService,
    BillStore,
    { provide: ORDER_DRAFT, useExisting: DraftService },
    OrderQueue,
    // Early, so answers of orders queued on an earlier visit (pwa) reach the drafts.
    provideAppInitializer(() => void inject(OrderQueue)),
    provideTranslations(en),
    // What an admin can switch off, and a waiter on their own phone (spec 11.7).
    ...[
      ['move', true],
      ['payPart', true],
      ['notePart', true],
      ['clearAll', true],
      ['unsentMarker', true],
      ['payAmounts', true],
      ['note', true],
      ['lineNotes', true],
    ].map(([name, defaultOn]) =>
      provideFeature({
        id: `orders.${name}`,
        titleKey: `orders.feature.${name}`,
        descriptionKey: `orders.feature.${name}.what`,
        groupKey: 'orders.feature.group',
        defaultOn: defaultOn as boolean,
      }),
    ),
  ],
};

export default orders;
