import { inject } from '@angular/core';
import {
  GlobalSettings,
  provideSettingsSection,
  provideTranslations,
  type ClientModule,
} from '@mcrs/core-client';
import { QuantityField } from './quantity-field';
import { UsesField } from './uses-field';
import { StockSettingsSection } from './stock-settings';
import en from '../i18n/en.json';

/**
 * The client part of the stock module (spec 13.4): the remaining quantity in the catalog's item form,
 * through the slot `catalog.item.form.field`, and what an item or choice also uses (there and in
 * `catalog.choice.form.field`). Without this module the forms have no such fields. A
 * settings section (admins) says whether cancelled pieces go back into the stock.
 */
const stock: ClientModule = {
  id: 'stock',
  slots: [
    { slot: 'catalog.item.form.field', component: QuantityField },
    { slot: 'catalog.item.form.field', component: UsesField },
    { slot: 'catalog.choice.form.field', component: UsesField },
  ],
  providers: [
    provideTranslations(en),
    provideSettingsSection({
      id: 'stock.restock',
      titleKey: 'stock.title',
      scope: 'global',
      roles: ['admin'],
      component: StockSettingsSection,
      reset: async () => void (await inject(GlobalSettings).reset('stock')),
      order: 150,
    }),
  ],
};

export default stock;
