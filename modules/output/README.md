# output

Turns sent orders and paid bills into jobs for printers and displays (spec 13.5). The printers and
displays themselves are modules of their own: they provide `output.target@1`.

## Jobs

- `orders.order.sent` → an **order ticket** (`order-ticket`) with the table, the order's lines,
  quantities and notes.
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
A module provides a capability once, so one driver module is one target; two printers of the same
kind would need a driver that is configured for several, or two modules.

## Removing it

Nothing else depends on it. Orders keep working; nothing is printed or shown.
