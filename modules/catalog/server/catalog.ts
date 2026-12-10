import type { ModuleEvents, ModuleHooks } from '@mcrs/core-server';
import {
  ApiError,
  StorageError,
  type BaseRecord,
  type CategoryContents,
  type CatalogCategory,
  type CatalogItem,
  type CollectionDef,
  type Orderable,
  type Options,
  type StorageProvider,
  type Tx,
} from '@mcrs/shared';

/**
 * The catalog (spec 13.1): categories with sub-categories (two levels, through `parentId`) and items
 * in the sub-categories. An item can have choices ("Schnitzel with chips"): items under it, with
 * their own name and price (`parentId`). Every list has its own order (`sortOrder`), which is the order waiters see.
 */
export const CATEGORIES: CollectionDef = {
  name: 'catalog_categories',
  schemaVersion: 1,
  fields: { name: 'string', parentId: 'string', active: 'boolean', sortOrder: 'number' },
  indexes: [['parentId']],
};

export const ITEMS: CollectionDef = {
  name: 'catalog_items',
  schemaVersion: 3, // 2: choices (the storage adds the empty column); 3: the price may be empty
  fields: {
    categoryId: 'string',
    parentId: 'string',
    name: 'string',
    priceCents: 'number',
    active: 'boolean',
    sortOrder: 'number',
  },
  migrations: { 2: async () => {}, 3: async () => {} },
  indexes: [['categoryId']],
};

interface CategoryRecord extends BaseRecord, Omit<CatalogCategory, 'id' | 'rev'> {}
interface ItemRecord extends BaseRecord, Omit<CatalogItem, 'id' | 'rev' | 'parentId'> {
  /** Empty (null) for an item; for a choice, its item. */
  parentId?: string | null;
}

const MAX_NAME = 100;
/** 100,000.00 in the currency of the installation. */
const MAX_PRICE_CENTS = 10_000_000;

export class Catalog {
  private readonly storage: StorageProvider;
  private readonly events: ModuleEvents;
  private readonly hooks: ModuleHooks;

  constructor(storage: StorageProvider, events: ModuleEvents, hooks: ModuleHooks) {
    this.storage = storage;
    this.events = events;
    this.hooks = hooks;
  }

  private get categories() {
    return this.storage.collection<CategoryRecord>(CATEGORIES.name);
  }

  private get items() {
    return this.storage.collection<ItemRecord>(ITEMS.name);
  }

  // ---------------------------------------------------------------- categories

  /** The top-level categories (null) or the sub-categories of a category, in their order. */
  async listCategories(parentId: string | null, options?: Options): Promise<CatalogCategory[]> {
    const records = await this.categories.list(
      { where: { parentId }, orderBy: [['sortOrder', 'asc']] },
      options,
    );
    return records.map(category);
  }

  async getCategory(id: string, options?: Options): Promise<CatalogCategory> {
    return category(await this.categoryRecord(id, options));
  }

  async createCategory(input: Record<string, unknown>): Promise<CatalogCategory> {
    const name = checkName(input.name);
    const parentId =
      input.parentId === undefined || input.parentId === null ? null : String(input.parentId);
    return this.storage.transaction(async (tx) => {
      if (parentId !== null) {
        const parent = await this.categoryRecord(parentId, { tx });
        if (parent.parentId !== null)
          throw new ApiError(
            400,
            'catalog.tooDeep',
            'A sub-category cannot have sub-categories of its own: the catalog has two levels.',
          );
      }
      const sortOrder = await this.nextSortOrder('categories', parentId, tx);
      return category(
        await this.categories.insert({ name, parentId, active: true, sortOrder }, { tx }),
      );
    });
  }

  async updateCategory(id: string, change: Record<string, unknown>): Promise<CatalogCategory> {
    only(change, ['name', 'active', 'ifRev']);
    const patch: Partial<CategoryRecord> = {};
    if (change.name !== undefined) patch.name = checkName(change.name);
    if (change.active !== undefined) patch.active = checkBoolean(change.active, 'active');
    const ifRev = checkRev(change.ifRev);
    await this.categoryRecord(id);
    return category(await conflicts(() => this.categories.update(id, patch, { ifRev })));
  }

  /**
   * How many sub-categories and items a category contains (items of its sub-categories included;
   * choices belong to their item and are not counted).
   */
  async contents(id: string, options?: Options): Promise<CategoryContents> {
    await this.categoryRecord(id, options);
    const subs = await this.categories.list({ where: { parentId: id } }, options);
    const parents = [id, ...subs.map((sub) => sub.id)];
    const items = await this.items.list({ where: { categoryId: { in: parents } } }, options);
    return { subCategories: subs.length, items: items.filter((record) => !record.parentId).length };
  }

