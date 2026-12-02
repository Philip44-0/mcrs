# till

Closing the till (Kassenabschluss, spec 13.10): an admin ends the current period, for example at
the end of the day in a restaurant or after each day of a festival.

## Using it

The admin home page has an entry **Close the till** (`/admin/till`).

1. **Close the till**, then **Close the till now**. A backup of the database is made first.
2. If bills are still open, the page names their tables. **Close the till anyway** closes all the
   same: the open bills stay open and count in the next period once they are paid. Or cancel, let
   the guests pay, and close again.
3. Done: the page shows the backup's name. The kitchen display starts empty.

Menu, users, tables, settings and bills stay as they are. Below the button the page lists the
closings, newest first: the period, who closed, bills that stayed open, the backup, and a link
**Report** to the reports of exactly that period (when the reports module is installed) and a link
**Cancellations** to the cancellations of that period, with their pieces and value (when the
cancellations module is installed).

## How the other modules take part

The till never touches another module's data. Each module joins in only if it is installed:

| Module            | What it does                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `orders`          | guard `till.closing`: refuses while bills are open (409 `orders.openBills`), unless forced |
| `kitchen-display` | event `till.closed`: removes all tickets                                                   |
| `storage-sqlite`  | `backup@1`: the copy in `backups/` next to the data folder                                 |
| `reports`         | shows an exact period from the address (`?from&to`), which the till links to               |
| `cancellations`   | guard `till.closing`: adds pieces and value to the closing; slot `till.closing.figures`    |

Without `backup@1` (another storage module) the till closes without a backup and says so. A
module of your own can join in the same way: a guard on `till.closing` to refuse or to count, or a
listener on `till.closed` to start the next period afresh. A guard can also add figures for the
period: `check.period` says which one, and what it puts into `check.figures` under its module id is
kept with the closing; a component in the slot `till.closing.figures` (it injects `TILL_CLOSING`)
shows it. The till knows no module that does.

## Server

| Request                   | Answer                                                                           |
| ------------------------- | -------------------------------------------------------------------------------- |
| `GET /api/till/closings`  | `{ closings, since }`: the last 100, newest first; `since` = period start        |
| `POST /api/till/closings` | 201 `{ closing }`, 409 from a guard, 502 `till.backupFailed`, 400 `till.invalid` |

Admins only. The body of `POST` is `{ force?: boolean }`. A closing (`TillClosing` in
`@mcrs/shared`) has `from` (the closing before, `null` for the first), `to`, `closedBy`,
`openBills`, `backup` (the file name, or `null`) and `figures` (what modules added). The closings are kept in `till_closings` and
never changed. After a closing, `till.closed` is announced, and with `live@1` admins get
`till.changed`.

## Removing it

Nothing else depends on it. Then there are no closings; everything else works as before.
