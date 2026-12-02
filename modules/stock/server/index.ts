import { collectionSection, type ApiRequest, type ServerModule } from '@mcrs/core-server';
import {
  ApiError,
  MAX_STOCK,
  Reject,
  type BaseRecord,
  type CatalogProvider,
  type CollectionDef,
  type LiveProvider,
  type SettingsProvider,
  type StockLevel,
  type StockProvider,
  type StorageProvider,
  type Tx,
} from '@mcrs/shared';

/**
 * The remaining quantities (spec 13.4). One record per item; its id is the item's id, so the guard of
 * the next issue can count it down with `adjust(itemId, 'quantity', -qty, { min: 0 })`. `quantity`
 * null means unlimited, and so does an item without a record.
 */
export const LEVELS: CollectionDef = {
  name: 'stock_levels',
  schemaVersion: 1,
  fields: { itemId: 'string', quantity: 'number' },
  unique: [['itemId']],
};

export interface LevelRecord extends BaseRecord {
  itemId: string;
  quantity: number | null;
}

const admin = { roles: ['admin'] };

/** Where a line is counted: the choices of an item share the stock of that item (#180). */
const counted = (line: { itemId: string; parentId?: string }) => line.parentId ?? line.itemId;

const view = (record: LevelRecord): StockLevel => ({
  itemId: record.itemId,
  quantity: record.quantity ?? null,
});

/** `quantity` of a request: a whole number from 0 to MAX_STOCK, or null (or "") for unlimited. */
export function parseQuantity(value: unknown): number | null {
  if (value === null || value === '') return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_STOCK)
    return value;
  throw new ApiError(
    400,
    'stock.invalidQuantity',
    `"quantity" has to be a whole number from 0 to ${MAX_STOCK}, or null for unlimited.`,
  );
}

function body(request: ApiRequest): Record<string, unknown> {
  const value = request.body as unknown;
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new ApiError(400, 'request.invalid', 'The body has to be a JSON object.');
  return value as Record<string, unknown>;
}

/**
 * The limited levels as the last commit left them, for the filter `catalog.items.list`: filters run
 * synchronously, so they cannot ask the storage. Loaded in `start()`, updated after every committed
 * change. The guard never uses it: it counts down in the storage itself, inside the transaction.
 */
let known = new Map<string, number>();
let loadKnown: () => Promise<void> = async () => {};

/**
 * The stock module: remaining quantities per item at /api/stock/levels and the capability `stock@1`.
 * Logged-in users read; admins set. Sending an order reserves its quantities (guard
 * `orders.order.sending`); items with nothing left are shown as sold out (filter
 * `catalog.items.list`). Every change is announced with `stock.changed`.
 */