  /**
   * Removes a category (soft delete). One that still has sub-categories or items is refused with 409
   * `catalog.notEmpty` and its contents, unless `withContents` is set: then the category, its
   * sub-categories and all their items are removed together, in one transaction.
   */
  async removeCategory(id: string, withContents = false): Promise<void> {
    const removedItems = await this.storage.transaction(async (tx) => {
      const found = await this.contents(id, { tx });
      if (!withContents && (found.subCategories > 0 || found.items > 0))
        throw new ApiError(409, 'catalog.notEmpty', 'The category still contains entries.', found);
      const subs = await this.categories.list({ where: { parentId: id } }, { tx });
      const parents = [id, ...subs.map((sub) => sub.id)];
      const items = await this.items.list({ where: { categoryId: { in: parents } } }, { tx });
      for (const record of items) await this.items.remove(record.id, { tx });
      for (const sub of subs) await this.categories.remove(sub.id, { tx });
      await this.categories.remove(id, { tx });
      return items.map((record) => record.id);
    });
    for (const itemId of removedItems) this.events.emit('catalog.item.removed', { itemId });
  }

  // ---------------------------------------------------------------- items

  async listItems(categoryId: string, options?: Options): Promise<CatalogItem[]> {
    await this.categoryRecord(categoryId, options);
    const records = await this.items.list(
      { where: { categoryId }, orderBy: [['sortOrder', 'asc']] },
      options,
    );
    return records.map(item);
  }

  async getItem(id: string, options?: Options): Promise<CatalogItem> {
    return item(await this.itemRecord(id, options));
  }

  async createItem(input: Record<string, unknown>): Promise<CatalogItem> {
    const name = checkName(input.name);
    const priceCents = checkOptionalPrice(input.priceCents);
    const parentId =
      input.parentId === undefined || input.parentId === null ? null : String(input.parentId);
    const created = await this.storage.transaction(async (tx) => {
      // A choice stands where its item stands.
      const parent = parentId === null ? null : await this.itemRecord(parentId, { tx });
      if (parent?.parentId)
        throw new ApiError(400, 'catalog.tooDeep', 'A choice cannot have choices of its own.');
      const categoryId = parent?.categoryId ?? String(input.categoryId ?? '');
      await this.subCategory(categoryId, tx);
      const siblings = await this.items.list({ where: { categoryId } }, { tx });
      const sortOrder = after(
        siblings.filter((sibling) => (sibling.parentId ?? null) === parentId),
      );
      return this.items.insert(
        { categoryId, parentId, name, priceCents, active: true, sortOrder },
        { tx },
      );
    });
    this.events.emit('catalog.item.created', { itemId: created.id });
    return item(created);
  }

  async updateItem(id: string, change: Record<string, unknown>): Promise<CatalogItem> {
    only(change, ['name', 'priceCents', 'active', 'categoryId', 'ifRev']);
    const ifRev = checkRev(change.ifRev);
    const patch: Partial<ItemRecord> = {};
    if (change.name !== undefined) patch.name = checkName(change.name);
    if (change.priceCents !== undefined) patch.priceCents = checkOptionalPrice(change.priceCents);
    if (change.active !== undefined) patch.active = checkBoolean(change.active, 'active');
    const updated = await this.storage.transaction(async (tx) => {
      const current = await this.itemRecord(id, { tx });
      if (change.categoryId !== undefined && change.categoryId !== current.categoryId) {
        if (current.parentId)
          throw new ApiError(400, 'request.invalid', 'A choice moves with its item.');
        const target = String(change.categoryId);
        await this.subCategory(target, tx);
        patch.categoryId = target;
        patch.sortOrder = await this.nextSortOrder('items', target, tx); // at the end of the new list
        for (const choice of await this.choicesOf(current, tx))
          await this.items.update(choice.id, { categoryId: target }, { tx });
      }
      return conflicts(() => this.items.update(id, patch, { tx, ifRev }));
    });
    this.events.emit('catalog.item.updated', { itemId: id });
    return item(updated);
  }

  /** Removes an item and its choices. */
  async removeItem(id: string): Promise<void> {
    const removed = await this.storage.transaction(async (tx) => {
      const record = await this.itemRecord(id, { tx });
      const ids = [id, ...(await this.choicesOf(record, tx)).map((choice) => choice.id)];
      for (const itemId of ids) await this.items.remove(itemId, { tx });
      return ids;
    });
    for (const itemId of removed) this.events.emit('catalog.item.removed', { itemId });
  }

  // ---------------------------------------------------------------- order

