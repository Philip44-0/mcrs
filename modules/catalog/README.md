# catalog

What is for sale (spec 13.1): categories, sub-categories and items, and the capability `catalog@1`
that other modules (orders, stock, reports) use, and the admin screens. It needs `dialog@1` (the
dialogs module) for its "+" dialogs.

## Admin screens

| Address                                     | Shows                            |
| ------------------------------------------- | -------------------------------- |
| `/admin/catalog`                            | the categories                   |
| `/admin/catalog/:categoryId`                | the sub-categories of a category |
| `/admin/catalog/:categoryId/:subCategoryId` | the items of a sub-category      |

- The admin home page has a "Catalog" entry.
- Every entry is a big tile; tapping a category or sub-category opens the next level, items show their
  price. Links above the title lead back up.
- The last tile is always "+": it opens a dialog (a sheet on a phone) for a new entry, which is added at
  the end of the list. Items need a name and a price; `3.50`, `3,5` and `3` all work.
- Editing, deleting, deactivating and reordering come with the next issues of M05.

## Data

- `catalog_categories`: `name`, `parentId`, `active`, `sortOrder`. `parentId` null: a top-level
  category (Drinks); a top-level parent: a sub-category (Soft drinks). There is no third level.
- `catalog_items`: `categoryId` (always a sub-category), `name`, `priceCents`, `active`, `sortOrder`.
- Names have 1 to 100 characters. Prices are whole cents (3.50 is `350`), from 0 to 10,000,000.
- Every list has its own order (`sortOrder`); new entries go to the end. It is the order waiters see.
- Deleting is a soft delete. A category that still has sub-categories or items cannot be deleted.

## API (`/api/catalog`)

Reading needs a login, writing the role `admin`.

| Request                     | Body                                                          | Answer                         |
| --------------------------- | ------------------------------------------------------------- | ------------------------------ |
| `GET /categories`           | (`?parentId=<id>` for the sub-categories)                     | `{ categories }`               |
| `GET /categories/:id`       |                                                               | `{ category }`                 |
| `GET /categories/:id/items` |                                                               | `{ items }`                    |
| `GET /items/:id`            |                                                               | `{ item }`                     |
| `POST /categories`          | `name`, `parentId`?                                           | 201 `{ category }`             |
| `PATCH /categories/:id`     | `name`?, `active`?                                            | `{ category }`                 |
| `DELETE /categories/:id`    |                                                               | 204, or 409 `catalog.notEmpty` |
| `POST /items`               | `categoryId`, `name`, `priceCents`                            | 201 `{ item }`                 |
| `PATCH /items/:id`          | `name`?, `priceCents`?, `active`?, `categoryId`?              | `{ item }`                     |
| `DELETE /items/:id`         |                                                               | 204                            |
| `POST /reorder`             | `parentId` (null, a category or a sub-category), `orderedIds` | 204                            |

Errors: `catalog.invalidName`, `catalog.invalidPrice`, `catalog.tooDeep`, `catalog.notASubCategory`,
`catalog.invalidOrder`, `catalog.categoryNotFound`, `catalog.itemNotFound`.

## catalog@1

```ts
const catalog = ctx.capabilities.get<CatalogProvider>('catalog@1');
await catalog.getOrderable(itemId, tx); // { id, name, priceCents, available, unavailableReason?, path }
await catalog.listOrderables(subCategoryId, request); // through the filter catalog.items.list
await catalog.reorder(parentId, orderedIds);
```

An item is unavailable (`unavailableReason: 'inactive'`) when it, its sub-category or its category is
deactivated. Other modules mark more through the filter `catalog.items.list` (stock: `sold-out`).

Events: `catalog.item.created`, `catalog.item.updated`, `catalog.item.removed` with `{ itemId }`.