const stock: ServerModule = {
  async start() {
    await loadKnown();
  },

  async register(context) {
    const storage = context.capabilities.get<StorageProvider>('storage@1');
    const catalog = context.capabilities.get<CatalogProvider>('catalog@1');
    await storage.defineCollection(LEVELS);
    // Its part of the export file (spec 15).
    context.capabilities.provide(
      'export.section@1',
      // After an import the filter's copy of the levels is loaded again.
      collectionSection(context.id, storage, [LEVELS], { afterImport: () => loadKnown() }),
    );
    const levels = () => storage.collection<LevelRecord>(LEVELS.name);

    const getLevel = async (itemId: string, tx?: Tx): Promise<StockLevel> => {
      const record = await levels().get(itemId, { tx });
      return record === null ? { itemId, quantity: null } : view(record);
    };
    /** The items with a limited quantity, in the order they were first given one. */
    const limited = async (): Promise<StockLevel[]> =>
      (await levels().list({})).filter((record) => record.quantity !== null).map(view);

    known = new Map();
    loadKnown = async () => {
      known = new Map((await limited()).map((level) => [level.itemId, level.quantity!]));
    };
    /** A committed change: remember it for the filter and announce it. */
    const live = context.capabilities.tryGet<LiveProvider>('live@1');
    const settings = context.capabilities.tryGet<SettingsProvider>('settings@1');
    const changed = (level: StockLevel) => {
      if (level.quantity === null) known.delete(level.itemId);
      else known.set(level.itemId, level.quantity);
      context.events.emit('stock.changed', level);
      live?.publish('stock.changed', level); // the open screens show it at once (spec 10)
    };

    context.routes.add({
      method: 'GET',
      path: '/levels',
      access: 'authenticated',
      handler: async (_request, response) => void response.json({ levels: await limited() }),
    });
    context.routes.add({
      method: 'GET',
      path: '/levels/:itemId',
      access: 'authenticated',
      handler: async (request, response) =>
        void response.json({ level: await getLevel(String(request.params.itemId)) }),
    });
    context.routes.add({
      method: 'PUT',
      path: '/levels/:itemId',
      access: admin,
      handler: async (request, response) => {
        const itemId = String(request.params.itemId);
        const quantity = parseQuantity(body(request).quantity);
        const level = await storage.transaction(async (tx) => {
          const item = await catalog.getOrderable(itemId, tx);
          if (item === null)
            throw new ApiError(404, 'stock.itemNotFound', 'There is no such item.', { itemId });
          if (item.parentId)
            throw new ApiError(400, 'stock.choice', 'A choice counts on the stock of its item.', {
              itemId,
              parentId: item.parentId,
            });
          const existing = await levels().get(itemId, { tx });
          if (existing === null) await levels().insert({ id: itemId, itemId, quantity }, { tx });
          else await levels().update(itemId, { quantity }, { tx });
          return { itemId, quantity };
        });
        changed(level);
        response.json({ level });
      },
    });

    // Reserve at the last second (spec 13.4): inside the sending transaction, every limited item is
    // counted down; one that has too few refuses the whole order, and the transaction rolls back
    // what was taken for the other lines. Unlimited items are left alone.
    context.hooks.guard('orders.order.sending', async (order, transaction) => {
      const tx = transaction as Tx;
      // Per counted item; `itemId` is an ordered one, to name it in a refusal.
      const wanted = new Map<string, { itemId: string; qty: number }>();
      for (const line of order.lines) {
        const entry = wanted.get(counted(line));
        if (entry) entry.qty += line.qty;
        else wanted.set(counted(line), { itemId: line.itemId, qty: line.qty });
      }
      for (const [id, { itemId, qty }] of wanted) {
        const level = await levels().get(id, { tx });
        if (level === null || level.quantity === null) continue;
        const taken = await levels().adjust(id, 'quantity', -qty, { min: 0, tx });
        if (taken.ok) continue;
        // What is left of a choice is left of its item, so the refusal names that.
        const shared = id === itemId ? null : await catalog.getOrderable(id, tx);
        const name = shared === null ? {} : { name: shared.name };
        throw new Reject('stock.soldOut', { itemId, ...name, remaining: taken.value });
      }
    });

    // Announce the new levels only after the order was committed: `orders.order.sent` comes after the
    // commit, and never for an order that was refused or rolled back.
    context.events.on('orders.order.sent', async (order) => {
      const itemIds = new Set(order.lines.map(counted));
      for (const itemId of itemIds) {
        const level = await getLevel(itemId);
        if (level.quantity !== null) changed(level);
      }
    });

    // Restock after a cancellation (spec 13.4, 13.7): the cancelled pieces of limited items go back,
    // unless the setting restockOnCancel is false (for example when food is already prepared). Runs
    // after the cancellation's commit; unlimited items are left alone.
    context.events.on('orders.order.cancelled', async (cancelled) => {
      const values = (await settings?.get(context.id).catch(() => null)) ?? context.config;
      if (values['restockOnCancel'] === false) return;
      const back = new Map<string, number>();
      for (const line of cancelled.lines)
        back.set(counted(line), (back.get(counted(line)) ?? 0) + line.qty);
      for (const [itemId, qty] of back) {
        const level = await storage.transaction(async (tx) => {
          const record = await levels().get(itemId, { tx });
          if (record === null || record.quantity === null) return null;
          const added = await levels().adjust(itemId, 'quantity', qty, { tx });
          return { itemId, quantity: added.value };
        });
        if (level !== null) changed(level);
      }
    });

    // Sold out means sold out (spec 13.4): what the waiters see of an item with nothing left. Items
    // that are unavailable for another reason keep that reason.
    context.hooks.filter('catalog.items.list', (items) =>
      items.map((item) =>
        item.available && known.get(item.parentId ?? item.id) === 0
          ? { ...item, available: false, unavailableReason: 'sold-out' }
          : item,
      ),
    );

    context.capabilities.provide<StockProvider>('stock@1', { getLevel, listLevels: limited });
  },
};

export default stock;