  /**
   * Puts the children of `parentId` in this order: null for the top-level categories, a category for
   * its sub-categories, a sub-category for its items, an item for its choices. `orderedIds` has to
   * list exactly those children.
   */
  async reorder(parentId: string | null, orderedIds: unknown): Promise<void> {
    if (!Array.isArray(orderedIds) || !orderedIds.every((id) => typeof id === 'string'))
      throw invalidOrder();
    await this.storage.transaction(async (tx) => {
      const item = parentId === null ? null : await this.items.get(parentId, { tx });
      const parent =
        parentId === null || item !== null ? null : await this.categoryRecord(parentId, { tx });
      const kind =
        item !== null || (parent !== null && parent.parentId !== null) ? 'items' : 'categories';
      const children =
        item !== null
          ? await this.choicesOf(item, tx)
          : kind === 'items'
            ? (await this.items.list({ where: { categoryId: parentId } }, { tx })).filter(
                (child) => !child.parentId,
              )
            : await this.categories.list({ where: { parentId } }, { tx });
      const known = new Set(children.map((child) => child.id));
      if (
        orderedIds.length !== known.size ||
        new Set(orderedIds).size !== orderedIds.length ||
        !orderedIds.every((id) => known.has(id))
      )
        throw invalidOrder();
      const collection = kind === 'items' ? this.items : this.categories;
      const current = new Map(children.map((child) => [child.id, child.sortOrder]));
      for (const [index, id] of (orderedIds as string[]).entries())
        if (current.get(id) !== index) await collection.update(id, { sortOrder: index }, { tx });
    });
  }

  // ---------------------------------------------------------------- orderables (catalog@1)

  async getOrderable(itemId: string, tx?: Tx): Promise<Orderable | null> {
    const record = await this.items.get(itemId, { tx });
    if (record === null) return null;
    const place = await this.placeOf(record.categoryId, tx);
    if (record.parentId) {
      const parent = await this.items.get(record.parentId, { tx });
      return orderable(record, place, parent);
    }
    // An item with choices is not ordered by itself: one of its choices is.
    const hasChoices = (await this.choicesOf(record, tx)).length > 0;
    const found = orderable(record, place, undefined, hasChoices);
    return hasChoices ? { ...found, available: false, unavailableReason: 'has-choices' } : found;
  }

  async listOrderables(subCategoryId: string, request?: unknown): Promise<Orderable[]> {
    const records = await this.items.list({
      where: { categoryId: subCategoryId },
      orderBy: [['sortOrder', 'asc']],
    });
    // All items of the list stand in this sub-category: it and its parent are read once, not
    // once per item.
    const place = await this.placeOf(subCategoryId);
    const byId = new Map(records.map((record) => [record.id, record]));
    const withChoices = new Set(
      records.flatMap((record) => (record.parentId ? [record.parentId] : [])),
    );
    // The filters see one flat list, choices too (with their `parentId`); nested afterwards.
    const flat = await this.hooks.applyFilters(
      'catalog.items.list',
      records.map((record) =>
        orderable(
          record,
          place,
          record.parentId ? (byId.get(record.parentId) ?? null) : undefined,
          withChoices.has(record.id),
        ),
      ),
      request,
    );
    // Something that has no price anywhere is not offered at all (#219).
    const priced = flat.filter((entry) => entry.unavailableReason !== 'no-price');
    return flat
      .filter((entry) => !entry.parentId)
      .flatMap((entry) => {
        const all = flat.filter((choice) => choice.parentId === entry.id);
        const choices = priced.filter((choice) => choice.parentId === entry.id);
        if (all.length === 0) return entry.unavailableReason === 'no-price' ? [] : [entry];
        if (choices.length === 0) return []; // nothing to choose that has a price
        // With every choice switched off there is nothing to tap.
        const some = choices.some((choice) => choice.available);
        const soldOut = choices.every((choice) => choice.unavailableReason === 'sold-out');
        const reason = soldOut ? 'sold-out' : 'inactive';
        return [
          {
            ...entry,
            choices,
            ...(entry.available && !some ? { available: false, unavailableReason: reason } : {}),
          },
        ];
      });
  }

  private async choicesOf(record: ItemRecord, tx?: Tx): Promise<ItemRecord[]> {
    const siblings = await this.items.list(
      { where: { categoryId: record.categoryId }, orderBy: [['sortOrder', 'asc']] },
      { tx },
    );
    return siblings.filter((sibling) => sibling.parentId === record.id);
  }

  /** The sub-category with this id and its parent (null where there is none). */
  private async placeOf(categoryId: string, tx?: Tx): Promise<Place> {
    const sub = await this.categories.get(categoryId, { tx });
    const top = sub?.parentId ? await this.categories.get(sub.parentId, { tx }) : null;
    return { sub, top };
  }

  // ---------------------------------------------------------------- helpers

  private async categoryRecord(id: string, options?: Options): Promise<CategoryRecord> {
    const record = await this.categories.get(id, options);
    if (record === null)
      throw new ApiError(404, 'catalog.categoryNotFound', 'There is no such category.', { id });
    return record;
  }

