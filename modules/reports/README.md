# reports

What was sold (spec 13.6): revenue and pieces per day, item, category, waiter and table, for admins,
with CSV and JSON export.

## Using it

The admin home page has an entry **Reports** (`/admin/reports`). Choose the first and the last day
(or Today, Yesterday, This month): the page shows the revenue, the number of paid bills and the
pieces sold, and below that one grouping at a time: per day, item, category, waiter or table.
**Export CSV** and **Export JSON** download the same report as a file.

- Days are counted by when a bill was paid, in the time zone of the browser or the one set below.
- **What the page opens with** (at the bottom of the page): the period (today, yesterday, this month),
  the grouping and the time zone for days (empty: the browser's). Without settings: today, per item.
- **An exact period:** with `?from=…&to=…` in the address (ISO 8601 times) the page shows that period
  instead of days, for example "Period: 30.11.2026, 18:00 – 23:40". **Choose days** goes back to
  choosing days.
- **Closings of the till:** with the till module installed, each closing on `/admin/till` gets a
  link **Report** to exactly its period (slot `till.closing.links`; the first closing, which has no
  start: the year before it).
- A waiter is the user who sent the order of a line, not the one who took the payment.
- Only paid bills count. Open bills are not in any report.
- What is no longer known is named as such: a removed table, items no longer in the menu (their
  category is unknown), an unknown user.

Bills that were noted and are not paid yet are not part of the revenue; they are listed below as
**Noted, not paid yet**, per name. Once marked paid, they count on that day, but for no waiter.

**Tips** are no revenue. They are listed apart with their sum, per waiter who took the payment (also
in the CSV, rows `tip-total` and `tip`).

With the till module, the sales of a period are kept with its closing for the closing report
(`till.figures@1`).

## Server

| Request                                               | Answer               |
| ----------------------------------------------------- | -------------------- |
| `GET /api/reports/summary?from&to&tz`                 | `{ report }`         |
| `GET /api/reports/export?from&to&tz&format=csv\|json` | the report as a file |

Admins only. `from` and `to` are ISO 8601 times (to exclusive, at most 366 days apart), `tz` an IANA
time zone such as `Europe/Berlin` (default UTC); otherwise 400 `reports.invalidRange`.

The CSV has the columns `group,key,name,pieces,bills,revenue` (comma, UTF-8 with BOM, amounts like
`12.50`), a `total` row first, then one row per entry of each group. Texts that start like a formula
(`=`, `+`, `-`, `@`) get a leading `'` so spreadsheets do not run them.

## What it uses

- `orders@1` (`listPaidBills`): the paid bills with their lines. The module never reads the orders
  collections.
- `catalog@1` (`getOrderable`): the category of each item.
- `auth@1` (`findUser`, optional): the waiters' names; without it they show as unknown.

Removing the module changes nothing else.
