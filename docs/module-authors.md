# Writing a module

Everything in MCRS beyond the core is a module: the menu, the bills, the printer. This handbook shows
how to write one, test it and share it. It builds a small real module step by step: the
**daily special**. Admins set a dish and its price; waiters see it on their home page. The finished
module is in [`modules/daily-special`](../modules/daily-special); it is not installed by default.

The full rules are in the [specification](specification.md) (sections 5 to 11); this handbook links to
them where it goes into detail.

## How a module fits in

- A module is a folder with a `module.json` and up to two parts: `server/` (Node, Express routes,
  data) and `client/` (Angular components, routes, slot contributions).
- `mcrs.config.json` lists the installed modules. The server loads exactly those, and the client is
  built from exactly the same list.
- Modules never import each other. They meet through **contracts** (capabilities such as
  `catalog@1`), **events and hooks** on the server, and **slots** in the client. That is what makes
  every module removable; `npm run test:removal` checks it.

## 1. The manifest: `module.json`

```json
{
  "id": "daily-special",
  "name": "Daily special",
  "version": "1.0.0",
  "mcrs": "^1.0.0",
  "parts": ["server", "client"],
  "requires": ["auth@1", "settings@1"],
  "configSchema": {
    "type": "object",
    "properties": {
      "dish": { "type": "string", "maxLength": 80, "default": "" },
      "priceCents": { "type": "integer", "minimum": 0, "maximum": 1000000, "default": 0 }
    },
    "additionalProperties": false
  }
}
```

- `id`: lowercase letters, digits and hyphens. It is your namespace: routes live under
  `/api/<id>/`, collections are called `<id>_…`, events and translation keys start with `<id>.`.
- `requires` lists **capabilities, never module ids**. Anything that provides `settings@1` will do.
  What you only use if it is there goes into `optional` (for example `live@1`).
- `provides` lists what you offer others (`"orders@1"`; for several providers of one capability
  `{ "name": "output.target@1", "multi": true }`). A module provides each capability once; to offer
  a changing number of things (one output target per printer), provide a list such as
  `output.targets@1`.
- `configSchema` (JSON Schema) checks your settings: the block in `mcrs.config.json` at start, and
  what admins save on the settings page. Defaults come from it.
- `schemaVersion` and `exportable` take part in import and export (spec 15).

