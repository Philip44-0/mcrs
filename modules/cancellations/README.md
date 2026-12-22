# cancellations

Cancelling sent lines with a reason, and an audit log (spec 13.7). Without this module sent lines stay
read-only.

## Using it

On the bill view (`/waiter/t/:tableId/bill`) every sent row has a **Cancel** button (waiters and
admins). A dialog asks:

- **How many?** Only for a row of several pieces. A row can stand for the same item from several
  orders ("3 × Cola"); the newest pieces are cancelled first.
- **Reason:** free text (up to 200 characters) or a quick reason: wrong item, wrong table, guest
  changed their mind, complaint.

The pieces leave the bill, its total and the reports. A paid bill cannot be changed: the button then
says that the bill was paid meanwhile.

Admins find the log on the admin home page under **Cancellations** (`/admin/cancellations`): what,
how many, the amount, the reason, who and when, newest first. With `?from&to` in the address it
shows one period (**Show all** goes back).

With the till module installed, each closing there also shows the pieces cancelled in its period and
their value, and a link **Cancellations** to the log of that period (slots `till.closing.figures`
and `till.closing.links`).

## Rules

On `/admin/cancellations`, above the log (saved as the global settings of the module):

- **Waiters may cancel** (default on). Off: only admins cancel.
- **Time limit for waiters** in minutes (1 to 1440, empty: none). Counts from when the order was sent.
- **Only quick reasons**: no free text.
- **Quick reasons**: add, rename, move, remove (up to 30). Until a list is saved, the four above.

The feature `cancellations.use` (spec 11.7) switches **Cancel** off for everybody.

## Server

| Request                                              | Roles             | Answer                                   |
| ---------------------------------------------------- | ----------------- | ---------------------------------------- |
| `POST /api/cancellations` `{ lineIds, qty, reason }` | `waiter`, `admin` | `{ cancelled }` (`OrderCancelled`)       |
| `GET /api/cancellations/log?billId=&from=&to=`       | `admin`           | `{ entries }`, newest first, at most 200 |
| `GET /api/cancellations/config`                      | `waiter`, `admin` | `{ mayCancel, onlyQuickReasons, ... }`   |

The bill itself is changed by `orders` through `orders@1` `cancelLines`; this module writes the log
in the same transaction. The rules refuse with 403 `cancellations.notAllowed` or `features.off`, 400
`cancellations.reasonNotAllowed` and 409 `cancellations.tooLate`. Errors of the bill come from there: 400 `orders.cancelInvalid`, 404
`orders.lineNotFound`, 409 `orders.billPaid`, 409 `orders.cancelTooMany`, or the code of a guard that
refused.

## Rules and reactions

- **Guard `orders.order.cancelling`** (`{ billId, tableId, lineIds, qty, reason, userId }`): another
  module can refuse a cancellation with a `Reject`, for example to require a manager.
- **Guard `till.closing`** (with the `till` module): adds `figures.cancellations = { count, cents }`
  for the period of the closing. It never refuses.
- **Event `orders.order.cancelled`** (`OrderCancelled`): after the commit, with every line, the pieces
  cancelled and the pieces left. `stock` can restock with it.

## Data

`cancellations_log`: one record per line that lost pieces: `billId`, `tableId`, `lineId`, `orderId`,
`itemId`, `name`, `priceCents`, `qty`, `reason`, `userId`, `userName` (at the time) and
`cancelledAt`. Records are never changed.
