# kitchen-display

A screen for the kitchen (spec 13.5): the open order tickets as large tiles, for a wall-mounted
display. It is an output target of the `output` module, so the routing rules decide what it shows
(for example only "Food").

## Using it

1. Give a user the role `display` (for example a user "kitchen"). After login that user goes straight
   to `/display`. Admins who also have the role get a choice; everybody else is kept out.
2. On `/admin/output`, add a rule such as `Order ticket: Food to kitchen-display`. Without any rule the
   display gets every order ticket.

## The board

- One tile per sent order, oldest first: the table, every item with its quantity, notes in italics,
  and the minutes since it was sent. From 15 minutes the tile turns red (or as the admin set it).
- **Done** takes the tile off (on every screen). New tickets appear by themselves (`live@1`); without
  live updates the board shows new tickets after a reload.
- Large type and big buttons, readable from a distance and usable with a touch screen. The page uses the
  whole width of the screen (the other pages stay narrow).

## When a ticket is late

Admins set it on the settings page under **Kitchen**: after how many minutes a tile turns red
(default 15), an optional yellow warning before that, and whether the tiles show their age. The screen
follows a change at once (`GET /api/kitchen-display/config`).

## Moved bills

When a bill moves to another table (event `orders.bill.moved`), its open tickets show the new table
and "was B1".

## Cancellations

When sent lines are cancelled (event `orders.order.cancelled`, module `cancellations`), the open
ticket keeps them, crossed out and marked **Cancelled**, next to what is still to make, and is marked
**Changed**. A ticket whose lines were all cancelled stays until **Done**. A ticket that is done stays
done. Printers print nothing for a cancellation: the waiter tells the kitchen.

## Server

| Request                                      | Answer        |
| -------------------------------------------- | ------------- |
| `GET /api/kitchen-display/tickets`           | `{ tickets }` |
| `POST /api/kitchen-display/tickets/:id/done` | 204           |

Roles `display` and `admin`. The tickets are kept in `kitchen-display_tickets`, so a restart keeps
the open ones. A done ticket is deleted for good, so the collection never holds more than the screen
shows; done tickets that versions up to 1.1.0 kept (soft delete) are deleted once at the start. Of
two screens marking the same ticket done at once, the second gets 404. Every change is pushed as
`kitchen-display.changed` to the roles `display` and `admin`.

## When the till is closed

On the event `till.closed` (module `till`, closing the till) every ticket is deleted, all in one
transaction, so the next day starts empty. Without the till module nothing changes.

## Removing it

Nothing else depends on it. The output module stops sending to it.
