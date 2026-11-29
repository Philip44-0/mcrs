import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ORDER_DRAFT,
  TranslatePipe,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { BillBar } from './bill-bar';
import { PayButton } from './pay-button';
import { BillStore } from './bill.store';
import { DraftService } from './draft.service';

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

/**
 * The client part of the orders module (spec 13.3): the waiter's table selection, the draft bill of
 * every table (`ORDER_DRAFT`, used by the catalog's item tiles), the bill bar (`shell.bottom`) and
 * the bill view at /waiter/t/:tableId/bill.
 */
const orders: ClientModule = {
  id: 'orders',
  routes: [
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
      data: { parent: '/waiter/t/:tableId' },
    },
  ],
  slots: [
    { slot: 'area.menu.waiter', component: OrdersMenuEntry, order: 10 },
    { slot: 'shell.bottom', component: BillBar },
    { slot: 'bill.footer.actions', component: PayButton, order: 10 },
  ],
  providers: [
    DraftService,
    BillStore,
    { provide: ORDER_DRAFT, useExisting: DraftService },
    provideTranslations({
      'orders.tables': 'Tables',
      'orders.pickTable': 'Pick a table',
      'orders.loading': 'Loading…',
      'orders.loadFailed': 'The tables could not be loaded.',
      'orders.retry': 'Try again',
      'orders.noTables': 'There are no tables yet. An administrator adds them under Tables.',
      'orders.openBill': 'Open bill',
      'orders.newCount': '{count} new',
      'orders.showBill': 'Bill',
      'orders.newLines': 'New',
      'orders.nothingNew': 'Nothing new yet. Tap items in the menu to add them.',
      'orders.sentLines': 'Sent',
      'orders.less': 'One less {name}',
      'orders.more': 'One more {name}',
      'orders.total': 'Total',
      'orders.backToMenu': 'Back to the menu',
      'orders.billFailed': 'The sent lines could not be loaded.',
      'orders.note': 'Note',
      'orders.noteFor': 'Note for {name}',
      'orders.addNote': 'Add a note',
      'orders.editNote': 'Change the note',
      'orders.notePlaceholder': 'For example: no onions',
      'orders.noteSingle': 'Only for one of the {count}',
      'orders.saveNote': 'Save',
      'orders.send': 'Send',
      'orders.sending': 'Sending…',
      'orders.sentNotice': 'Sent. The new lines are now on the bill.',
      'orders.sendFailed': 'Sending did not work. The lines are kept; please try again.',
      'orders.soldOut': '{name} is sold out. Remove it and send again.',
      'orders.notEnough': 'Only {remaining} × {name} left. Change the quantity and send again.',
      'orders.itemUnavailable': '{name} cannot be ordered now. Remove it and send again.',
      'orders.tableInactive': 'This table is switched off. Nothing was sent.',
      'orders.sendAgain': 'Send again',
      'orders.noAnswer':
        'The server did not answer. Tap "Send again": the order will not be stored twice.',
      'orders.pendingHint':
        'The last order is not confirmed yet. "Send again" repeats exactly it; lines added since then stay new.',
      'orders.pay': 'Pay',
      'orders.paying': 'Paying…',
      'orders.payTitle': 'Pay table {label}?',
      'orders.payTotal': 'Total {total}.',
      'orders.payUnsent': '{count} new pieces were not sent; they will be discarded.',
      'orders.payConfirm': 'Paid',
      'orders.payCancel': 'Cancel',
      'orders.payFailed': 'Paying did not work. Please try again.',
      'orders.billPaidAlready': 'This bill was paid already.',
    }),
  ],
};

export default orders;
