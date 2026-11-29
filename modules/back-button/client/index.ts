import { provideTranslations, type ClientModule } from '@mcrs/core-client';
import { BackButton } from './back-button';
import en from '../i18n/en.json';

/**
 * The back-button module (spec 11.3): a visible back button in the top bar. Routes say where "back"
 * leads after a direct open with `data: { parent: '/waiter/t/:tableId' }`.
 */
const backButton: ClientModule = {
  id: 'back-button',
  slots: [{ slot: 'shell.topbar.left', component: BackButton, order: 10 }],
  providers: [provideTranslations(en)],
};

export default backButton;
