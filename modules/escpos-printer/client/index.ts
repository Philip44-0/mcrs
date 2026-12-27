import { inject } from '@angular/core';
import {
  GlobalSettings,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { PrinterSettingsSection } from './printer-settings';
import en from '../i18n/en.json';

/** The client part of the ESC/POS printer: its section on the settings page (spec 13.5). */
const escposPrinter: ClientModule = {
  id: 'escpos-printer',
  providers: [
    provideTranslations(en),
    provideSettingsSection({
      id: 'escpos-printer.printer',
      titleKey: 'escpos-printer.title',
      scope: 'global',
      roles: ['admin'],
      component: PrinterSettingsSection,
      reset: async () => void (await inject(GlobalSettings).reset('escpos-printer')),
      resetMessageKey: 'escpos-printer.resetWarning',
      order: 200,
    }),
  ],
};

export default escposPrinter;
