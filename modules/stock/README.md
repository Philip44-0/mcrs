# stock

How many of an item are left (spec 13.4). Needs `storage@1`, `auth@1` and `catalog@1`; provides
`stock@1`. So far the server part: the levels, their API and the contract. Reserving on sending, the
sold-out filter, the quantity field in the item form and live updates follow in milestone M07.

## Levels

- Collection `stock_levels`: one record per item with `itemId` and `quantity`. The record's id is the
  item's id, so the level can be counted down with `adjust(itemId, 'quantity', -qty, { min: 0 })`.
- `quantity` null means unlimited. An item without a record is unlimited too, so every item starts
  unlimited.
- A quantity is a whole number from 0 to 1,000,000. 0 means sold out.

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
