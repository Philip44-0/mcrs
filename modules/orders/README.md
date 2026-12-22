# orders

Bills, orders and paying (spec 13.3). Needs `storage@1`, `auth@1`, `catalog@1`,
`tables@1` and `dialog@1`.

So far: the waiter's table selection, the draft bill, the bill bar, the bill view and sending with
safe retries, and paying.

## Table selection

`/waiter/tables` (also the "Tables" entry on the waiter home page) shows the active tables as big
tiles in their order. A table with an open bill is highlighted with an "Open bill" badge. A table whose draft has items on this phone also shows a
"Not sent" badge (no number; other phones do not show it). Tapping a
table opens its category list at `/waiter/t/:tableId`, which the catalog module provides.

## The draft bill

`DraftService` holds the lines of every table that are not sent yet (signals). The same item again
raises its quantity. Every change is mirrored to local storage under `mcrs.orders.drafts` and restored
on load, so a refresh keeps the draft; other tabs follow. Nothing goes to the server before sending. In the bill view, **Clear all** (under the new lines) asks
first and then forgets the table's whole draft; sent lines are never touched.

Other modules use it through `ORDER_DRAFT` from `@mcrs/core-client` (`add`, `quantity`); the catalog's
item tiles do so. They never import this module.

## Notes

Every new line has an "Add a note" button. The note ("no onions", up to 200 characters) is edited in a
dialog; an empty note removes it. Lines of the same item with different notes are separate lines, and
lines that end up with the same note are joined. With more than one piece, the dialog can give the
note to one piece only. A tap in the menu always adds to the line without a note.

**Quick notes.** An admin keeps ready-made notes ("no onions", "well done", "without ice") under
**Quick notes** on the admin home page (`/admin/quick-notes`): add, edit, delete, move, and choose
the top-level categories where a note is offered (none = everywhere). In the note dialog the notes
for the item's category are buttons above the text field: a tap adds the text ("no onions, well
done"), another tap takes it away, and typing still works. The note stays plain text, so tickets and
receipts do not change. Every text can be used once and has 1 to 200 characters; at most 50 notes.
The list is the setting `quickNotes` of this module (admins save it through the settings API);
`GET /api/orders/quick-notes` gives it to waiters and admins. The phones keep the last list for
offline use and get a new one when the admin saves.

## Bill bar and bill view

Below a table, the bill bar (slot `shell.bottom`) sticks to the bottom of the screen. It shows how many
pieces are new and the total of the bill (sent plus new), and opens `/waiter/t/:tableId/bill`. The bill
view lists the new lines with `-` and `+` (a line at 0 disappears), then the sent lines, which cannot be
changed, and the total. The same item sent in several orders (same price and note) shows as one
line, for example "2 × Cola"; the server still keeps one line per order. "Back to the menu" returns to the sub-category the waiter came from.

## Sending

"Send" on the bill view sends the new lines as one order with an id made on the phone (UUIDv7). The
server does everything in one transaction: it checks the table and every item (name and price are
taken from the catalog as a snapshot), runs the guards `orders.order.sending` (for example stock),
opens the bill if needed and stores order and lines. Only after the commit is `orders.order.sent`
announced. If anything refuses, nothing is stored and the bill view says why; the draft is cleared
only when the server confirmed the order.

## Never twice

The phone chooses the order id (UUIDv7) and keeps the order as pending (`mcrs.orders.pending`) until the
server answers. If the answer is lost, "Send again" sends exactly the same order with the same id, also
after a refresh. The server recognises the id: the same content is answered with the stored order
(200, nothing stored twice, no event), other content with 409 `orders.orderConflict`. Only a
confirmation takes the sent lines off the draft; lines added meanwhile stay.

## Paying

**Pay** (slot `bill.footer.actions`) opens a panel with the total. Both fields are optional, so the
exact amount is one more tap (**Paid**):

