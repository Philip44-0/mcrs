import type { BaseRecord, CollectionDef } from '@mcrs/shared';

/** The collection the race tests count down, in the test process and in its child processes. */
export const STOCK: CollectionDef = {
  name: 'shop_stock',
  schemaVersion: 1,
  fields: { qty: 'number' },
};

export interface Stock extends BaseRecord {
  qty: number | null;
}
