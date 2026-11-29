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
};

export default reorder;