- **Guest pays, with tip:** what the guest agrees to pay. The tip is this minus the total.
- **Received:** the money handed over, typed or with **Exact**, 20, 50, 100. The change is shown at
  once.

Amounts that are too small cannot be confirmed. When there is change, it stays on screen after paying
until **Finished**. Unsent new pieces are named in the panel and discarded.

The bill becomes read-only (`status: 'paid'`, `paidAt`, `paidBy`, `tipCents`), the guards
`orders.bill.paying` may refuse first, and `orders.bill.paid` follows the commit, with the bill's lines
(for receipts). The waiter returns to the table selection, where the table is free; its next order
opens a fresh bill. The tip is never part of the total; it belongs to who took the payment and shows
in the reports.

### Paying a part (several groups at one table)

**Pay only some items** in the panel shows a row per item with − and +, and the total of what is
chosen. Guest pays, received, tip and change work on that total. **Paid** takes the chosen pieces out
of the open bill and stores them as a paid bill of their own (own receipt, own tip, own entry in the
reports). The waiter stays on the bill with the rest; repeat for the next group. The last payment
(everything left) closes the bill as usual. Pieces that were ordered but not sent stay in the draft.

API: `POST /api/orders/bills/:billId/pay` takes `lines: [{ lineId, qty }]` besides `tipCents`. **Note** takes the same `lines`, so a group that pays later can be noted for its pieces while the others pay or are noted too, in any order.

## Moving and joining

**Move** (next to **Pay**) is for guests who change tables or join another group. A sheet picks the
table; a question follows. A free table gets the whole bill. A table with an open bill gets the lines
of this one, and the old bill is closed as `merged` (no revenue, no receipt). The waiter lands on the
bill of the new table, and the unsent items of this phone go along. **Move** also works for unsent items alone (no bill yet): they go to the other table's
unsent items; nothing is sent to the server. A join cannot be undone; **Pay
only some items** is how a group leaves a joined bill again.

**Move only some items** in the sheet shows the sent rows and the unsent items with − and +. The chosen
pieces become a new open bill on a free table, or are added to the open bill of the table; the rest
stays on the old bill, and the waiter stays on it. Unsent items can be moved in part too.

API: `POST /api/orders/bills/:billId/move` `{ tableId, lines? }` → `{ bill: { id, tableId }, joined,
rest }`; guard `orders.bill.moving` (with `lineIds`), event `orders.bill.moved`.

## Noting instead of paying

**Note**, next to **Pay**, is for somebody who pays later (a club, a regular guest). A field asks
**Who pays?**; **Save note** closes the bill under that name. The table is free and a receipt is
printed as when paying, with the name on it. The amount is no revenue yet and counts for nobody.

Admins see these bills on the admin home page under **Noted bills** (`/admin/noted`) and press
**Mark as paid** when the money is in. From then on the amount is revenue of that day, for no
waiter.

## Without a connection

An order that gets no answer stays pending and is sent again with the same id, so it is never stored
twice. With the `pwa` module it waits in the offline queue and goes out by itself once the connection
is back; the bill says so, and a refusal that comes back later (for example sold out) is shown on the
bill with the lines kept. Without `pwa` the waiter taps "Send again".

## For other modules: `orders@1`

The module provides `orders@1` (`OrdersProvider` in `@mcrs/shared`). `listPaidBills({ from, to })`
gives the bills paid in that time (from inclusive, to exclusive), oldest first, with the table's label
(null for a removed table), the total, and every line with who sent it (`sentBy`) and when (`sentAt`).
Reports use it instead of reading the orders collections.

`cancelLines({ lineIds, qty, reason, userId }, record?)` cancels pieces of sent lines of an open bill
(spec 13.7): guards `orders.order.cancelling` first, then the newest pieces go first (a line at 0 is
removed), `record` writes an audit log in the same transaction, and after the commit
`orders.order.cancelled` is announced. The orders module has no cancel route itself: without the
`cancellations` module sent lines stay read-only.

