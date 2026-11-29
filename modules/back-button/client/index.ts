import { provideTranslations, type ClientModule } from '@mcrs/core-client';
import { BackButton } from './back-button';

/**
 * The back-button module (spec 11.3): a visible back button in the top bar. Routes say where "back"
 * leads after a direct open with `data: { parent: '/waiter/t/:tableId' }`.
 */
const backButton: ClientModule = {
  id: 'back-button',
  slots: [{ slot: 'shell.topbar.left', component: BackButton, order: 10 }],
  providers: [provideTranslations({ 'back-button.back': 'Back' })],
};

export default backButton;
