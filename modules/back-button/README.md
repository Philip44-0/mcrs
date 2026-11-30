# back-button

The visible back button in the top bar (spec 11.3), in the slot `shell.topbar.left`. Client only;
without this module the browser's own back button works just the same.

- When a page of the app lies behind the current one, the button goes back in the browser's history:
  the bill returns to the sub-category the waiter came from.
- After a direct open or a reload it does not leave the app but goes to the page's parent: the
  route's `data.parent`, with `:name` filled in from the address, else the home page of the area.
- It is not shown on `/`, `/login`, `/admin`, `/waiter` and `/display`.

Modules declare the parent of a page in their routes:

```ts
{ area: 'waiter', path: 't/:tableId/bill', loadComponent: ..., data: { parent: '/waiter/t/:tableId' } }
```
