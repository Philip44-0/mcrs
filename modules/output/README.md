# output

Turns sent orders and paid bills into jobs for printers and displays (spec 13.5). The printers and
displays themselves are modules of their own: they provide `output.target@1` (one target) or
`output.targets@1` (a list of targets, such as several printers).

## Jobs

- `orders.order.sent` → an **order ticket** (`order-ticket`) with the table, the order's lines,
  quantities and notes.
- `orders.bill.noted` → a **receipt** that also says who pays later (`payer`).
- `orders.bill.paid` → a **receipt** (`receipt`) with all lines of the bill, the total and the time.

Each line carries `path`, the names of its category and sub-category (from `catalog@1`). The types
are in `@mcrs/shared` (`output.ts`).

## Routing rules

A global setting `rules` (a list of `{ target, job, category? }`), edited on `/admin/output` (entry
on the admin home page):

- **No rules:** every target gets every job it accepts. One printer works without any setup.
- **With rules:** a target gets only what its rules for that job type send it. Without `category`:
  every line. With `category`: the lines whose category or sub-category has that name (any case).
  A receipt always goes whole.

Example: `Order ticket: Drinks to bar`, `Order ticket: Food to kitchen`, `Receipt: everything to till`.

## Receipts

On `/admin/output`, saved as global settings of the module:

- `receiptOnPay` (default on): print a receipt when a bill is paid. Where you must hand out a
  receipt for every sale, keep it on.
- `receiptOnNote` (default on): print one when a bill is noted.
- `receiptCopies` (default 1, up to 5): copies per printer. Order tickets are never affected.

A receipt that is switched off is not printed later.

## Closing reports

The till's closing report is a job of its own (`closing-report`). Every printer that accepts it gets
it; a rule `Closing report: everything to <printer>` limits it to that printer.

## Delivery

After the order is saved, every target gets its job at the same time. A target that fails does not
hold up the order or the other targets: the failure is logged and listed on the admin page
("Latest deliveries", the last 100, kept in memory). With `live@1` the list updates by itself
(`output.changed`, admins only).

| Request                      | Answer           |
| ---------------------------- | ---------------- |
| `GET /api/output/targets`    | `{ targets }`    |
| `GET /api/output/deliveries` | `{ deliveries }` |

Both for the role `admin`.

## Writing a target

```ts
context.capabilities.provide<OutputTarget>('output.target@1', {
  id: 'bar-printer',
  kind: 'printer',
  accepts: ['order-ticket'],
  send: async (job) => {
    /* print job.lines for job.table.label */
  },
});
```

with `{ "name": "output.target@1", "multi": true }` in `provides` of its `module.json`.

A module provides a capability once. A driver for several devices (like `escpos-printer`, one
target per printer in its settings) provides a list instead, with
`{ "name": "output.targets@1", "multi": true }`:

```ts
context.capabilities.provide<OutputTargetSource>('output.targets@1', {
  targets: async () => (await printers()).map(targetOf),
});
```

`output` asks for the list with every job, so devices added while MCRS runs get jobs at once. A list
that fails is logged and skipped.

## Removing it

Nothing else depends on it. Orders keep working; nothing is printed or shown.
