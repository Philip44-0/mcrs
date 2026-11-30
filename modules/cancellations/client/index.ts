import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, provideTranslations, type ClientModule } from '@mcrs/core-client';
import { CancelButton } from './cancel-button';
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
 * `bill.line.actions`) and the audit log at /admin/cancellations.
 */
const cancellations: ClientModule = {
  id: 'cancellations',
  routes: [
    {
      area: 'admin',
      path: 'cancellations',
      loadComponent: () => import('./log.page').then((m) => m.CancellationsLogPage),
      data: { parent: '/admin' },
    },
  ],
  slots: [
    { slot: 'bill.line.actions', component: CancelButton },
    { slot: 'area.menu.admin', component: CancellationsMenuEntry, order: 55 },
  ],
  providers: [provideTranslations(en)],
};

export default cancellations;
