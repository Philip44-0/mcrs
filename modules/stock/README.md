# stock

How many of an item are left (spec 13.4). Needs `storage@1`, `auth@1` and `catalog@1`; provides
`stock@1`. The levels, their API and contract, reserving on sending, the sold-out filter and the
quantity field in the item form. Live updates follow in milestone M07.

## Also uses (sides)

An item or a choice can also use the stock of another item, one portion per piece: set **Also uses**
to **Chips** on "Schnitzel with chips". Every order then takes one Schnitzel and one Chips; chips sold
alone share that stock. With no chips left, "Schnitzel with chips" is sold out and "Schnitzel with
salad" is not. A cancellation gives both back (unless restocking is switched off). The price does not
change.

- The list offers the items that have a remaining quantity, so give **Chips** one first.
- A setting on an item holds for all its choices that have none of their own.
- `GET`/`PUT /api/stock/uses/:itemId` (`{ usesId }`) and `GET /api/stock/targets`, admins.

## Levels

- Collection `stock_levels`: one record per item with `itemId` and `quantity`. The record's id is the
  item's id, so the level can be counted down with `adjust(itemId, 'quantity', -qty, { min: 0 })`.
- `quantity` null means unlimited. An item without a record is unlimited too, so every item starts
  unlimited.
- A quantity is a whole number from 0 to 1,000,000. 0 means sold out.

## Reserving

When an order is sent, the guard on `orders.order.sending` counts every limited item down inside the
order's transaction (`adjust` with `min: 0`; lines of the same item are added up). If one item has too
few, the order is refused with `stock.soldOut` (`{ itemId, remaining }`) and nothing is taken for the
other lines either. After the order was committed, `stock.changed` announces the new levels.

## Choices

The choices of an item (catalog) have no level of their own: every one of them counts on the item's.
Sold out, the item and all its choices are marked. `PUT` for a choice answers 400 `stock.choice`.

## Sold out

A filter on `catalog.items.list` marks items with nothing left as `available: false`,
`unavailableReason: 'sold-out'`; the waiter screens show them greyed out with "Sold out" and they cannot
be tapped. Filters are synchronous, so the module keeps the limited levels in memory (loaded in
`start()`, updated after every committed change). Admins keep seeing the real numbers.

## Cancellations

When sent lines are cancelled (`cancellations` module, event `orders.order.cancelled`), their pieces
go back into the stock after the cancellation was saved, and `stock.changed` follows. A sold-out item
is available again. Unlimited items are left alone.

Admins switch this off on the settings page, section **Stock** ("Put cancelled pieces back into
stock"), for example when cancelled food is usually already prepared. The setting is
`restockOnCancel` (default `true`); it can also be preset in `mcrs.config.json`:

```json
{ "id": "stock", "path": "modules/stock", "config": { "restockOnCancel": false } }
```

## The quantity field

The client part adds "Remaining quantity" to the catalog's item form through the slot
`catalog.item.form.field`; the catalog does not know about it. Empty means unlimited, 0 means sold
out; anything else than a whole number stops the save. After the form saved the item, the field saves
the level (only when it changed).

## Live updates

With `live@1` (optional), every new level is pushed as `stock.changed` (`{ itemId, quantity }`), so an
item that sells out on one phone is greyed out on the others at once.

## Import and export

The levels are an export section (`export.section@1`). After an import the in-memory copy that the
sold-out filter uses is loaded again.

## API

| Request                         | Access    | Body                                | Answer       |
| ------------------------------- | --------- | ----------------------------------- | ------------ |
| `GET /api/stock/levels`         | logged in |                                     | `{ levels }` |
| `GET /api/stock/levels/:itemId` | logged in |                                     | `{ level }`  |
| `PUT /api/stock/levels/:itemId` | `admin`   | `quantity` (number, `null` or `""`) | `{ level }`  |

`levels` lists only items with a limited quantity. Errors: 400 `stock.invalidQuantity`, 404
`stock.itemNotFound`. Every change emits `stock.changed` (`{ itemId, quantity }`).

## stock@1

```ts
const stock = ctx.capabilities.get<StockProvider>('stock@1');
await stock.getLevel(itemId, tx); // { itemId, quantity }, quantity null = unlimited
await stock.listLevels(); // the limited ones
```
