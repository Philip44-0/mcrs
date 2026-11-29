import { provideTranslations, type ClientModule } from '@mcrs/core-client';
import { QuantityField } from './quantity-field';

/**
 * The client part of the stock module (spec 13.4): the remaining quantity in the catalog's item form,
 * through the slot `catalog.item.form.field`. Without this module the form has no such field.
 */
const stock: ClientModule = {
  id: 'stock',
  slots: [{ slot: 'catalog.item.form.field', component: QuantityField }],
  providers: [
    provideTranslations({
      'stock.quantity': 'Remaining quantity',
      'stock.unlimited': 'Unlimited',
      'stock.quantityHint': 'Leave empty for unlimited. 0 means sold out.',
      'stock.quantityInvalid': 'The quantity has to be a whole number of 0 or more, or empty.',
    }),
  ],
};

export default stock;
