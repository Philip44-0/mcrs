# orders

Bills, orders and paying (spec 13.3). Needs `storage@1`, `auth@1`, `tables@1` and
`dialog@1`.

So far: the waiter's table selection, the draft bill, the bill bar and the bill view. Sending and
paying follow in milestone M06.

## Table selection

`/waiter/tables` (also the "Tables" entry on the waiter home page) shows the active tables as big
tiles in their order. A table with an open bill is highlighted with an "Open bill" badge. Tapping a
table opens its category list at `/waiter/t/:tableId`, which the catalog module provides.

## The draft bill

`DraftService` holds the lines of every table that are not sent yet (signals). The same item again
raises its quantity. Every change is mirrored to local storage under `mcrs.orders.drafts` and restored
on load, so a refresh keeps the draft; other tabs follow. Nothing goes to the server before sending.

Other modules use it through `ORDER_DRAFT` from `@mcrs/core-client` (`add`, `quantity`); the catalog's
item tiles do so. They never import this module.

## Notes

Every new line has an "Add a note" button. The note ("no onions", up to 200 characters) is edited in a
dialog; an empty note removes it. Lines of the same item with different notes are separate lines, and
lines that end up with the same note are joined. With more than one piece, the dialog can give the
note to one piece only. A tap in the menu always adds to the line without a note.

## Bill bar and bill view

Below a table, the bill bar (slot `shell.bottom`) sticks to the bottom of the screen. It shows how many
pieces are new and the total of the bill (sent plus new), and opens `/waiter/t/:tableId/bill`. The bill
view lists the new lines with `-` and `+` (a line at 0 disappears), then the sent lines, which cannot be
changed, and the total. "Back to the menu" returns to the sub-category the waiter came from.

## Data

- `orders_bills`: `tableId`, `status` (`open` or `paid`). One open bill per table.
- `orders_orders`: `billId`, `sentBy` (user id). The id is chosen by the client.
- `orders_lines`: `orderId`, `billId`, `itemId`, snapshot `name` and `priceCents`, `qty`, `note`,
  `position` (place in the bill; the bill view sorts by it).

## API

| Request                          | Access            | Answer                                                               |
| -------------------------------- | ----------------- | -------------------------------------------------------------------- |
| `GET /api/orders/tables`         | `waiter`, `admin` | `{ tables }`: `{ id, label, openBillId }`                            |
| `GET /api/orders/bills/:tableId` | `waiter`, `admin` | `{ table, bill }`: the open bill and its sent lines, or `bill: null` |

`tables` holds only active tables, in the order of `tables@1`. `openBillId` is null when the table
has no open bill.
