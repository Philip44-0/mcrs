import type { TranslateService } from '@mcrs/core-client';
import type { DialogService } from '@mcrs/shared';

/** Asks before something is set back to its default; without a dialog module the browser asks. */
export function confirmReset(
  dialogs: DialogService | null,
  translate: TranslateService,
  name: string,
  messageKey: string,
): Promise<boolean> {
  const title = translate.t('settings.reset.title', { name });
  const message = translate.t(messageKey);
  if (dialogs === null) return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return dialogs.confirm({
    title,
    message,
    confirmLabel: translate.t('settings.reset.confirm'),
    cancelLabel: translate.t('settings.reset.cancel'),
    danger: true,
  });
}
