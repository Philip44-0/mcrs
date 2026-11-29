# tables

Which tables exist (spec 13.2): free-form labels such as `B1`, `B2` or `7`, and the capability
`tables@1` for the waiter's table selection and for orders. Needs `dialog@1` for its dialogs.

## Admin list

`/admin/tables` (entry on the admin home page) shows the tables as big tiles in their order, with the
"+" tile last. Every table has an **Available** switch, **Rename** and **Delete** (after a
confirmation; a soft delete). A switched-off table is greyed out and marked `(No longer available)`.

## Rules

- A label has 1 to 20 characters and is unique among the tables that are not deleted, in any case:
  "b1" and "B1" are the same table (the collection keeps the lowercase `labelKey` for that).
- A deleted table frees its label.
- Every change can be sent with `ifRev`; a stale one gets 409 `tables.conflict`.

## API

| Request                    | Body                          | Answer          |
| -------------------------- | ----------------------------- | --------------- |
| `GET /api/tables`          |                               | `{ tables }`    |
| `GET /api/tables/:id`      |                               | `{ table }`     |
| `POST /api/tables`         | `label`                       | 201 `{ table }` |
| `PATCH /api/tables/:id`    | `label`?, `active`?, `ifRev`? | `{ table }`     |
| `DELETE /api/tables/:id`   |                               | 204             |
| `POST /api/tables/reorder` | `orderedIds`                  | 204             |

Reading needs a login, writing the role `admin`. The event `tables.table.changed` (`{ tableId }`)
follows every change. Tables come in `sortOrder`, then creation time. Each admin row has the slot
`list.row.controls`; its `move()` saves the order with `POST /api/tables/reorder`.

## Live updates

With `live@1` (optional), every change is pushed as `tables.changed` (`{ tableId }`, `null` after
reordering). The waiter's table selection (orders module) follows it.

## tables@1

```ts
const tables = ctx.capabilities.get<TablesProvider>('tables@1');
await tables.listTables(); // every table in its order, with active
await tables.getTable(id, tx); // or null
```

The waiter's table page (`/waiter/tables`) comes with the orders module in M06.
