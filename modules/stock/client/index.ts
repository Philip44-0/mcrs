import { provideTranslations, type ClientModule } from '@mcrs/core-client';
import { QuantityField } from './quantity-field';
import en from '../i18n/en.json';

/**
 * The client part of the stock module (spec 13.4): the remaining quantity in the catalog's item form,
 * through the slot `catalog.item.form.field`. Without this module the form has no such field.
 */
const stock: ClientModule = {
  id: 'stock',
  slots: [{ slot: 'catalog.item.form.field', component: QuantityField }],
  providers: [provideTranslations(en)],
};

export default stock;
