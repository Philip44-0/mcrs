# catalog

What is for sale (spec 13.1): categories, sub-categories and items, and the capability `catalog@1`
that other modules (orders, stock, reports) use, and the admin screens. It needs `dialog@1` (the
dialogs module) for its "+" dialogs.

## Optional prices

An item or a choice can be saved without a price (empty is no price; `0.00` is free). A choice without
a price uses the price of its item and follows when that changes; a price in the choice is its own.
An item with choices needs no price. Something that has no price anywhere is not offered to waiters
and cannot be ordered (`unavailableReason: 'no-price'`); the admin tile warns "No price: waiters
cannot order this". Clearing an item's price is allowed.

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
  the end of the list.
- Tapping an item opens the item form to edit it.
- Every entry has an **Available** switch. An entry that is switched off, or that lies in a
  switched-off category, is greyed out and marked `(No longer available)`; waiters cannot order it
  (`Orderable.available` is false).
- Every entry has **Edit** (item form, or the name dialog for categories) and **Delete**, which asks
  first; for a category it names what is inside, and that is deleted with it.
- When somebody else changed an entry meanwhile, the page says so and reloads the list.
- Reordering: each row has the slot `list.row.controls` (see below).

## Choices of an item

The feature `catalog.choices` (default on, spec 11.7) hides the tools to add and edit choices. Choices
that exist can still be ordered.

An item can have choices, for example "Schnitzel with chips" and "Schnitzel with salad": each has its
own full name and price, and the full name is what everybody sees. "Add choices" on the item's tile
opens `/admin/catalog/:categoryId/:subCategoryId/:itemId`. An item with choices is not ordered by
itself (to sell it plain, add it as a choice). On the waiter screens tapping it opens its choices
(`…/s/:subId/i/:itemId`). Choices are switched off, moved and deleted with their item. With the stock
module, all of them count on the item's remaining quantity.

## Waiter screens

Below a table the waiter walks the menu: `/waiter/t/:tableId` (categories), `…/c/:categoryId`
(sub-categories) and `…/c/:categoryId/s/:subId` (items with prices). Every level is its own address,
so back goes one level up and a refresh keeps the place. Switched-off entries are greyed out and
cannot be tapped; unavailable items say `(No longer available)` or `Sold out`. Tapping an available
item adds one to the table's draft through `ORDER_DRAFT` (orders module): the tile pulses and shows
the count. Without the orders module, items cannot be tapped.

## The item form

The name is required, the price is optional (see Optional prices); `3.50`, `3,5` and `3` all work, and the price is stored in cents. The same
form creates and edits; it shows messages at the fields (translation keys) and sends only what changed.

Other modules add fields through the slot `catalog.item.form.field`, and to the form of a choice
through `catalog.choice.form.field`. A field injects the form's host:

```ts
@Component({/* ... */})
class QuantityField {
  private readonly host = inject(FORM_FIELD_HOST) as FormFieldHost<CatalogItem>;
  constructor() {
    this.host.onValidate(() => (this.valid() ? null : 'stock.quantityInvalid'));
    this.host.onSave(async (item) => this.api.saveQuantity(item.id, this.quantity()));
  }
}
// in the module: slots: [{ slot: 'catalog.item.form.field', component: QuantityField }]
```

`host.record()` is the item (null while it is new). The catalog saves the item, then calls every
`onSave` with the saved item; each module keeps its own data.

## Data

- `catalog_categories`: `name`, `parentId`, `active`, `sortOrder`. `parentId` null: a top-level
  category (Drinks); a top-level parent: a sub-category (Soft drinks). There is no third level.
- `catalog_items`: `parentId` (for a choice: its item), `categoryId` (always a sub-category), `name`, `priceCents`, `active`, `sortOrder`.
- Names have 1 to 100 characters. Prices are whole cents (3.50 is `350`), from 0 to 10,000,000, or empty (`null`: no price; `catalog_items` schema 3).
- Every list has its own order (`sortOrder`, then creation time); new entries go to the end. It is
  the order waiters see. Each admin row has the slot `list.row.controls`, where a module such as
  `reorder` can add up/down buttons; its `move()` saves the order with `POST /reorder`.
- Deleting is a soft delete: the records stay in storage, marked as removed. Deleting a category
  with contents needs `?withContents=true` and then removes its sub-categories and items too.

## Live updates

With `live@1` (optional), every change that succeeded is pushed as `catalog.changed`. The waiter screens
then load what they show again, quietly; so do they on `stock.changed` (sold out) and `live.reset`.

## API (`/api/catalog`)

Reading needs a login, writing the role `admin`.

| Request                          | Body                                                          | Answer                         |
| -------------------------------- | ------------------------------------------------------------- | ------------------------------ |
| `GET /categories`                | (`?parentId=<id>` for the sub-categories)                     | `{ categories }`               |
| `GET /categories/:id`            |                                                               | `{ category }`                 |
| `GET /categories/:id/items`      |                                                               | `{ items }`                    |
| `GET /categories/:id/orderables` | (waiter screens: availability through `catalog.items.list`)   | `{ orderables }`               |
| `GET /items/:id`                 |                                                               | `{ item }`                     |
| `POST /categories`               | `name`, `parentId`?                                           | 201 `{ category }`             |
| `PATCH /categories/:id`          | `name`?, `active`?                                            | `{ category }`                 |
| `GET /categories/:id/contents`   | (admin)                                                       | `{ subCategories, items }`     |
| `DELETE /categories/:id`         | (`?withContents=true`)                                        | 204, or 409 `catalog.notEmpty` |
| `POST /items`                    | `categoryId` or `parentId` (choice), `name`, `priceCents`?    | 201 `{ item }`                 |
| `PATCH /items/:id`               | `name`?, `priceCents`?, `active`?, `categoryId`?              | `{ item }`                     |
| `DELETE /items/:id`              |                                                               | 204                            |
| `POST /reorder`                  | `parentId` (null, category, sub-category, item), `orderedIds` | 204                            |

Entries carry `rev`; send it back as `ifRev` in a `PATCH` to get 409 `catalog.conflict` instead of
overwriting a change somebody else made meanwhile.

Errors: `catalog.conflict`, `catalog.invalidName`, `catalog.invalidPrice`, `catalog.tooDeep`, `catalog.notASubCategory`,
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
