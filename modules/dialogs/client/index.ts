import { DIALOG_SERVICE, provideTranslations, type ClientModule } from '@mcrs/core-client';
import en from '../i18n/en.json';
import { CdkDialogService } from './cdk-dialog.service';
import { CDK_OVERLAY_STYLES } from './overlay-styles';
import { DIALOG_STYLES } from './styles';

/**
 * The dialogs module: the default implementation of `dialog@1` (spec 11.6), on the Angular CDK Dialog.
 * Other modules inject `DIALOG_SERVICE` from @mcrs/core-client; they never import this module. The
 * CDK's overlay styles come with the module (overlay-styles.ts), so removing it removes them too.
 */
const dialogs: ClientModule = {
  id: 'dialogs',
  providers: [{ provide: DIALOG_SERVICE, useClass: CdkDialogService }, provideTranslations(en)],
  styles: [CDK_OVERLAY_STYLES, DIALOG_STYLES],
};

export default dialogs;
