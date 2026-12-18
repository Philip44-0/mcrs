# discounts

A percent or an amount off some pieces of a row or off the whole bill, with a reason (spec 13.11). It
needs `storage@1`, `auth@1`, `orders@1` and `dialog@1`; `settings@1` and `features@1` are optional.

## For waiters and admins

- **Discount** on a sent row asks how many pieces, Percent or Amount, the number and why (quick
  reasons as buttons, or free text). **Discount on the bill** takes it off what the bill comes to now.
- A discount shows as a line with a minus. **Remove** takes it back while the bill is open.
- The receipt prints it as its own line. The reports show the revenue after discounts, and the discounts
  apart, per reason. The till closing shows how many were given.
- When part of a bill is paid, noted or moved, the discount on a row goes along with its pieces.
- Cancelling pieces makes a discount on them smaller if it would be more than what is left.

## Admin: `/admin/discounts`

Rules: whether waiters may give discounts, the most percent for waiters (empty: no limit; admins have
none), and whether only the quick reasons are accepted. The quick reasons can be added, renamed, moved
and removed. Below is the log: what was given, removed or made smaller, and by whom. The feature
`discounts.use` (settings, "Features") switches the module off for everybody.

## API

`POST /api/discounts`, `DELETE /api/discounts/:id`, `GET /api/discounts/config`,
`GET /api/discounts/log` (admin). Errors: `discounts.notAllowed`, `discounts.reasonNotAllowed`,
`discounts.invalidPeriod`, and from `orders`: `orders.discountInvalid`, `orders.discountTooMany`,
`orders.discountTooHigh`, `orders.discountNotFound`, `orders.billPaid`, `orders.lineNotFound`.

## Data

`discounts_log` (never changed). The discounts themselves are lines of the bill in `orders_lines`.
Settings: `waitersMayGive`, `maxWaiterPercent`, `onlyQuickReasons`, `quickReasons`.