  private async itemRecord(id: string, options?: Options): Promise<ItemRecord> {
    const record = await this.items.get(id, options);
    if (record === null)
      throw new ApiError(404, 'catalog.itemNotFound', 'There is no such item.', { id });
    return record;
  }

  /** A sub-category (second level): the only place where items live. */
  private async subCategory(id: string, tx: Tx): Promise<CategoryRecord> {
    const record = await this.categoryRecord(id, { tx });
    if (record.parentId === null)
      throw new ApiError(
        400,
        'catalog.notASubCategory',
        'Items belong to a sub-category, not to a top-level category.',
      );
    return record;
  }

  private async nextSortOrder(kind: 'categories' | 'items', parentId: string | null, tx: Tx) {
    const siblings =
      kind === 'items'
        ? (await this.items.list({ where: { categoryId: parentId } }, { tx })).filter(
            (sibling) => !sibling.parentId,
          )
        : await this.categories.list({ where: { parentId } }, { tx });
    return after(siblings);
  }
}

/** The place after the last of these. */
const after = (siblings: Array<{ sortOrder: number }>): number =>
  siblings.reduce((max, sibling) => Math.max(max, sibling.sortOrder + 1), 0);

const category = (record: CategoryRecord): CatalogCategory => ({
  id: record.id,
  name: record.name,
  parentId: record.parentId ?? null,
  active: record.active,
  sortOrder: record.sortOrder,
  rev: record.rev,
});

const item = (record: ItemRecord): CatalogItem => ({
  id: record.id,
  categoryId: record.categoryId,
  ...(record.parentId ? { parentId: record.parentId } : {}),
  name: record.name,
  priceCents: record.priceCents ?? null,
  active: record.active,
  sortOrder: record.sortOrder,
  rev: record.rev,
});

function checkName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name === '' || [...name].length > MAX_NAME)
    throw new ApiError(400, 'catalog.invalidName', `A name has 1 to ${MAX_NAME} characters.`);
  return name;
}

/** A price in cents, or null for no price (a missing value is no price too). */
function checkOptionalPrice(value: unknown): number | null {
  return value === undefined || value === null ? null : checkPrice(value);
}

function checkPrice(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_PRICE_CENTS)
    throw new ApiError(
      400,
      'catalog.invalidPrice',
      'A price is a whole number of cents from 0 to 10000000.',
    );
  return value;
}

function checkBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean')
    throw new ApiError(400, 'request.invalid', `"${field}" has to be true or false.`);
  return value;
}

/** `ifRev` from a request: a whole number, or undefined when not given. */
function checkRev(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
    throw new ApiError(400, 'request.invalid', '"ifRev" has to be a whole number.');
  return value;
}

/** Where an item stands: its sub-category and the parent of that. */
interface Place {
  sub: CategoryRecord | null;
  top: CategoryRecord | null;
}

/**
 * The item as `catalog@1` hands it out (`hasChoices`: the item is only there to choose from): available when it and both its categories are on, and for a
 * choice its item too (`parent`; null when that is gone).
 */
function orderable(
  record: ItemRecord,
  { sub, top }: Place,
  parent?: ItemRecord | null,
  hasChoices = false,
): Orderable {
  const on =
    record.active &&
    sub?.active !== false &&
    top?.active !== false &&
    (parent === undefined || parent?.active === true);
  // A choice without a price of its own costs what its item costs; an item that is only there to
  // choose from needs no price. Anything else without a price cannot be ordered, and never costs 0.
  const price = record.priceCents ?? parent?.priceCents ?? null;
  const noPrice = price === null && !hasChoices;
  const available = on && !noPrice;
  return {
    id: record.id,
    ...(record.parentId ? { parentId: record.parentId } : {}),
    name: record.name,
    priceCents: price ?? 0,
    available,
    ...(noPrice
      ? { unavailableReason: 'no-price' }
      : available
        ? {}
        : { unavailableReason: 'inactive' }),
    path: [top?.name, sub?.name].filter((name): name is string => typeof name === 'string'),
  };
}

/** A storage conflict (somebody changed the record meanwhile) becomes 409 `catalog.conflict`. */
async function conflicts<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof StorageError && error.code === 'conflict')
      throw new ApiError(
        409,
        'catalog.conflict',
        'Somebody else changed this entry meanwhile.',
        error.details,
      );
    throw error;
  }
}

function only(change: Record<string, unknown>, allowed: string[]): void {
  for (const key of Object.keys(change))
    if (!allowed.includes(key))
      throw new ApiError(400, 'request.invalid', `"${key}" cannot be changed here.`);
}

function invalidOrder(): ApiError {
  return new ApiError(
    400,
    'catalog.invalidOrder',
    'The new order has to list every entry of the list exactly once.',
  );
}
