# orders

Bills, orders and paying (spec 13.3). Needs `storage@1`, `auth@1` and `tables@1`.

So far: the waiter's table selection. Sending, the draft bill and paying follow in milestone M06.

## Table selection

`/waiter/tables` (also the "Tables" entry on the waiter home page) shows the active tables as big
tiles in their order. A table with an open bill is highlighted with an "Open bill" badge. Tapping a
table opens its category list at `/waiter/t/:tableId`, which the catalog module provides.

## Data

- `orders_bills`: `tableId`, `status` (`open` or `paid`). One open bill per table.

## API

| Request                  | Access            | Answer                                    |
| ------------------------ | ----------------- | ----------------------------------------- |
| `GET /api/orders/tables` | `waiter`, `admin` | `{ tables }`: `{ id, label, openBillId }` |

`tables` holds only active tables, in the order of `tables@1`. `openBillId` is null when the table
has no open bill.
