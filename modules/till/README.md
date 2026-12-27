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

Admins change two things on the settings page under **Close the till**: whether the till may be closed
while bills are open (off: every bill has to be paid or noted first, 403 `till.forceNotAllowed`), and
whether a backup is made (on by default; the backup protects the data).

Menu, users, tables, settings and bills stay as they are. Below the button the page lists the
closings, newest first: the period, who closed, bills that stayed open, the backup, and what other
modules add to it: the reports module a link **Report** to the reports of exactly that period, the
cancellations module the pieces cancelled in it, their value and a link **Cancellations** to them.

## Closing report

Every closing has a number ("Closing no. 12") and keeps what the sales of its period were at that
moment. It is printed after closing (setting **Print the closing report**), and on each closing
there are **Print** and downloads as text, CSV and JSON.

## Automatic backup

Set a time under **Settings → Close the till** to back up daily, and how many of these copies to keep
(default 30). Only automatic copies (`mcrs-auto-…`) are ever deleted. A server that was off at that
time makes the backup at its next start. A failure is shown on **Close the till**.

## How the other modules take part

The till never touches another module's data. Each module joins in only if it is installed:

| Module            | What it does                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------ |
| `orders`          | guard `till.closing`: refuses while bills are open (409 `orders.openBills`), unless forced |
| `kitchen-display` | event `till.closed`: removes all tickets                                                   |
| `storage-sqlite`  | `backup@1`: the copy in `backups/` next to the data folder                                 |
| `reports`         | slot `till.closing.links`: a link to the report of each closing (`?from&to`)               |
| `cancellations`   | guard `till.closing`: pieces and value; slots `till.closing.figures`, `till.closing.links` |

Without `backup@1` (another storage module) the till closes without a backup and says so. A
module of your own can join in the same way: a guard on `till.closing` to refuse or to count, or a
listener on `till.closed` to start the next period afresh. A guard can also add figures for the
period: `check.period` says which one, and what it puts into `check.figures` under its module id is
kept with the closing; a component in the slot `till.closing.figures` (it injects `TILL_CLOSING`)
shows it, and one in `till.closing.links` can link to what the module has of the period. The till
knows no module that does.

## Server

| Request                   | Answer                                                                           |
| ------------------------- | -------------------------------------------------------------------------------- |
| `GET /api/till/closings`  | `{ closings, since, allowForce, backupOnClose }`, newest first                   |
| `POST /api/till/closings` | 201 `{ closing }`, 409 from a guard, 502 `till.backupFailed`, 400 `till.invalid` |

Admins only. The body of `POST` is `{ force?: boolean }`. A closing (`TillClosing` in
`@mcrs/shared`) has `from` (the closing before, `null` for the first), `to`, `closedBy`,
`openBills`, `backup` (the file name, or `null`) and `figures` (what modules added). The closings are kept in `till_closings` and
never changed. After a closing, `till.closed` is announced, and with `live@1` admins get
`till.changed`.

## Removing it

Nothing else depends on it. Then there are no closings; everything else works as before.
