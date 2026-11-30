# daily-special

The example module of the [module author's handbook](../../docs/module-authors.md): admins set
today's special (a dish and its price) in the settings, and waiters see it on their home page. It is
not installed by default; add it to `mcrs.config.json` to try it:

```json
{ "id": "daily-special", "path": "modules/daily-special" }
```

## What it shows

- **Server:** `GET /api/daily-special/today` (logged-in users) answers `{ special: { dish,
priceCents } }`, or `{ special: null }` while no dish is set. The values are the module's global
  settings, checked against `configSchema` in `module.json`.
- **Client:** a card in the slot `area.menu.waiter` (hidden without a special or when it cannot be
  loaded), and a settings section "Daily special" for admins.
- English and German texts; styles only through the design tokens.
- Tests for both parts: `server/daily-special.test.ts`, `client/daily-special.spec.ts`.