All fields: [spec 5](specification.md#5-module-manifest-modulejson). The server refuses to start with
a readable message when something does not fit, for example
`needs "catalog@1", but no installed module provides it`.

## 2. The server part: `server/index.ts`

```ts
import type { ServerModule } from '@mcrs/core-server';
import type { SettingsProvider } from '@mcrs/shared';

const dailySpecial: ServerModule = {
  register(context) {
    // Listed in `requires`, so it is guaranteed to be there.
    const settings = context.capabilities.get<SettingsProvider>('settings@1');

    context.routes.add({
      method: 'GET',
      path: '/today', // GET /api/daily-special/today
      access: 'authenticated',
      handler: async (_request, response) => {
        const values = (await settings.get(context.id)) ?? {};
        const dish = typeof values['dish'] === 'string' ? values['dish'].trim() : '';
        const priceCents = typeof values['priceCents'] === 'number' ? values['priceCents'] : 0;
        response.json({ special: dish === '' ? null : { dish, priceCents } });
      },
    });
  },
};

export default dailySpecial;
```

What the context gives you ([spec 6.2](specification.md#62-server-modules-lifecycle-and-shutdown)):

| `context.`     | For                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| `routes.add`   | Routes under `/api/<id>/`. `access` is mandatory: `'public'`, `'authenticated'` or `{ roles: [...] }` |
| `capabilities` | `get` (required), `tryGet` (optional), `getAll` (multi), `provide` (only in `register`)               |
| `events`       | `on`, `emit` (only `<id>.…` names), `outbox()` for events after a transaction                         |
| `hooks`        | `guard`, `filter` (any name), `runGuards`, `applyFilters` (only `<id>.…` names)                       |
| `config`       | Your block from `mcrs.config.json`, validated, with defaults                                          |
| `log`          | Lines start with `[<id>]`                                                                             |
| `dataDir`      | The data folder, for files of your own                                                                |

- `register` declares everything (routes, hooks, listeners, collections, capabilities); `start` and
  `stop` are optional, for work that needs every module registered, or cleanup.
- Errors: throw `new ApiError(status, 'daily-special.someCode', 'message')` from `@mcrs/shared`; the
  client gets `{ error: { code, message, details } }`. CSRF protection, the access check and the
  error format are done for you.

### Keeping data

Ask for `storage@1` and define collections in `register`:

```ts
const storage = context.capabilities.get<StorageProvider>('storage@1');
await storage.defineCollection({
  name: 'daily-special_history', // always <id>_…
  schemaVersion: 1,
  fields: { dish: 'string', priceCents: 'number', servedOn: 'datetime' },
});
const history = storage.collection('daily-special_history');
```

Records get `id`, `createdAt`, `updatedAt`, `rev`; `remove` is a soft delete; `transaction(tx => …)`
keeps several writes together. Your `storage@1` only takes your own collections: another module's
name (`orders_bills`) throws `StorageError('invalid-collection')`; reach other modules' data through
their capabilities. The full contract: [spec 7, storage@1](specification.md#7-capabilities-and-contracts).

### Contracts: using and offering capabilities

A capability is a TypeScript interface in `packages/shared` plus a name with its major version
(`catalog@1`). Using one: list it in `requires` or `optional`, then `capabilities.get` / `tryGet`.
Offering one: list it in `provides`, then call `capabilities.provide('my-thing@1', implementation)` in
`register`. A breaking change of a contract means a new major version (`my-thing@2`), so old and new
modules can live side by side. The capabilities of the system:
[spec 7](specification.md#7-capabilities-and-contracts).

### Events and hooks

Events say what happened; hooks let you take part in what another module does
([spec 8](specification.md#8-events-and-hooks)).

```ts
// React after an order was stored (events are delivered after the commit, errors are only logged).
context.events.on('orders.order.sent', async (order) => {
  context.log.info(`order for table ${order.tableId}`);
});

// Take part in sending: inside its transaction, and able to refuse it.
context.hooks.guard('orders.order.sending', async (order, tx) => {
  if (tooLate()) throw new Reject('daily-special.kitchenClosed');
});

// Change what others show (synchronous): stock marks sold-out items this way.
context.hooks.filter('catalog.items.list', (items) => items);
```

- Listen to any event and hook into any guard or filter; emit and run only your own (`<id>.…`).
- A guard's `Reject` rolls the whole action back, and its code reaches the waiter's screen.
- Emitting inside a transaction: collect with `context.events.outbox()` and `flush()` after the
  commit, so nothing is announced for a rolled-back action.
- Live updates to phones: with `optional: ["live@1"]`,
  `live.publish('daily-special.changed', payload, { roles: ['waiter'] })`; the client listens with
  `LiveService.changes('daily-special.changed')`.

## 3. The client part: `client/index.ts`

```ts
import { provideSettingsSection, provideTranslations, type ClientModule } from '@mcrs/core-client';
import { SpecialCard } from './special-card';
import { SpecialSettings } from './special-settings';
import en from '../i18n/en.json';

const dailySpecial: ClientModule = {
  id: 'daily-special',
  slots: [{ slot: 'area.menu.waiter', component: SpecialCard, order: 1 }],
  providers: [
    provideTranslations(en),
    provideSettingsSection({
      id: 'daily-special.settings',
      titleKey: 'daily-special.title',
      scope: 'global', // stored on the server; 'user' follows the person to every phone; 'device' for this phone only
      roles: ['admin'],
      component: SpecialSettings,
    }),
  ],
};

export default dailySpecial;
```

A `ClientModule` ([spec 11.1](specification.md#111-module-registration)) can bring:

- **`routes`**: pages in an area: `public` (`/…`), `admin` (`/admin/…`), `waiter` (`/waiter/…`),
  `display` (`/display/…`), each with `loadComponent` so it is loaded on demand.
- **`slots`**: components for places in other modules' pages. The ones there are
  ([spec 11.2](specification.md#112-shell-and-slots)): `shell.topbar.left/right`, `shell.bottom`,
  `area.menu.admin`, `area.menu.waiter`, `list.row.controls`, `catalog.item.form.field`,
  `bill.line.actions`, `bill.footer.actions`. Some give your component context through injection, for
  example `BILL_CONTEXT`, `BILL_LINE` or `LIST_ROW`.
- **`providers`**: translations, settings sections, feature switches (`provideFeature({ id: 'daily-special.card', titleKey, defaultOn: true })`, then `inject(FeatureFlags).on('daily-special.card')`; a server route calls `features?.require(...)` with `optional: ["features@1"]`, [spec 11.7](specification.md#117-feature-switches)), services, HTTP interceptors.
- **`styles`**: CSS for the whole page, scoped with `[data-mcrs-module="<id>"]`.

The card itself is a normal standalone Angular component
([`special-card.ts`](../modules/daily-special/client/special-card.ts)): it calls
`GET /api/daily-special/today` and shows nothing when there is no special, or when the request fails,
so a broken extra never gets in the way of ordering. The settings section
([`special-settings.ts`](../modules/daily-special/client/special-settings.ts)) reads and saves through
`GlobalSettings` from `@mcrs/core-client`; the server checks the values against the `configSchema`.

Contracts the core offers the client: `TranslateService` and the `t` pipe, `GlobalSettings` and
`DeviceSettings`, `DIALOG_SERVICE` (with the `dialogs` module), `LiveService`, `REQUEST_QUEUE` (with
`pwa`), `ORDER_DRAFT` (with `orders`). Inject them from `@mcrs/core-client`; an optional one with
`inject(TOKEN, { optional: true })`.

## 4. Translations: `i18n/<language>.json`

```json
{
  "daily-special.title": "Daily special",
  "daily-special.today": "Today's special"
}
```

Keys start with your id. English (`en.json`) is imported in `client/index.ts` and built in; other
languages are files next to it (`de.json`) and are loaded when chosen. `npm run check:i18n` fails when
a language misses a key. Placeholders: `"Table {label}"` with `{{ 'orders.table' | t: { label: table.label } }}`.
Details: [docs/translating.md](translating.md).

## 5. Styles

Use the design tokens, never fixed colours or sizes: `var(--mcrs-color-accent)`,
`var(--mcrs-space-3)`, `var(--mcrs-radius)`, and at least `var(--mcrs-tap-target)` for anything a
finger hits. Then light, dark and later themes work without a change. Lay out for a 375 px phone
first. Component styles are encapsulated by Angular; page-wide CSS goes into `styles` of the
`ClientModule`, scoped with `[data-mcrs-module="<id>"]`. Details: [docs/styling.md](styling.md).

## 6. Install and run it

1. Add it to `mcrs.config.json`:

   ```json
   { "id": "daily-special", "path": "modules/daily-special" }
   ```

2. A module inside `modules/` is an npm workspace: run `npm install` once, so its `package.json` is
   linked.
3. Development: `npm run dev:server` and `npm run dev:client` (the client is rebuilt from the config,
   the server restarts on changes). Production: `npm run build`, `npm start`.
4. In the app: Settings › Daily special (as admin), then the waiter's home page shows the card.

Taking it out again is the same in reverse: remove the line, build, restart. Nothing else may break;
see the next section.

## 7. Test it

- **Server:** start your module alone on a real HTTP server, with stand-ins for what it needs:
  `createHttpApp` from `@mcrs/core-server`, a fake `AuthProvider` that reads the user from a test
  header, and `createMemoryStorage()` from `@mcrs/shared/conformance` for data. Example:
  [`server/daily-special.test.ts`](../modules/daily-special/server/daily-special.test.ts). Run with
  `npx vitest run` in the module folder, or `npm test` for everything.
- **Client:** `client/*.spec.ts` in `modules/<id>/` run in the Angular test runner of `apps/client`
  (Vitest): `TestBed` with `provideClientModules([yourModule])` and `HttpTestingController`. Example:
  [`client/daily-special.spec.ts`](../modules/daily-special/client/daily-special.spec.ts).
- **Other modules:** tests do not import them either. Play their part with a stand-in: run the
  guards and emit the events they would (`hooks.scoped('orders').runGuards(…)`), or render the slot
  your component goes into with the context they would give it (`BILL_LINE`, `LIST_ROW`).
  `npm run test:removal` refuses such imports, in tests too.
- **Removal:** `npm run test:removal` starts the server without each installed module in turn. Your
  module must not break when another one is missing (use `tryGet` for what is `optional`), and the
  system must keep working without yours.
- **Replacing a core contract:** a new storage module (for example on PostgreSQL) has to pass the
  same **conformance suite** as the built-in one: `runStorageConformance(factory)` from
  `@mcrs/shared/conformance` ([its README](../packages/shared/conformance/README.md)). A module that
  passes is a valid drop-in.

Before a pull request: `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run build`,
`npm test` (see [CONTRIBUTING](CONTRIBUTING.md)).

## 8. Share it

There are three ways to give a module to others ([spec 4.1](specification.md#41-module-sources)):

- **A folder.** The simplest: copy the module folder anywhere and point to it,
  `{ "id": "daily-special", "path": "../my-modules/daily-special" }` (relative to
  `mcrs.config.json`). This is how all modules of this repository are installed.
- **An npm package**, installed from a tarball (`npm pack`, then `npm install ./daily-special-1.0.0.tgz`)
  or a git URL, and listed as `{ "id": "daily-special", "package": "mcrs-module-daily-special" }`.
  `module.json` sits in the package root. The package ships the server part compiled to JavaScript,
  the client part built as an Angular library (`ng-packagr`), and lists `@mcrs/shared` and the
  `@angular/*` packages as `peerDependencies`, so only one copy of each ends up in the app.
- **A registry**: the same package, published to npm or a private registry (GitHub Packages,
  Verdaccio) and installed with `npm install mcrs-module-daily-special`.

The folder way is what MCRS itself uses and tests. The package way follows the same loader rules but
is not yet exercised by the repository's tests; please report what you run into.

The fingerprint depends only on `id` and `version` in `module.json`: bump the version with every
change, so phones with an older app see the "does not match the server" screen instead of running
old code against a new server.

> **Trust warning.** A module's server part runs with the full rights of the MCRS server process: it
> can read and change the whole database, including password hashes, and every file the server can
> reach. Its client part runs in the browser of every user. Install modules only from people and
> sources you trust, and read the code of a module before you install it.
