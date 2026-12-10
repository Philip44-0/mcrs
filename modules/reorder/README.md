# reorder

Moves entries of the admin lists (catalog and tables) and of the admin home page one place earlier or later (spec 11.2). Client
only; without it the lists keep their stored order.

- Two buttons in the slot `list.row.controls` of every row: ◀ one place earlier, ▶ one place later
  (the lists are grids read left to right; in the single column of the admin home page they are ▲ and ▼,
  `ListRow.vertical`). Disabled at the ends and while a move is being saved.
- The buttons call `move()` of the row (`LIST_ROW` from `@mcrs/core-client`). The list's own module
  saves the new order through its reorder endpoint, and its live update (`catalog.changed`,
  `tables.changed`) shows the new order to waiters at once.
- A grip (⠿) on every device, at the right end after the arrows: drag the tile by it to its new place, with a mouse, a pen or a finger.
  The grip has `touch-action: none`, so dragging it does not scroll the page. The module uses the
  Angular CDK (`createDropListRef`, `createDragRef`) on the elements around its slot: the element
  around the slot is the row, its parent the list. A drop saves the whole new order in one request.
  The buttons are always there too, also for the keyboard.
