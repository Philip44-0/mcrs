# back-button

The visible back button in the top bar (spec 11.3), in the slot `shell.topbar.left`. Client only;
without this module the browser's own back button works just the same.

- It goes **one level up**, to the page's parent: the route's `data.parent`, with `:name` filled in
  from the address, else the home page of the area. For example a sub-category → its category → the
  table's menu → the table list. Where you came from does not matter, so after a jump (such as
  "Menu" in the path bar) it never leads back into the page you left.
- Pages with `data.back: 'history'` go back in the browser's history instead, while a page of the
  app lies behind: the bill returns to the menu page the waiter came from. Pages without a parent
  (such as `/settings`) do the same.
- It never leaves the app, and it is not shown on `/`, `/login`, `/admin`, `/waiter` and `/display`.
- The browser's own back button (and Android's back gesture) still goes back in the history.

Modules declare the parent of a page in their routes:

```ts
{ area: 'waiter', path: 't/:tableId/c/:categoryId', loadComponent: ..., data: { parent: '/waiter/t/:tableId' } }
{ area: 'waiter', path: 't/:tableId/bill', loadComponent: ..., data: { parent: '/waiter/t/:tableId', back: 'history' } }
```
