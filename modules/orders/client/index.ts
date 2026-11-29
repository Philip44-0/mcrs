import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, provideTranslations, type ClientModule } from '@mcrs/core-client';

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

/** The client part of the orders module (spec 13.3): for now the waiter's table selection. */
const orders: ClientModule = {
  id: 'orders',
  routes: [
    {
      area: 'waiter',
      path: 'tables',
      loadComponent: () => import('./waiter-tables.page').then((m) => m.WaiterTablesPage),
    },
  ],
  slots: [{ slot: 'area.menu.waiter', component: OrdersMenuEntry, order: 10 }],
  providers: [
    provideTranslations({
      'orders.tables': 'Tables',
      'orders.pickTable': 'Pick a table',
      'orders.loading': 'Loading…',
      'orders.loadFailed': 'The tables could not be loaded.',
      'orders.retry': 'Try again',
      'orders.noTables': 'There are no tables yet. An administrator adds them under Tables.',
      'orders.openBill': 'Open bill',
    }),
  ],
};

export default orders;