The bill view gives every sent row the slot `bill.line.actions` with a `BillLineContext` (`BILL_LINE`):
the ids of all stored lines behind the row, the item, name, quantity, price and note.

## Closing the till

When the module `till` closes the till, `orders` takes part with a guard on `till.closing`: while bills
are open it refuses (409 `orders.openBills` with the number of open bills and their tables), unless
the admin closes anyway. Then the open bills stay open and count in the next period once they are
paid. Without the till module nothing changes.

## Tests

`server/*.test.ts` test the API with the in-memory storage. `server/hammer.test.ts` sends many
requests at once, against the in-memory storage and against SQLite on a real file: the same order id
many times, rollbacks among successful orders, many waiters at one table, the last piece of a stock,
and paying while orders arrive.

## Data

- `orders_bills`: `tableId`, `status` (`open` or `paid`), `paidAt`, `paidBy`, `tipCents`. One open bill per
  table.
- `orders_orders`: `billId`, `sentBy` (user id). The id is chosen by the client: 1 to 64 letters,
  digits, `-` and `_` (a UUID); any other id is 400 `orders.invalidOrder`.
- `orders_lines`: `orderId`, `billId`, `itemId`, snapshot `name` and `priceCents`, `qty`, `note`,
  `position` (place in the bill; the bill view sorts by it). New lines come after the highest place
  of the bill, also after lines a cancellation removed, so no place is given twice.

## API

| Request                                  | Access            | Answer                                                                                        |
| ---------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------- |
| `GET /api/orders/tables`                 | `waiter`, `admin` | `{ tables }`: `{ id, label, openBillId }`                                                     |
| `GET /api/orders/bills/:tableId`         | `waiter`, `admin` | `{ table, bill }`: the open bill and its sent lines, or `bill: null`                          |
| `POST /api/orders/bills/:tableId/orders` | `waiter`, `admin` | 201 `{ order }` (200 for an identical repeat); body `{ id, lines: [{ itemId, qty, note? }] }` |
| `POST /api/orders/bills/:billId/note`    | `waiter`, `admin` | `{ bill }` (`NotedBill`); body `{ name }`                                                     |
| `GET /api/orders/noted`                  | `admin`           | `{ bills }`: noted and not paid yet                                                           |
| `POST /api/orders/noted/:billId/settle`  | `admin`           | `{ bill }`: `{ id, totalCents, paidAt }`                                                      |
| `POST /api/orders/bills/:billId/pay`     | `waiter`, `admin` | body `{ tipCents? }`; `{ bill }`: `{ id, tableId, totalCents, paidAt, paidBy, tipCents? }`    |

`tables` holds only active tables, in the order of `tables@1`. `openBillId` is null when the table
has no open bill.

## Features an admin can switch off

`orders.move` (Move, also in part), `orders.payPart` and `orders.notePart` (the choice of items when
paying or noting), `orders.clearAll`, `orders.unsentMarker`, `orders.payAmounts`, `orders.note` and
`orders.lineNotes`. All are on by default. When an admin switches one off in the settings (spec 11.7)
it is gone from the app and the server refuses it (403 `features.off`); paying the whole bill always
works.

- `orders.payAmounts`: the pay panel has only the total and **Paid**; the server stores no tip.
- `orders.note`: no **Note**, also not for a whole bill. Noted bills stay on the admin page.
- `orders.lineNotes`: no note button on new lines. Only the app hides it, so an order that waits on a
  phone is never refused; notes that exist are still shown.

## Discount lines

A discount (module `discounts`, spec 13.11) is a line with a negative price (`kind: 'discount'`,
`reason`, and for a discount on a row `forLineIds`), so the total is still the sum of all lines.
`orders@1` has `addDiscount` and `removeDiscount`. A discount on a row goes along with its pieces when
a part is paid, noted or moved (`discountShare` in `@mcrs/shared`); one on the whole bill is a row of
its own in the choice of items. When pieces are cancelled, a discount on them shrinks to what is
left.
