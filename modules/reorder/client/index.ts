import { provideTranslations, type ClientModule } from '@mcrs/core-client';
import en from '../i18n/en.json';
import { MoveButtons } from './move-buttons';

/**
 * The reorder module (spec 11.2, 13.1): buttons on every row of the admin lists (catalog, tables) to
 * move an entry one place earlier or later. Without it the lists keep their stored order.
 */
const reorder: ClientModule = {
  id: 'reorder',
  slots: [{ slot: 'list.row.controls', component: MoveButtons }],
  providers: [provideTranslations(en)],
  // The tile that follows the mouse and the gap it leaves (the CDK puts them outside the list).
  styles: [
    `
    .cdk-drag-preview {
      box-sizing: border-box;
      border-radius: var(--mcrs-radius);
      box-shadow: var(--mcrs-shadow);
      opacity: 0.95;
    }
    .cdk-drag-placeholder {
      opacity: 0.3;
    }
    .cdk-drag-animating,
    .cdk-drop-list-dragging > *:not(.cdk-drag-placeholder) {
      transition: transform 200ms ease;
    }
  `,
  ],
};

export default reorder;
