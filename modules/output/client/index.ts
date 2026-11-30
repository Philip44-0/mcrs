import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe, provideTranslations, type ClientModule } from '@mcrs/core-client';
import en from '../i18n/en.json';

/** The entry on the admin home page (slot `area.menu.admin`). */
@Component({
  selector: 'mcrs-output-menu-entry',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<a class="mcrs-output-entry" routerLink="/admin/output">{{ 'output.title' | t }}</a>`,
  styles: `
    .mcrs-output-entry {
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
export class OutputMenuEntry {}

/** The client part of the output module: the page at /admin/output (spec 13.5). */
const output: ClientModule = {
  id: 'output',
  routes: [
    {
      area: 'admin',
      path: 'output',
      loadComponent: () => import('./output.page').then((m) => m.OutputPage),
      data: { parent: '/admin' },
    },
  ],
  slots: [{ slot: 'area.menu.admin', component: OutputMenuEntry, order: 70 }],
  providers: [provideTranslations(en)],
};

export default output;
