# reorder

Moves entries of the admin lists (catalog and tables) one place earlier or later (spec 11.2). Client
only; without it the lists keep their stored order.

- Two buttons in the slot `list.row.controls` of every row: ◀ one place earlier, ▶ one place later
  (the lists are grids read left to right). Disabled at the ends and while a move is being saved.
- The buttons call `move()` of the row (`LIST_ROW` from `@mcrs/core-client`). The list's own module
  saves the new order through its reorder endpoint, and its live update (`catalog.changed`,
  `tables.changed`) shows the new order to waiters at once.
- Drag and drop on the desktop follows in #65.
