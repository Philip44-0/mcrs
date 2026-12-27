# MCRS – Modular Cash Register System: Specification

**Status:** Draft 0.116 · **Repository:** https://github.com/Philip44-0/mcrs · **License:** GPL-2.0

A modular cash register / order system for clubs, voluntary fire brigades and similar events.
Angular client, Express server, everything except a small skeleton is a replaceable module.

---

## 1. Goals and principles

1. **The skeleton is the only constant.** Everything else (catalog, stock, tables, orders, reports, language, theme, back button, dialogs, printing, …) is a module.
2. **Every module can be removed or rewritten** by someone else, as long as the contracts it provides or requires are respected.
3. **Modules never touch each other's data.** They talk through _contracts_ (direct calls), _events_ (notifications) and _hooks_ (guards and filters).
4. **Each module owns its data model.** There is no global schema.
5. **No hot swapping.** The module list is read at startup and locked. Changing modules means stopping the system, editing the config, restarting (and rebuilding the client).
6. **Mobile first**, but fully usable on desktop.
7. **Secure by default:** every route needs an explicit access rule; unknown means denied.
8. **English is the default language;** all user-visible text goes through a translation key.

### Non-goals (v1)

- Split payments, partial payments, discounts, taxes.
- Fiscal certification. MCRS is **not** a certified fiscal cash register. Check your local regulations before using it for commercial sales.
- Runtime plugin loading on the client (modules are compiled in).

---

## 2. Terminology

| Term                | Meaning                                                                                                                                                                                                                                                              |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Skeleton / core** | Module loader, registry, contracts, event bus, API router, SSE hub, client shell. Not a module.                                                                                                                                                                      |
| **Module**          | A folder with a `module.json` manifest and a server part, a client part, or both.                                                                                                                                                                                    |
| **Capability**      | A named, versioned service a module provides, e.g. `storage@1`, `catalog@1`.                                                                                                                                                                                         |
| **Contract**        | The TypeScript interface behind a capability, defined in `packages/shared`.                                                                                                                                                                                          |
| **Event**           | Fire-and-forget notification: "something happened" (past tense).                                                                                                                                                                                                     |
| **Hook**            | A synchronous extension point. _Guard_: may reject an action. _Filter_: may transform a value.                                                                                                                                                                       |
| **Slot**            | A named place in the Angular UI where modules contribute components.                                                                                                                                                                                                 |
| **Fingerprint**     | SHA-256 over the sorted list of installed `id@version` entries.                                                                                                                                                                                                      |
| **Required module** | Cannot be removed: `auth`, `settings`, one `storage` provider. The server refuses to start without a provider of `storage@1`, `auth@1` and `settings@1` (`REQUIRED_CAPABILITIES`), naming the missing one. `dialogs` cannot go either while `auth` needs `dialog@1`. |

---

## 3. Repository layout

npm workspaces monorepo.

```
mcrs/
├─ mcrs.config.json              # the single source of truth for installed modules
├─ .github/workflows/ci.yml      # CI: lint, format check, build, test
├─ package.json                  # workspaces
├─ apps/
│  ├─ server/                    # entry point: starts core-server with the config
│  └─ client/                    # Angular app (the current scaffold moves here)
├─ packages/
│  ├─ shared/                    # contracts, event/hook payload types, fingerprint util, conformance tests
│  ├─ core-server/               # loader, registry, router, event bus, hooks, SSE, handshake
│  └─ core-client/               # Angular library: shell, slots, tokens, translate abstraction
├─ modules/
│  ├─ storage-sqlite/
│  ├─ auth/
│  ├─ settings/
│  ├─ catalog/
│  ├─ tables/
│  ├─ orders/
│  ├─ stock/
│  └─ …                          # see section 13
├─ tools/
│  └─ gen-client-modules.mjs     # generates the client's module list from mcrs.config.json
└─ docs/
```

Layout of a single module:

```
modules/stock/
├─ module.json                   # manifest (section 5)
├─ server/index.ts               # optional server part
├─ client/index.ts               # optional Angular part: default export ClientModule (standalone components)
├─ i18n/en.json                  # English strings (other languages optional)
├─ styles/                       # module CSS using design tokens
└─ tests/
```

---

## 4. Configuration: `mcrs.config.json`

```json
{
  "port": 3000,
  "dataDir": "./data",
  "currency": "EUR",
  "mismatchPolicy": "block",
  "modules": [
    { "id": "storage-sqlite", "path": "modules/storage-sqlite", "config": { "file": "mcrs.db" } },
    {
      "id": "auth",
      "path": "modules/auth",
      "config": { "secureCookie": "auto", "sessionHours": 12 }
    },
    { "id": "settings", "path": "modules/settings" },
    { "id": "dialogs", "path": "modules/dialogs" },
    { "id": "catalog", "path": "modules/catalog" },
    { "id": "tables", "path": "modules/tables" },
    { "id": "orders", "path": "modules/orders" },
    { "id": "stock", "path": "modules/stock" }
  ]
}
```

- The order in the list does not matter; the loader sorts by dependencies.
- The same file drives both the server and the generated client module list, so both sides always agree on what is installed.
- `config` is validated against the module's `configSchema` (section 5).
- `mismatchPolicy`: `"block"` (default, the client shows the mismatch screen and stops) or `"warn"` (the client shows it dismissably and continues).
- `clientDir` (0.73): the built client, relative to the config file (default `apps/client/dist/client/browser`). When it holds an `index.html`, the server serves it next to the API: its files (with a content hash: cached for a year; the rest `no-cache`) and `index.html` for every other page address (GET, no file extension, accepts HTML), so reloads and bookmarks work. `/api` is never answered from there. Every address may ask for 1000 app files a minute (`express-rate-limit`; more get 429 with `Retry-After`; the API is not counted; behind a reverse proxy all phones share the proxy's address). Without a build the server serves the API only.
- `https` (0.73): `{ "cert": "…", "key": "…" }`, PEM files relative to the config file. With it the server speaks HTTPS on `port`; a file that cannot be read stops the start. Without it plain HTTP. The options for a local network (plain HTTP, mkcert, Caddy, a real domain) are compared in `docs/https.md`.
- Production builds do not inline critical CSS: its loader is an inline script, which the server's content security policy (`script-src 'self'`) blocks, and the full stylesheet would stay at `media="print"`.

### 4.1 Module sources

Each entry in `modules` has an `id` and exactly one source:

| Property  | Meaning                                                                                                                                |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `path`    | A folder, relative to the config file. It may be outside `modules/`, for example `../my-private-modules/printer`.                      |
| `package` | An npm package name, resolved from `node_modules`. It can be installed from the registry, a git URL or a tarball made with `npm pack`. |

```json
{ "id": "printer", "path": "../my-private-modules/printer" }
{ "id": "output-escpos", "package": "mcrs-module-output-escpos", "config": { } }
```

Local and package modules behave identically. The fingerprint depends only on the `id` and `version`
in `module.json`, never on where a module comes from.

How a source is resolved:

- **`path`** is resolved relative to the folder of `mcrs.config.json`. Absolute paths work as well.
- **`package`** is looked up the way Node does it: in the `node_modules` folder next to the config
  file, then in the `node_modules` of each parent folder. Links are followed, so workspace packages
  and packages installed with `npm install <folder>` work. The package names must be valid npm names
  (lowercase, optionally scoped such as `@acme/mcrs-printer`).
- In both cases `module.json` has to be in the root folder of the module.
- If the `package.json` of a package names a different `version` than its `module.json`, a warning
  is shown. The version in `module.json` is the one that counts.
- A package that cannot be found is reported with the command to install it
  (`npm install <name>`).

A module shipped as an npm package:

- contains `module.json` and a **compiled** server part,
- contains the client part built as an Angular library (with `ng-packagr`),
- lists `@mcrs/shared` and the `@angular/*` packages as `peerDependencies`, so that only one copy of
  each exists in the final application.

**Trust warning:** the server part of a module runs with the full rights of the server process. It
can read the whole database, including password hashes. The client part runs in the browser of every
user. Only install modules from sources you trust.

For the Angular client, modules inside the repository are imported through a TypeScript path alias,
and modules from npm are imported by package name. The generated module list (section 11.1) handles
both.

### 4.2 Environment variables

| Variable      | Meaning                                                                                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`        | Overrides `port` from `mcrs.config.json`. Default when neither is set: `3000`.                                                                                               |
| `MCRS_CONFIG` | Path of the config file. Default: the first `mcrs.config.json` in the working folder or a parent folder (server), the one in the repository root (client module list, 11.1). |

During development, variables can be put into `apps/server/.env`, which is not committed (it is
listed in `.gitignore`).

---

## 5. Module manifest: `module.json`

```json
{
  "id": "stock",
  "name": "Stock",
  "version": "1.0.0",
  "mcrs": "^1.0.0",
  "parts": ["server", "client"],
  "provides": ["stock@1", { "name": "export.section@1", "multi": true }],
  "requires": ["storage@1", "auth@1", "catalog@1"],
  "optional": ["live@1", "settings@1"],
  "schemaVersion": 1,
  "exportable": true,
  "configSchema": {
    "type": "object",
    "properties": { "restockOnCancel": { "type": "boolean", "default": true } },
    "additionalProperties": false
  }
}
```

This is `modules/stock/module.json`. Stock needs nothing of `orders`: it takes part in sending through the guard `orders.order.sending` and the events of orders (13.4), which simply never come without it.

| Field             | Required | Description                                                                                                                                                |
| ----------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | yes      | Unique, lowercase, `[a-z0-9-]`. Used as route namespace and data prefix.                                                                                   |
| `name`, `version` | yes      | Display name, semver.                                                                                                                                      |
| `mcrs`            | yes      | Semver range of the skeleton API this module supports.                                                                                                     |
| `parts`           | yes      | Any of `"server"`, `"client"`. A module without `server` is registered manifest-only on the server (so fingerprints still match).                          |
| `provides`        | no       | Capabilities as `name@major`. By default a capability has exactly one provider. Object form `{ "name": "output.target@1", "multi": true }` allows several. |
| `requires`        | no       | Capabilities that must be provided by some installed module.                                                                                               |
| `optional`        | no       | Capabilities used if present.                                                                                                                              |
| `schemaVersion`   | no       | Version of the module's own data format (used for migrations and import/export).                                                                           |
| `exportable`      | no       | Module takes part in JSON import/export.                                                                                                                   |
| `configSchema`    | no       | JSON Schema for the module's `config` block.                                                                                                               |

Rules:

- Dependencies are on **capabilities**, never on module ids. Any module providing `storage@1` satisfies a `storage@1` requirement.
- Contract major versions only change on breaking changes.
- A module may only register routes under `/api/<id>/…` and only create collections prefixed `<id>_`. The core enforces both: a module adds routes through its own view of the route registry (10.1), and it gets its own view of `storage@1` (7.1).

---

## 6. Loader and lifecycle

Startup sequence (server):

1. Read and validate `mcrs.config.json`.
2. Load every `module.json`; check unique ids, semver, `mcrs` range, `configSchema`.
3. Build the capability map. Check that all `requires` are satisfied and that no single-provider capability has two providers.
4. Detect dependency cycles; sort topologically.
5. Compute fingerprints (section 9).
6. **Freeze the registry.** From here on the module list cannot change. Registering a module afterwards throws a `RegistryFrozenError`.
7. For each module in order: `register(ctx)` (declare routes, hooks, event listeners, collections, client settings).
8. Run collection migrations through the storage provider.
9. For each module in order: `start(ctx)`.
10. Open the port; serve the API and the built client.

Shutdown: `stop(ctx)` in reverse order, then close the port.

All problems found in steps 1 to 4 are reported **together** in one readable message, then the process exits with code 1:

```
MCRS cannot start:
  ✖ module "stock" requires "catalog@1" but no installed module provides it
  ✖ module "orders" requires "dialog@1" but no installed module provides it
  ✖ capability "storage@1" is provided twice: storage-sqlite, storage-postgres
```

### 6.1 Dependency rules

- A capability name includes the major version of its contract: `catalog@1` and `catalog@2` are
  different capabilities.
- A capability has exactly one provider, unless **every** provider declares it with
  `"multi": true`.
- Everything in `requires` has to be provided by an installed module; otherwise startup stops.
  `optional` never stops startup.
- Modules are started so that providers come before the modules that need them. This also applies to
  optional dependencies that are present. Modules without a relation keep the order of
  `mcrs.config.json`.
- A cycle among the `requires` is an error and is reported with its path (`a -> b -> a`). An optional
  dependency that would close a cycle is ignored, with a warning.
- A module that requires a capability it provides itself gets a warning, not an error.
- The checks run when every module could be read. All dependency problems are reported together.

### 6.2 Server modules, lifecycle and shutdown

```ts
export interface ServerModule {
  register(context: ModuleContext): void | Promise<void>; // required
  start?(context: ModuleContext): void | Promise<void>;
  stop?(context: ModuleContext): void | Promise<void>;
}

export interface ModuleContext {
  readonly id: string;
  readonly config: Readonly<Record<string, unknown>>; // validated config block, with defaults, read-only
  readonly dataDir: string; // absolute path of the data directory
  readonly log: Logger; // every line starts with [<id>]
  readonly routes: ModuleRoutes; // routes.add({ method, path, access, handler })
  readonly events: ModuleEvents; // listen, emit, outbox
  readonly hooks: ModuleHooks; // guard, filter, runGuards, applyFilters
  readonly modules: readonly InstalledModule[]; // every installed module: { id, manifest, config }, frozen
  readonly capabilities: {
    provide<T>(name: string, implementation: T): void; // only inside register(), only what "provides" declares
    get<T>(name: string): T; // listed in "requires"; throws when there are several providers
    tryGet<T>(name: string): T | undefined; // listed in "requires" or "optional"
    getAll<T>(name: string): T[]; // all providers (for multi capabilities)
  };
}
```

**Entry file.** The server part of a module is the first of these files that exists in the module
folder: `server/index.js`, `server/index.mjs`, `server/index.ts`. Built JavaScript wins over
TypeScript source, and TypeScript needs a runtime that can run it (`tsx` in development). The entry
exports the module as default export, or as named exports `register`, `start` and `stop`.
`register` is required. Modules without a server part (`parts` has no `"server"`) are skipped.

**Order.**

1. Load: every server part is imported. A broken entry is found before any module code runs.
2. `register(context)` in dependency order.
3. The migrations (the storage module's collections), once, after all modules registered.
4. `start(context)` in dependency order.
5. On shutdown: `stop(context)` in the reverse of the start order.

**Capabilities.** A module may only provide what its `module.json` declares, only inside
`register()`, and has to provide everything it declares. It may only ask for capabilities it lists in
`requires` (`get`) or `requires` / `optional` (`tryGet`, `getAll`). A provider is always registered
before the modules that need it, so `get()` works in `register()` as well as in `start()`.
A module without a server part declares the capabilities of its client (`dialog@1`,
`service-worker@1`) in `module.json` only: the planner counts them like every other (one provider,
`requires` satisfied), and the host, which loads no server part of it, does not ask it to provide
them.

**Errors.** An error in any phase aborts the startup. The message names the module and the phase,
for example `module "stock" failed in start(): ...`, the modules that already started are stopped
again in reverse order, and the process exits with code 1.

**Shutdown.** On `SIGINT` (Ctrl+C) or `SIGTERM` the server stops accepting connections and then
stops the modules in reverse start order. A module that takes longer than 10 seconds to stop is
given up on, and an error in one `stop()` does not keep the others from stopping. A second signal
during the shutdown ends the process immediately.

`routes` is the module's view of the route registry (section 10).

---

## 7. Capabilities and contracts

Contracts live in `packages/shared/src` (exported by `@mcrs/shared`; client contracts as Angular tokens in `@mcrs/core-client`). A module provides a contract by calling `ctx.capabilities.provide(name, impl)`.

| Capability                 | Provided by (default) | Purpose                                             |
| -------------------------- | --------------------- | --------------------------------------------------- |
| `storage@1`                | `storage-sqlite`      | Persistence for all modules (required, exactly one) |
| `auth@1`                   | `auth`                | Current user, role checks (required)                |
| `settings@1`               | `settings`            | Global settings on the server (required, see 12.2)  |
| `features@1`               | `settings`            | Feature switches: what an admin allows (optional)   |
| `catalog@1`                | `catalog`             | Categories, items, orderable lookup                 |
| `tables@1`                 | `tables`              | Which tables exist                                  |
| `orders@1`                 | `orders`              | Bills, orders, payment                              |
| `stock@1`                  | `stock`               | Remaining quantities                                |
| `live@1`                   | core                  | Server-Sent Events publishing                       |
| `dialog@1`                 | `dialogs`             | Dialog service on the client                        |
| `service-worker@1`         | `pwa`                 | The client registers a service worker (9, 13.8)     |
| `output.target@1` (multi)  | output drivers        | Printers, displays, …                               |
| `output.targets@1` (multi) | `escpos-printer`      | A changing list of output targets (13.5)            |
| `export.section@1` (multi) | exportable modules    | A module's part of the export file (section 15)     |
| `backup@1`                 | `storage-sqlite`      | A copy of the data, made while MCRS runs (12.3)     |
| `till.figures@1` (multi)   | `reports`             | What a period sold, for the closing report (13.10)  |

### 7.1 Storage contract

The contract is written out, with the exact behaviour of every operation in its comments, in
`packages/shared/src/storage.ts`. It is a small **collection store**, not SQL: no joins and no raw
queries, so that any database can implement it. A module that needs more combines records itself.

```ts
interface StorageProvider {
  defineCollection(definition: CollectionDef): Promise<void>; // records the definition (in register())
  migrate(): Promise<void>; // only the core calls it, before the first start()
  collection<T extends BaseRecord>(name: string): Collection<T>;
  transaction<R>(work: (tx: Tx) => Promise<R>): Promise<R>;
}

interface Collection<T extends BaseRecord> {
  get(id, options?: { includeDeleted?; tx? }): Promise<T | null>;
  list(query?: Query, options?: { tx? }): Promise<T[]>;
  insert(record: NewRecord<T>, options?: { tx? }): Promise<T>;
  update(id, patch: RecordPatch<T>, options?: { ifRev?; tx? }): Promise<T>;
  adjust(id, field, delta, options?: { min?; max?; tx? }): Promise<{ ok: boolean; value: number }>;
  remove(id, options?: { tx? }): Promise<void>; // soft delete
  restore(id, options?: { tx? }): Promise<void>;
  purge(id, options?: { tx? }): Promise<void>; // hard delete
}
```

**Records.** Every record has the base fields `id`, `createdAt`, `updatedAt`, `deletedAt` and `rev`. The
storage sets them; a module cannot declare them or change them. `id` is a UUIDv7 (`createId()` in
`@mcrs/shared` makes one, also in the browser) unless the caller chooses another id (1 to 64 letters,
digits, `-`, `_`). The ids of `createId()` sort by time, and those made in the same millisecond in
the order they were made (a counter in the 12 bits after the version, RFC 9562 method 1), so lists
sorted by a time and then by id keep the order of records made at the same moment. `rev` is 1 when
inserted and goes up by 1 with every change.

**Fields.** The types are `string`, `number`, `boolean`, `datetime` (ISO 8601, UTC) and `json`. Fields
that are not given are stored as null. `json` fields cannot be searched, sorted or used in `unique` and
`indexes`.

**Collections.** A name is `<moduleId>_<name>` (for example `stock_levels`); the part before the first
`_` is the owner, which cannot contain a `_` itself. A module may only define and use its own
collections. `validateCollectionDef` in `@mcrs/shared` checks a definition (names, types, `unique` and
`indexes` that only use declared fields, `schemaVersion`, `migrations`); every storage module uses it.

**Ownership is enforced** (0.83). `capabilities.get('storage@1')` (and `tryGet`, `getAll`) gives every
module its own view of the provider: its `defineCollection` and `collection` refuse a name whose owner
(`ownerOfCollection` in `@mcrs/shared`) is not the module's id, or that has none, with
`StorageError('invalid-collection')`; `transaction`, `migrate` and everything else are the provider's
own, so one transaction can carry the work of several modules (the import, section 15, runs every
module's section in one). The view is the same object on every call. The core (which runs `migrate()`)
and the storage module see the provider itself. Like the scoped routes, events and hooks, the view keeps
modules to their own part; it is not a security boundary (4.1).

**Operations.**

- Operations on a missing or removed record throw `StorageError('not-found')`, except `get()` (returns
  null, or the removed record with `includeDeleted`), `restore()` and `purge()`.
- `insert` throws `duplicate-id`, `unique-violation`, `invalid-field` or `invalid-value`.
- `update` can be given `ifRev`: another revision means `conflict` and nothing changes.
- `adjust` adds to a `number` field in one uninterruptible step and refuses (`ok: false`, nothing
  changed) to cross `min` or `max`. This is how a stock is counted down.
- `remove` only sets `deletedAt`; removed records disappear from `get`, `list` and `unique`. Removing
  a removed record, or restoring an active one, changes nothing. `restore` can fail with
  `unique-violation`.
- `list` takes `where` (equality, `null`, `{ in: [...] }`), `orderBy`, `limit`, `offset` and
  `includeDeleted`. Without `orderBy`, records come back ordered by `createdAt`, then `id`.

**Transactions.** `transaction(work)` keeps all changes made with its `tx` when `work` returns, and
undoes all of them when it throws (the error is thrown on unchanged). Transactions run one after
another. Only operations that are given the `tx` belong to it.

**Migrations.** `defineCollection` records the definition. `migrate()` creates what is missing, adds
fields that a newer version declared, and runs `migrations[N]` (from version N-1 to N, in a
transaction) for every version above the stored one. A fresh collection starts at its `schemaVersion`.
The storage never throws data away on its own.

**Using collections.** A module can get its collections with `collection(name)` in `register()`, but may
only use them from `start()` on, after `migrate()` ran; before that, operations throw
`StorageError('invalid-collection')`. The checks that every storage module needs (ids, writable fields,
value types, queries) are in `@mcrs/shared` (`checkFieldValue`, `checkQuery`, ...), so that all storage
modules give the same errors.

**Details that every storage module has to get the same** (the conformance suite checks them):

- `datetime` values and the timestamps of records are strings in exactly the format of
  `Date.toISOString()` (UTC, with milliseconds), so that they sort and compare as text.
- Empty values (`null`) sort first when ascending and last when descending. In a `unique` group, a
  record with an empty field never conflicts.
- An operation that throws changes nothing, and it does not end the transaction it was part of.
- A call without `tx` that is made while a transaction runs is not part of it, but it may have to wait
  for it to finish. Inside the `work` of a transaction, always pass the `tx`; never wait for a call
  without it, and never start another transaction (it would wait for the one it is in).
- When inserting, fields whose type allows `null` can be left out.

**Errors.** Every storage module throws `StorageError` with one of the codes `not-found`, `conflict`,
`unique-violation`, `duplicate-id`, `invalid-field`, `invalid-value`, `invalid-query` and
`invalid-collection`. Like `Reject`, it is recognised across copies of the package.

### 7.2 Auth contract

```ts
export interface AuthProvider {
  /** The user a request belongs to, or null. May look at the database, so it can be async. */
  user(request: unknown): AuthUser | null | Promise<AuthUser | null>;
  /** Optional: whether this is the (active) user's password, for actions that ask for it again. */
  checkPassword?(userId: string, password: string): Promise<boolean>;
}
export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  roles: string[];
}
```

The route registry (section 10) asks this capability (`auth@1`) who is calling and checks the roles of
a route against `AuthUser.roles`.

Roles are an open set of strings. `admin` and `waiter` are defined by the default auth module; other modules may add their own (for example `display`).

### 7.3 Catalog and orders contracts (excerpt)

```ts
export interface Orderable {
  id: string;
  name: string;
  priceCents: number;
  available: boolean;
  unavailableReason?: 'inactive' | 'sold-out' | string;
  path: string[]; // e.g. ["Drinks", "Soft drinks"]
}

export interface CatalogProvider {
  getOrderable(itemId: string, tx?: Tx): Promise<Orderable | null>;
  listOrderables(subCategoryId: string, request?: unknown): Promise<Orderable[]>; // passes through the filter catalog.items.list
  reorder(parentId: string | null, orderedIds: string[]): Promise<void>;
}

export interface OrdersProvider {
  // from inclusive, to exclusive (ISO 8601); oldest first
  listPaidBills(range: { from: string; to: string }): Promise<PaidBillSummary[]>;
  listNotedBills(range: { from: string; to: string }): Promise<NotedBillSummary[]>; // noted, not paid yet (0.85)
  // 13.7: guards orders.order.cancelling, newest pieces first, record() in the same transaction,
  // then the event orders.order.cancelled
  cancelLines(
    request: CancelRequest,
    record?: (cancelled: OrderCancelled, tx: Tx) => Promise<void>,
  ): Promise<OrderCancelled>;
}
// PaidBillSummary: { id, tableId, tableLabel (null: table removed), totalCents, paidAt, paidBy,
//   lines: BillLine & { sentBy, sentAt } }
```

Orders store a **snapshot** of item name and price on every line, taken through `getOrderable`. Replacing the catalog module therefore never corrupts order history.

The types are in `@mcrs/shared` (`catalog.ts`). `available` is false when the item, its sub-category or its category is deactivated (`unavailableReason: 'inactive'`), or when a filter of `catalog.items.list` says so (stock: `'sold-out'`). `reorder` takes `null` (the top-level categories), a category (its sub-categories) or a sub-category (its items), and `orderedIds` has to list exactly those children.

---

## 8. Events and hooks

```ts
// events: tell others what happened
const stop = ctx.events.on('orders.order.sent', async (order) => {
  /* react */
}); // returns an unsubscribe function
ctx.events.emit('stock.changed', { itemId, quantity });

// hooks: take part in what others do
ctx.hooks.guard(
  'orders.order.sending',
  async (order, tx) => {
    // throw new Reject('stock.soldOut', { itemId }) to abort the whole action
  },
  { priority: 100 },
);
ctx.hooks.filter('catalog.items.list', (items, req) => items.map(markSoldOut));

// the module that owns an action or a filter point runs them
await ctx.hooks.runGuards('orders.order.sending', order, tx);
const visible = ctx.hooks.applyFilters('catalog.items.list', items, req);
```

### Naming and ownership

`<moduleId>.<noun>.<verb>` or `<moduleId>.<verb>`, with lowercase letters, digits and hyphens.
Events use the past tense (`orders.order.sent`), guards the present participle
(`orders.order.sending`), filters describe the data (`catalog.items.list`).

- A module may **listen to** any event and **add** guards and filters for any name.
- A module may only **emit** events and **run** guards and filters whose name starts with its own id.
  `stock` cannot emit `orders.order.sent`. The check happens when the call is made.

### Semantics

| Kind       | Delivery                                                                                                                          | Failure behaviour                                                                                                                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Event**  | In-process and asynchronous: `emit()` returns at once, listeners are called afterwards, all of them, in the order they were added | A listener that throws or rejects is logged (with the module and the event) and ignored. It never affects the sender or the other listeners.                                                                        |
| **Guard**  | Awaited one after the other, in priority order, **inside** the transaction; receives the payload and `tx`                         | A `Reject` aborts the action and is thrown to the code that runs the guards, which rolls back. Any other error also aborts, as a `HookError` that names the module (a broken guard must not let an action through). |
| **Filter** | Synchronous chain, in priority order                                                                                              | A filter that throws is logged and skipped; the value is passed on unchanged. A filter that returns a promise is logged and ignored.                                                                                |

**Priority.** Lower numbers run first, the default is 100, hooks with the same priority run in the
order they were added.

**After the commit.** The bus knows nothing about transactions. Code that emits inside a transaction
collects the events in an _outbox_ and announces them once the transaction committed:

```ts
const outbox = ctx.events.outbox();
await storage.transaction(async (tx) => {
  await ctx.hooks.runGuards('orders.order.sending', order, tx);
  // ... write the order ...
  outbox.emit('orders.order.sent', order);
});
outbox.flush(); // not reached when the transaction failed, so nothing is announced
```

**Shutdown.** Before the modules are stopped, the server waits for listeners that are still running.

### Rejecting an action

```ts
import { Reject } from '@mcrs/shared';
throw new Reject('stock.soldOut', { itemId });
```

The code is what the client sees. `instanceof Reject` does not depend on which copy of
`@mcrs/shared` created the error (a module installed as an npm package may carry its own copy),
because the check looks for a marker (`Symbol.for('mcrs.reject')`) and not for the
class itself.

### Typed payloads

`packages/shared` declares the payloads that are known in three interfaces: `EventPayloads`,
`GuardPayloads` and `FilterValues`. A name that is listed there gets its payload type checked; any
other name is allowed with an `unknown` payload, so modules written by someone else can define their
own events. The shapes in the catalogue are drafts; the module that owns a name defines the final
shape.

### Catalogue v1

| Name                                           | Kind   | Emitted/run by | Typical listeners              |
| ---------------------------------------------- | ------ | -------------- | ------------------------------ |
| `auth.login.succeeded` / `auth.login.failed`   | event  | auth           | audit, live                    |
| `catalog.item.created` / `updated` / `removed` | event  | catalog        | live                           |
| `catalog.items.list`                           | filter | catalog        | stock (marks sold out)         |
| `tables.table.changed`                         | event  | tables         | live                           |
| `auth.user.deleted` (0.103)                    | event  | auth           | settings (personal settings)   |
| `orders.order.sending`                         | guard  | orders         | stock (reserve quantity)       |
| `orders.order.sent`                            | event  | orders         | output, reports, live          |
| `orders.order.cancelling`                      | guard  | orders         | approval rules                 |
| `orders.order.cancelled`                       | event  | orders         | stock (restock), reports, live |
| `orders.bill.paying`                           | guard  | orders         | –                              |
| `orders.bill.paid`                             | event  | orders         | output (receipt), reports      |
| `orders.bill.noted` (0.85)                     | event  | orders         | output (receipt)               |
| `stock.changed`                                | event  | stock          | live                           |
| `settings.values.saving` (0.102)               | guard  | settings       | orders (quick notes)           |
| `till.closing`                                 | guard  | till           | orders (open bills)            |
| `till.closed`                                  | event  | till           | kitchen-display (clears)       |

---

## 9. Fingerprints, handshake and mismatch screen

### Fingerprint

```
lines   = sorted( "<id>@<version>" for each module )      // by id
fp      = sha256( "mcrs-fp1\n" + lines.join("\n") )       // hex
display = first 12 hex characters
```

Details that make the result identical on every machine:

- The lines are sorted by module id, comparing code unit by code unit (not locale-aware). This is
  not the same as sorting the whole lines: `stock-x@1.0.0` would come before `stock@1.0.0`, because
  `-` is smaller than `@`.
- Lines are joined with `\n` without a trailing newline, the text is encoded as UTF-8, and the hash
  is written as lowercase hex. A list without modules hashes only the prefix `mcrs-fp1\n`.
- The algorithm lives in `packages/shared`, including a SHA-256 written in plain TypeScript. Browsers
  only offer `crypto.subtle` on HTTPS or localhost, and a phone on a plain-HTTP local network has
  neither. Server and client therefore run exactly the same code.
- Where a module comes from (folder or package) does not matter, only its `id` and `version`.

Two values are computed from the same config:

- `fingerprint`: all modules.
- `clientFingerprint`: only modules whose `parts` include `"client"`.

Both are shown in the settings module's module overview, and in every export file.

### Handshake

Before the login screen, the client calls the public endpoint `POST /api/_core/handshake` and sends
the modules its build contains:

```json
{ "clientApi": "1", "modules": [{ "id": "catalog", "version": "1.0.0" }] }
```

- `clientApi` is the major version of the skeleton API the client was built for.
- The endpoint is public, so the request is limited: at most 200 modules, an id looks like a module
  id, a version has at most 64 characters (letters, digits, `.`, `+`, `-`), and no id appears twice.
  A request that does not fit is answered with `400 handshake.invalid` and the list of problems.

The answer:

```json
{
  "compatible": false,
  "policy": "block",
  "api": { "server": "1", "client": "1" },
  "server": { "fingerprint": "c01d8e5a3b92…", "clientFingerprint": "9f2c41aa07be…" },
  "client": { "clientFingerprint": "51ab99e0c4d7…" },
  "diff": {
    "missingOnClient": ["stock@1.0.0"],
    "missingOnServer": [],
    "versionMismatch": [{ "id": "orders", "server": "1.1.0", "client": "1.0.0" }]
  },
  "serviceWorker": false
}
```

- Fingerprints are the full 64 characters; the screens show the first 12.
- `serviceWorker` is true when an installed module with a client part provides `service-worker@1` (`SERVICE_WORKER_CAPABILITY` in `@mcrs/shared`; `pwa` declares it, 13.8); `false` makes the client remove a service worker left by an earlier build (kill switch, 13.8). The capability has no contract: declaring it says that the client registers a worker. Before 0.83 the flag looked for the module id `pwa`.
- `compatible` is true when the API versions match and the client has exactly the modules that the
  server expects in the client (same ids, same versions).
- `client.clientFingerprint` is computed by the server from the list it received, so the client does
  not have to compute anything.
- `missingOnClient` and `missingOnServer` list `id@version`; `versionMismatch` lists the modules both
  sides have with different versions. All lists are sorted by id.
- `policy` is `mismatchPolicy` from `mcrs.config.json`.
- **Server-only modules never appear** in the answer, only inside the fingerprint over all modules.

`GET /api/_core/health` (public) also reports `fingerprint` and `clientFingerprint`.

On a mismatch:

- **Server** writes a WARN log with both client fingerprints and the diff. The same mismatch is
  reported once as a warning; repeats (a phone with an old app that reloads) are logged quietly.
- **Client** shows the **mismatch screen** from the core (it must not depend on any module, so it uses
  no dialog service): both fingerprints, the three lists, and a hint (reload and clear the cache, or
  rebuild the client from the current config). With `"block"` the app stops there; with `"warn"` the
  screen can be dismissed.

How the client does it (`@mcrs/core-client`):

- `provideClientModules(clientModules, { versions: clientModuleVersions })` runs the handshake as an
  app initializer, with the generated module list (section 11.1) and `clientApi` = `CLIENT_API`
  (`"1"`, has to match the server's `CORE_API_MAJOR`). The app starts after the answer.
- The shell shows the mismatch screen **instead of** the page of the route. Both client fingerprints
  (server expects, this app has) show their first 12 characters; a different skeleton API is shown as
  well. A **Reload** button reloads the page. With `"block"` nothing else can be reached; with
  `"warn"` **Continue anyway** hides the screen until the next reload.
- If the server cannot be asked (down, an old server), the app is not stopped: the failure is
  logged in the browser console and the login fails on its own.
- The screen uses plain English text until the translation service (11.5) exists.

---

## 10. Server skeleton

The skeleton does the heavy lifting so that modules only declare things:

- Create the Express app, open the port, graceful shutdown.
- Request ids, request logging, security headers, CSRF protection (12.1), JSON bodies with a size limit.
- One error format for everything.
- The route registry with mandatory access rules.
- Serve the built Angular client with SPA fallback, the handshake endpoint (section 9) and the health
  endpoint (`GET /api/_core/health`, public).

### 10.1 Route registry

```ts
ctx.routes.add({
  method: 'POST',                       // GET, POST, PUT, PATCH or DELETE
  path: '/items',                       // becomes /api/catalog/items; "/" is /api/catalog itself
  access: { roles: ['admin'] },         // 'public' | 'authenticated' | { roles: [...] }
  handler: async (req, res) => { ... }, // Express request and response
});
```

- **`access` is required.** A route without a valid access rule (a missing rule, a typo such as
  `"Public"`, an empty list of roles) is refused when it is added. The module fails in `register()`
  and the server does not start. Nothing is public by accident.
- **Enforced on the server.** For every request to a route that is not public, the registry asks the
  `auth@1` capability who is calling. Without a user the answer is `401 auth.required`, without one of
  the roles `403 auth.forbidden`. If there is no auth module, or it fails, the route is not reachable.
  The user is passed on as `res.locals.user`.
- **Namespaced.** Routes live under `/api/<moduleId>/`. The same method and path cannot be registered
  twice, and routes cannot be added once the modules started.
- Paths start with `/` and contain no spaces, `?`, `#`, `..` or `//`.

### 10.2 Error format

Every error the API answers has the same shape:

```json
{
  "error": {
    "code": "stock.soldOut",
    "message": "The action was refused.",
    "details": { "itemId": "..." },
    "requestId": "..."
  }
}
```

| What happened                                                   | Status           | Code                     |
| --------------------------------------------------------------- | ---------------- | ------------------------ |
| A handler throws `new ApiError(status, code, message, details)` | the given status | the given code           |
| A guard refuses an action with `new Reject(code, details)`      | 409              | the code of the `Reject` |
| Not logged in                                                   | 401              | `auth.required`          |
| CSRF token missing or not matching the cookie                   | 403              | `csrf.badToken`          |
| `Origin` header of another website                              | 403              | `csrf.badOrigin`         |
| Logged in, but without the role                                 | 403              | `auth.forbidden`         |
| Unknown endpoint                                                | 404              | `api.notFound`           |
| The body is not valid JSON                                      | 400              | `request.invalidJson`    |
| The body is bigger than the limit                               | 413              | `request.tooLarge`       |
| An encoding the server does not support                         | 415              | `request.unsupported`    |
| Anything else that is wrong with the request                    | 4xx              | `request.invalid`        |
| A bug (any other error)                                         | 500              | `server.internalError`   |

The message and details of a bug are never sent to the client. They are logged with the stack and the
request id, and the client gets a general message with the same request id.

### 10.3 Request ids, logging and security

- **Request id.** Every response has an `X-Request-Id`. An id sent by the client is kept if it is short
  and harmless (letters, digits, `.`, `_`, `-`, at most 64 characters); otherwise a new one is made.
- **Logging.** One line when a request is done: method, path **without the query**, status, time, and
  the request id (and the user id when there is one). 4xx are warnings, 5xx errors. Bodies, cookies
  and headers are never logged.
- **Headers.** `helmet` with its defaults, except `upgrade-insecure-requests` in the content security
  policy: MCRS often runs over plain HTTP on a local network, where that directive would make browsers
  load everything over HTTPS and fail. The content security policy may need adjusting when the
  Angular client is served.
- **Body limit.** JSON bodies up to 100 kB are accepted by default.

### Realtime (SSE)

- `GET /api/_core/events`, authenticated through the session cookie.
- Modules publish with `live.publish(topic, payload, { roles?, userIds? })`.
- Heartbeat comment every 25 s, `Last-Event-ID` resume from a small ring buffer, client auto-reconnect.
- The core provides `live@1` (`LiveProvider` in `@mcrs/shared`, implemented by `LiveHub` in core-server): modules list it in `optional` (or `requires`) and use `tryGet`; the planner counts core capabilities as always there, and a module cannot provide one itself.
- Wire format: every message is one SSE event `id: <epoch>-<seq>` with `data: {"topic": …, "payload": …}` (JSON). The epoch is new for every server start. Topics look like `module.what` (lowercase, dots); `publish` throws otherwise. The stream starts with `retry: 3000`.
- `roles`: only users with one of the roles get the message, also when it is sent again on a resume. The session is checked when the stream is opened.
- `userIds` (0.103, #237): only these users get the message, on every phone they are logged in on, also on a resume; with `roles` too, a user has to fit both. For what belongs to one person (`settings.me.changed`).
- Resume: the last 200 messages are kept. A reconnect sends `Last-Event-ID` (or `?lastEventId=` for a new `EventSource`, which cannot set headers) and gets what it missed. An id from another server start, or one older than the buffer, gets one message with the topic `live.reset` instead: the client has to load its data again.
- Shutdown: the server ends the open streams first, because closing the HTTP server waits for every open connection.
- Client: `LiveService` in `@mcrs/core-client`, started by the shell. It keeps one connection open while somebody is logged in (`CURRENT_USER`) and closes it on logout. `on(topic)` gives the payloads of a topic (an Observable); `changes(...topics)` fires for any of them and for `live.reset` (load the data again); `status` is a signal (`off`, `connecting`, `open`, `retrying`). After an error it closes the connection itself and opens it again after 1 s, 2 s, 4 s, … up to 30 s (±20 %), with `?lastEventId=` of the last event it got; at once when the browser reports `online`. A browser without `EventSource` works without live updates.
- Typical topics: `catalog.changed`, `stock.changed`, `tables.changed`, `orders.sent`.
- Published so far (each module lists `live@1` in `optional` and publishes only when it is there):
  - `catalog.changed` (no payload) after every write request of the catalog that succeeded: categories, items, the switch, deleting and reordering.
  - `tables.changed` (`{ tableId }`, `null` after reordering) after every change of the tables.
  - `stock.changed` (`{ itemId, quantity }`) after a level was set and after an order took from it.
- Open screens: the waiter's category, sub-category and item screens load what they show again on `catalog.changed`, `stock.changed` and `live.reset`; the table selection on `tables.changed`. They load quietly (the old tiles stay until the new ones are there, an error is not shown) and once per burst (150 ms). Without live updates every screen still loads when it is opened.

---

## 11. Client skeleton (Angular)

Standalone components, Signals, lazy-loaded routes, mobile first.

### 11.1 Module registration

```ts
export interface ClientModule {
  id: string;
  routes?: Array<{
    area: 'public' | 'admin' | 'waiter' | 'display';
    path: string;
    loadComponent: () => Promise<unknown>;
    data?: Record<string, unknown>;
  }>;
  slots?: SlotContribution[]; // { slot: 'shell.topbar.right', component, order? }
  providers?: Provider[];
  styles?: string[]; // CSS text, added to the page once
}
```

- `provideClientModules(modules)` (from `@mcrs/core-client`) turns the list into the app's providers: the router with all routes, the slot contributions, the modules' providers, and their styles as `<style data-mcrs-module="<id>">` elements. A module id listed twice is refused.
- A route can have `canActivate` (Angular functional guards) of its own.
- A module can contribute HTTP interceptors with `{ provide: HTTP_INTERCEPTORS, useClass, multi: true }` in `providers`; the app uses `provideHttpClient(withInterceptorsFromDi())`.
- Routes live in four areas: `public` at `/<path>`, `admin` at `/admin/<path>`, `waiter` at `/waiter/<path>` and `display` at `/display/<path>` (wall screens such as the kitchen display). Every route gets `data.module` (the module's id). Two modules with the same route are refused at startup. Unknown addresses go to `/`; while no module provides `/`, the core shows a start page there.

`tools/gen-client-modules.mjs` reads `mcrs.config.json` and generates `apps/client/src/app/modules.generated.ts`, which imports only the installed modules' client parts. Removed modules are not in the bundle at all.

- It runs automatically before the client's `start`, `build`, `watch`, `test`, `test:ci` and `lint` (npm `pre` scripts), and by hand with `npm run gen:modules`. The file is not committed. It is rewritten only when its content changes.
- The client part of a module is `client/index.ts` and exports its `ClientModule` as **default export**.
- Imports: a module in the repository's `modules/<folder>` through the path alias `@mcrs/modules/<folder>` (mapped to `modules/<folder>/client/index.ts` in `apps/client/tsconfig.json`); a `path` outside `modules/` with a relative import of its `client/index.ts`; a `package` as `<package>/client`.
- Modules without `"client"` in `parts` are left out, with a note in the file. A module that cannot be found is left out with a warning (the server refuses to start with it anyway). A module that lists `"client"` but has no `client/index.ts` stops the generator with an error.
- **Boot scripts** (0.83): a module may have `client/boot.js`, a plain script (no imports) for what has to happen before the app is drawn (the theme, 11.4). The generator joins those of the installed client modules, in config order, into `apps/client/src/public.generated/boot.js` (served as `/boot.js`, which `index.html` loads in `<head>`; the service worker keeps it with the app). Each runs in a function of its own and inside `try`, so one that fails neither stops the others nor leaves names behind; one that is not a valid script stops the generator. Without any, the file only has its comment, so the page never asks for a missing file. The core itself ships no module's script.
- The file also exports `clientModuleVersions` (`id` and `version` of every module with a client part), which the client sends in the handshake (section 9).
- `MCRS_CONFIG` or `--config <file>` selects another config, `--out <file>` another output file.

### 11.2 Shell and slots

The shell (`<mcrs-shell>`) provides a top bar, a router outlet, the mismatch screen and the slot outlets. The name in the top bar, drawn as the MCRS logo (`mcrs-logo`: the mark, a register with its receipt and four modules, with "MCRS" beside it in the text colour, and the accessible name "MCRS"; the tab icon `favicon.svg` is the same square mark without the name, the icons of the installed app are the square logo `logo-square.svg`), (0.78) is a link to the start page of the current area, or of the last area visited (on `/settings`, for example): the start pages come from `AREA_START` (the auth module provides the same ones as after login: `/admin`, `/waiter/tables`, `/display`), otherwise `/<area>`; before any area, `/`. Slots are Angular injection tokens with multi providers (`slotToken(name)`; the same name always gives the same token). `<mcrs-slot name="...">` shows the contributions of a slot sorted by `order` (default 100; equal numbers keep the module order) and nothing when no installed module contributes. The top bar is sticky, at least `--mcrs-tap-target` high and respects the safe-area insets.

| Slot                                            | Typical contributors                                           |
| ----------------------------------------------- | -------------------------------------------------------------- |
| `shell.topbar.left`                             | `back-button`                                                  |
| `shell.topbar.right`                            | `settings` (cog)                                               |
| `shell.bottom`                                  | `orders` (bill bar)                                            |
| `settings.section` (12.2)                       | `theme`, `i18n`, `settings` (module overview), `output`, `pwa` |
| `area.menu.admin` / `area.menu.waiter`          | `catalog`, `tables`, `reports`, …                              |
| `list.row.controls`                             | `reorder` (up/down buttons, drag handle)                       |
| `catalog.item.form.field` (`FORM_FIELD_HOST`)   | `stock` (quantity field, "also uses")                          |
| `catalog.choice.form.field` (`FORM_FIELD_HOST`) | `stock` ("also uses")                                          |
| `bill.line.actions`                             | `cancellations`                                                |
| `bill.footer.actions`                           | `orders` (send, pay), `output` (reprint)                       |
| `till.closing.figures` (0.81)                   | `cancellations` (pieces and value of the period)               |
| `till.closing.links` (0.83)                     | `reports`, `cancellations` (links to the period)               |

`till.closing.figures` and `till.closing.links` are on every closing of the page `/admin/till` (13.10). Each closing passes its own injector (`tillClosingInjector()`, one for both slots), so a contributed component injects `TILL_CLOSING` (the `TillClosing`, with its period and `figures`). The links slot is a row of its own below the figures, hidden while empty. The till knows no module that fills them.

`list.row.controls` is on every row of an admin list (catalog, tables) and on every entry of the admin home page (`<mcrs-slot sortable="admin">`, below). Each row passes its own injector (`<mcrs-slot [injector]>`, `listRowInjector()`), so a contributed component injects `LIST_ROW`: the entry's `id`, its `index` (from 0), the list's `count` and `move(toIndex)`, which moves the entry, saves the new order of that list through the module's `reorder` endpoint and shows it. Without a contributing module the slot stays empty and the list keeps its stored order.

- In the tiles of the catalog and tables lists the slot is a row of its own between the entry and its actions (hidden while empty): a phone tile has no room for more buttons next to the switch, Edit and Delete.
- The `reorder` module (client only) puts two buttons there: one place earlier (◀) and one place later (▶), because the lists are grids read left to right. In a single column (`ListRow.vertical`, the admin home page) they are ▲ and ▼. Their labels say the position ("Move one place later (now 2 of 3)"). They are disabled at the ends and while a move is being saved. The order is saved by the list's own module (the reorder endpoints of catalog and tables), whose live update shows it to waiters at once.
- The module adds a grip (⠿) after the buttons (at the right end, under the thumb) on every device, and the whole tile can be dragged by it to its new place, with a mouse, a pen or a finger (the grip has `touch-action: none`, so dragging it does not scroll the page; the rest of the tile scrolls as usual) (Angular CDK drag and drop, mixed orientation for the tile grid). The lists belong to other modules, so the module connects them itself: the element around the `list.row.controls` slot is the row, its parent the list (`createDropListRef` / `createDragRef`). A drop calls `move(newIndex)` once, so the whole new order is saved in one request. The buttons stay everywhere, also for the keyboard.

`bill.footer.actions` is below the bill view's Send button. The bill view provides `BILL_CONTEXT` (core-client) to it: `tableId`, `tableLabel`, `billId` (null without an open bill), `sentCents`, `sentLines` (the stored lines, one per order), `newCount`, `pending` (signals) and `reload()`. The orders module puts Pay there (order 10).

**Password fields** (0.84): every one sits in `<mcrs-password-input>` (`PasswordInput`, core-client), which adds an eye button on the right inside the field. The password is visible only while the button is held down (finger, mouse, Space or Enter). The input stays the caller's own (form binding, autocomplete, styles). A test in `tools/` refuses a password field without it.

### 11.3 Routes and back navigation

State is part of the URL, so the browser's own back button always works and a refresh keeps your place.

```
/login
/admin/<module>/…                       e.g. /admin/catalog, /admin/catalog/:categoryId, /admin/tables
/waiter/tables
/waiter/t/:tableId/c/:categoryId/s/:subId
/waiter/t/:tableId/bill
```

- `/admin`, `/waiter` and `/display` each have a home page (unless a module provides one) that shows the entries of `area.menu.admin` or `area.menu.waiter`, or a note while no installed module has a page there. The entries of the admin home page can be moved (one column, with the controls of the `reorder` module, 11.2): the slot outlet `<mcrs-slot name="area.menu.admin" sortable="admin">` puts every entry in a row with the slot `list.row.controls` and keeps the order in this browser (device setting `core-slot-order`, ids `<module>:<n>`). Entries that the saved order does not know come last; without a module in `list.row.controls` the order of the modules (`order`) applies. Unknown addresses inside an area go to its home page; other unknown addresses go to `/`.
- **Area guards** are contributed by modules: `{ provide: AREA_ACCESS, multi: true, useValue: { area, canActivate } }`. The core runs them for the area and every page in it. A single route can also have its own `canActivate`. The guards only keep people away from screens they cannot use; the server checks every request (section 10).

The browser's own back button goes back in the history. The visible back button of the `back-button` module goes **one level up** instead (0.78), so jumping around (for example "Menu" in the path bar of the waiter's menu) never makes it lead back into a page the waiter already left.

- **Back button** (`back-button`, client only, slot `shell.topbar.left`): "‹ Back", at least 44 px.
  - It goes to the page's parent, whatever the history holds; the parent replaces the current history entry (`replaceUrl`). Example: a sub-category → its category → the table's menu → the table list.
  - Exceptions use the history: pages without a parent (outside the areas, such as `/settings`), and pages with `data.back: 'history'` (the bill: it returns to the menu page the waiter came from; 0.97: also the reports and the cancellations log, which a closing of the till opens, so Back returns to the till; opened from the admin menu, the parent is the menu). Both only while a page of the app lies behind: it counts them (a new page +1, the browser's back −1, a page opened with `replaceUrl` ±0), so it never leaves the app.
  - The parent is the route's `data.parent`, with `:name` filled in from the address (for example `{ parent: '/waiter/t/:tableId' }`); without one, the home page of the area (`/admin`, `/waiter`); outside an area none, and then the button is only shown when history lies behind.
  - Not shown on `/`, `/login`, `/admin`, `/waiter` and `/display`.
  - Parents of the installed pages: `/admin/catalog` → `/admin`, its categories and sub-categories → one level up; `/admin/tables` → `/admin`; `/waiter/tables` → `/waiter`; `/waiter/t/:tableId` → `/waiter/tables`, then one level up each; the bill → `/waiter/t/:tableId`.

### 11.4 Theming

The core defines design tokens as CSS custom properties, with light and dark palettes selected through `prefers-color-scheme`:

```
--mcrs-color-bg  --mcrs-color-surface  --mcrs-color-text  --mcrs-color-muted  --mcrs-color-border
--mcrs-color-accent  --mcrs-color-on-accent  --mcrs-color-danger  --mcrs-color-on-danger
--mcrs-color-backdrop  --mcrs-shadow  --mcrs-radius  --mcrs-space-1…4
--mcrs-font-size-base  --mcrs-font-family  --mcrs-tap-target (min 44px)
```

They are defined in `packages/core-client/src/styles/tokens.css`, which the client build loads first. It also sets the page background, text and font, and gives buttons, inputs and selects at least `--mcrs-tap-target` height (buttons also width). `data-theme="light"` or `"dark"` on `<html>` overrides `prefers-color-scheme`. It also sets `color-scheme`, so what the browser draws itself (dropdown lists, scrollbars) follows the chosen theme and not the device.

- The `theme` module adds a manual light/dark/system choice (`data-theme` attribute, a personal setting, 12.2).
  - A device settings section "Appearance" (`theme.mode`, for everybody) with three choices: like the device, light, dark. The choice is applied at once and kept in the device settings of `theme` (`mcrs.settings.theme`, `{ mode }`); "like the device" removes `data-theme`.
  - No flash of the other palette: the module's boot script (`modules/theme/client/boot.js`, 11.1), which `index.html` loads in `<head>` as part of `/boot.js` before anything is drawn, applies a saved `light` or `dark` (a file, because the Content Security Policy blocks inline scripts). The module applies the choice again when the app starts. Without the module the script is not in the build (0.83; before, the core shipped it): a choice saved earlier stays in the browser's storage, but nothing applies it, and the device's preference applies.
- `ClientModule.providers` also takes environment providers (for example `provideAppInitializer()`).
- A module can override tokens inside its own scope with `[data-mcrs-module="<id>"]` in the `styles` of its `ClientModule`. The core sets the attribute: on `<main>` the module of the page shown (`data.module` of the route; none on core pages), and around every slot contribution an element with its module's id (`display: contents`, so the layout does not change).
- The dark palette defines every colour token of the light one. The styling guide for module authors is `docs/styling.md`.
- Minimum tap target 44 px, bill bar fixed at the bottom of the screen, safe-area insets respected.

### 11.5 Translation abstraction

The core exposes `TranslateService.t(key, params?)` and the template pipe `t` (`{{ 'settings.title' | t }}`, `{{ 'demo.hello' | t: { name } }}`; `{name}` placeholders are filled in, a key without a text is shown as it is). Every module ships its English texts with keys prefixed `<moduleId>.` in `i18n/en.json` and registers them with `provideTranslations(en)` in its providers (`import en from '../i18n/en.json'`), so English works without the `i18n` module. The `i18n` module loads further languages (`i18n/de.json`, …) and adds a language picker to `settings.section`. Default language: English.

- `TranslateService` keeps the English texts and, over them, the texts of the language shown: `use(language, texts)`. A key the language lacks falls back to English, a key without any text is shown as it is. `language` is a signal; `use()` also sets `<html lang>`. The pipe `t` is not pure, so every text follows a change of language at once, OnPush components included.
- Build: `tools/gen-client-modules.mjs` (which already writes the client's module list) copies `i18n/*.json` of every installed client module to `apps/client/src/i18n.generated/<id>/` (git-ignored); the build serves them as `i18n/<id>/<lang>.json`. Files of modules that are no longer installed are removed. In the same way a module's `public/` folder (any files, for example a web manifest and icons) is copied to `apps/client/src/public.generated/<id>/` (git-ignored) and served as `/<id>/…`.
- The `i18n` module (client only): the languages are listed in its `languages.json` (code → the language's own name). The section "Language" (`i18n.language`, device scope, for everybody) shows them; a choice loads the files of every installed module (a missing file means that module stays English), shows them and keeps the choice in the device settings of `i18n` (`{ language }`). When the app starts, an app initializer shows the saved language before the first page (it waits at most 3 s, then English).
- No Transloco (open decision, settled): the core's contract with `{name}` placeholders, one file per module and per language, and signals does what is needed without a dependency and adapters.
- The core's own screens (start page, area home, mismatch screen) use keys `core.*` from `packages/core-client/i18n/` (registered by `provideClientModules`); the generator copies their language files as the pseudo-module `_core`, which the `i18n` module loads too. Every module with texts, `auth` and `dialogs` included, has its keys.
- Languages shipped: English and German (`de`). The German texts avoid a form of address (no "du"/"Sie", infinitives such as "Bitte erneut versuchen"); numbers keep the app's format (3.50).
- `npm run check:i18n` (part of `npm test`, so also CI) compares every language listed in `languages.json` with `en.json` in every folder: missing files, missing or extra keys, other `{placeholders}`, keys without the module's prefix, broken JSON. How to add a language: `docs/translating.md`.
- Error messages that come from the server are English; the client shows its own texts where it knows the error code.

### 11.6 Dialogs

Modules that need popups declare `requires: ["dialog@1"]` and use `DialogService`. The core contains no dialog implementation. The `dialogs` module provides one; someone else may provide their own.

- The contract (types) is in `@mcrs/shared` (`dialog.ts`):
  - `open(component, { data?, title?, size?: 'small' | 'medium' | 'large', dismissible? })` returns a `DialogRef` with `closed` (a promise of the result, `undefined` when dismissed) and `close(result?)`.
  - `confirm({ title, message?, confirmLabel?, cancelLabel?, danger? })` resolves `true` or `false`.
  - `close(result?)` closes the dialog on top.
  - Texts are passed already translated.
- The Angular tokens are in `@mcrs/core-client`: modules inject `DIALOG_SERVICE`; a component shown in a dialog injects `DIALOG_DATA` and `DIALOG_REF`. Nobody imports the `dialogs` module itself.
- The `dialogs` module (client only, `provides: ["dialog@1"]`) is built on the Angular CDK Dialog (`@angular/cdk`):
  - a modal with a focus trap; the focus moves to the first field or button of the content (not to the close button in the header, so a form can be typed into at once) and returns to where it was;
  - Escape and a click on the backdrop close it, unless `dismissible: false`;
  - a header with the title (the dialog's accessible name) and a close button.
- Sizes on larger screens: `small` 24 rem, `medium` 36 rem, `large` 56 rem. Below 40 rem every dialog is a full-width sheet at the bottom with the phone's safe area respected, and the buttons of `confirm` are stacked and full width.
- The module brings the CDK's overlay styles with its own styles, so removing it removes them too.

### 11.7 Feature switches

A **feature** is a function that an admin can switch on and off (0.100, #233): a module registers it, shows it only when it is on, and, when it does something on the server, refuses it there too.

- **Registering** (`@mcrs/core-client`): `provideFeature({ id, titleKey, descriptionKey?, groupKey?, defaultOn })` in the module's `providers`. `id` is `<module id>.<name>` (`orders.move`); `defaultOn` is what a phone uses until somebody decides otherwise.
- **The rule:** per feature the admin decides **Allowed** and **Default on**; a phone may choose for itself. A feature is **on** when `allowed && (phone's choice ?? default)`. Not allowed means off for everybody: waiters cannot turn it on, and the server refuses it. Features nobody has decided about are allowed and use the default the module declared. Without the `settings` module every feature is on, as declared.
- **Asking** (`FeatureFlags`, root service): `on(id)` (use it in templates and computed values: it reads signals), `allowed(id)`, `defaultOn(id)`, `choice(id)` (true, false, or null for no choice), `setChoice(id, value | null)` (null: back to the default), `list()`, `saveDecisions(map)` (admins). The decisions are loaded from `GET /api/settings/_features` once somebody is logged in (`CURRENT_USER`) and again on the live message `features.changed`; a failure keeps what is known.
- **A person's choice** is a personal setting (12.2) under the id `features`, `{ "<id>": boolean }` (on the phone in `mcrs.settings.features`); only booleans count. Since 0.103 (#237) it is saved per user on the server like theme and language, so it follows the waiter to another phone; before, it stayed on the phone.
- **Server:** the settings module provides the capability `features@1` (`FeaturesProvider`: `allowed(id)`, `require(id)` which throws 403 `features.off` with `details.feature`). Modules declare it `optional` and call `features?.require('<id>')` at the start of the route of a feature. A feature switch only hides or allows a flow; it never changes how data is stored, and it is not for what the fiscal rules need (`docs/fiscal-requirements.md`).
- **Screens** (the settings page, 12.2): the section **My Features** for everybody lists the allowed features in groups (`groupKey`, else the module id), each with a toggle switch on its right for the person (on when the feature is on), "Default: on/off" and **Reset to default** once the person chose; **Set all to default** above the list removes every choice at once (0.108), and the section is listed only for somebody who is logged in; features the admin switched off are not listed. The admin section **Features: what is allowed** shows two boxes on the right of each feature, each a toggle switch with a title that says its state (0.104): **Allowed** / **Not allowed** and **Default on** / **Default off** (disabled while the feature is not allowed). It saves every change at once (all decisions together; the decisions about features that no module registers now are kept). Both sections are listed only while a module registered a feature (`SettingsSection.available`).
- **Registered features** (0.100, all on by default): `orders.move` (Move, also in part; the server refuses `POST …/move`), `orders.payPart` and `orders.notePart` (the choice of items when paying or noting; the server refuses `lines` in the body, the whole bill stays possible), `orders.clearAll` (Clear all) and `orders.unsentMarker` (the "Not sent" badge). Since 0.105 (#240): `orders.payAmounts` (the two amounts in the pay panel with tip and change; off: only the total and **Paid**, and the server stores no tip), `orders.note` (**Note**; the server refuses `POST …/note`, noted bills stay) and `orders.lineNotes` (the note button on new lines; only the app hides it, so an order waiting on a phone is never refused, and notes that exist are still shown).

---

## 12. Required modules

### 12.1 `auth`

- **Single login screen** at `/login` for waiters and admins. After login: `admin` goes to `/admin`, `waiter` to `/waiter/tables`, `display` to `/display`; a user with several of these roles gets a choice.
  - While no user exists, `/login` shows the first-run setup instead; afterwards it asks to log in.
  - `/` sends logged-in users to their area (or to the choice) and everybody else to `/login`. An already logged-in user who opens `/login` is treated the same way.
  - A user with `mustChangePassword` is sent to `/change-password` after login and from every area until the password is changed.
  - The area guards of the auth module: `/admin` needs the role `admin`, `/waiter` the role `waiter`, `/display` the role `display`. Others are sent to their own area, visitors to `/login`.
  - The top bar (`shell.topbar.right`) shows the user's display name and **Log out**, which ends the session (`POST /api/auth/logout`) and returns to `/login`.
  - The client learns who is logged in from `GET /api/auth/me` once on startup and after login or logout; the session itself stays in the HttpOnly cookie.
  - A session that ends while the app is open (expired, the user deactivated or logged out everywhere): the first request answered with 401 `auth.required` makes the client forget the session and go to `/login`, which says "Your session has ended. Please log in again." Other errors (403, a wrong password, a refused action) are left to the code that made the request.
- **Users** (collection `auth_users`): `username` (unique, case-insensitive), `displayName`, `passwordHash`, `roles[]`, `active`, `tokenVersion`, `mustChangePassword`.
  - Usernames are stored trimmed and in lowercase: 3 to 32 characters, `a`-`z`, digits, `.`, `_` and `-`, starting with a letter or digit. "Anna" and "anna" are the same user.
  - Display names have 1 to 100 characters. Roles are lowercase letters, digits and `-`; a user has at least one, each once.
- **First run:** while no user exists, `POST /api/auth/setup` (`{ username, displayName, password }`, public) creates the first admin (role `admin`) and answers 201 `{ user }`. It stops working for good as soon as one user exists: then it answers 409 `auth.setupDone`, without hashing the password it was sent. Checking and creating happen in one transaction, so of two setups at the same moment only one succeeds. `GET /api/auth/setup-status` (public) answers `{ needed }`, and the client shows the setup screen while `needed` is true. The setup does not log the admin in.
- **Endpoints:** `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/change-password`, admin-only user management under `/api/auth/users`.
  - `POST /api/auth/change-password` (authenticated): `{ currentPassword, newPassword }`. A wrong current password gets 403 `auth.passwordRequired` and counts toward the login limit of the user (see rate limiting). Clears `mustChangePassword`, raises `tokenVersion` (the user's other devices are logged out) and gives the calling device a fresh cookie; answers `{ user, mustChangePassword }`.
  - User management (role `admin`): `GET /users` (`{ users }`), `GET /users/:id` (`{ user }`), `POST /users` (`{ username, displayName, password, roles, mustChangePassword? }`, 201; `mustChangePassword` defaults to true, the password is a temporary one), `PATCH /users/:id` (`displayName`, `roles`, `active`, `mustChangePassword`; the username cannot change), `POST /users/:id/reset-password` (`{ password, adminPassword }`: a new temporary password, `mustChangePassword` is set), `DELETE /users/:id` (`{ adminPassword }`, 204, soft delete; the username is free again). Users are shown without password hash and `tokenVersion`. An unknown id gets 404 `auth.userNotFound`. After the commit of a deletion the event `auth.user.deleted` (`{ userId }`, 0.103) is announced, so modules can remove what belongs to the user (the settings module removes their personal settings, 12.2).
  - Deactivating, resetting a password and deleting raise the user's `tokenVersion`, so all of their sessions end. Activating again needs no password.
  - The last active admin cannot be deleted, deactivated or lose the role `admin`: 409 `auth.lastAdmin`. The check and the change run in one transaction.
- **Passwords:** hashed with argon2id from `node:crypto` (Node.js 24.7 and later), so no native package has to be built (open decision 6). Cost: 19 MiB memory, 2 passes, 1 lane (the OWASP minimum, about 25 ms). Stored in the PHC string format (`$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`), and checked with the parameters stored in the hash, so the cost can be raised later. Length is counted in characters: at least `minPasswordLength` (config, default 8, at least 8), at most 1024. New passwords (setup, new users, resets, changes) are hashed before the transaction that stores them starts: transactions run one after another, so a hash inside one would hold up every other change.
- **Session:** JWT (HS256) in the cookie `mcrs_session`, made and checked with `node:crypto` (no JWT package). Only HS256 is accepted.
  - Claims: `sub`, `roles`, `tv` (tokenVersion), `iat`, `exp`.
  - A session is valid while the token is valid and not expired, the user exists and is `active`, and `tv` equals the user's current `tokenVersion`. Increasing a user's `tokenVersion` logs them out everywhere. Role checks use the user's current roles from the database, not the ones in the token.
  - Lifetime `sessionHours` (config, default 12) with sliding refresh: once half of the lifetime has passed, the next authenticated request gets a fresh token, so a session ends after `sessionHours` without requests.
  - Signing key: 256-bit, generated on first start, stored as hex in `dataDir/secrets/auth-session.key` (mode 600). Deleting it logs everybody out; a damaged file stops the startup instead of being replaced.
  - Cookie flags: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` = lifetime, `Secure` according to config `secureCookie`: `"auto"` (secure when the request is HTTPS), `true`, or `false`. Plain HTTP on a local network needs `false` or `auto`. Behind a reverse proxy that ends TLS, `auto` sees plain HTTP; use `true` there. Which value fits which setup: `docs/https.md`.
  - `POST /api/auth/login` (`{ username, password }`, public) answers 200 `{ user, mustChangePassword }` and sets the cookie. A wrong password, an unknown user and an inactive user all get the same 401 `auth.invalidCredentials`. `POST /api/auth/logout` (public) removes the cookie (204); it does not touch `tokenVersion`. `GET /api/auth/me` (authenticated) answers `{ user, mustChangePassword }`.
- **CSRF:** double-submit token, enforced by the core HTTP layer (section 10) for the routes of every module, public ones such as login and setup included, so it does not depend on which auth module is installed. Every API answer makes sure the client has the readable cookie `mcrs_csrf` (256 random bits, `SameSite=Lax`, `Path=/`, not `HttpOnly`, `Secure` when the request is HTTPS); every `POST/PUT/PATCH/DELETE` must send the same value in the header `X-CSRF-Token` (Angular's `withXsrfConfiguration` does this automatically), otherwise 403 `csrf.badToken`. Origin is also checked: a request whose `Origin` header is not this server (also `null`) gets 403 `csrf.badOrigin`; without `Origin` the token decides. The check runs before the body is read. The only exception is `POST /api/_core/handshake`, the first call of a client, which changes nothing.
- **Rate limiting** on `/api/auth/login`: per IP and per username, default 5 failed attempts per user and 20 per IP in 15 minutes, then a lockout of 15 minutes (config `loginAttemptsPerUser`, `loginAttemptsPerIp`, `loginWindowMinutes`, `loginLockoutMinutes`). While locked, every login for that username or from that address is answered with 429 `auth.tooManyAttempts` (`details.retryAfterSeconds`, header `Retry-After`) without checking the password, even a correct one. Unknown usernames are counted like known ones. Logins that are still being checked count as failures, so parallel guesses cannot get past the limit. A successful login forgets the failures of its username. A password that a logged-in user enters again counts toward the limit of the username (not of an address): the current password of `change-password`, the `adminPassword` of a destructive action and `auth@1` `checkPassword` (import). While the username is locked, `change-password` and the destructive actions answer 429 `auth.tooManyAttempts` (with `Retry-After`) and `checkPassword` answers false, without checking the password; the sessions stay. A right one forgets the failures, as a login does. The counts are kept in memory (lost on a restart). The IP is the address of the connection: behind a reverse proxy all clients share one address. The error message never reveals whether the username exists; unknown users still go through a dummy hash verification so timing does not leak it.
- **User page** `/admin/users` (role `admin`, entry on the admin home page through `area.menu.admin`; the auth module needs `dialog@1`): the users as cards with display name, username, roles and state. **New user** asks for username, display name, a temporary password (visible, `mustChangePassword` stays true) and the roles; **Edit** changes the display name and the roles. Roles are checkboxes for `waiter`, `admin` and `display`; other roles a user already has are shown and kept. **Deactivate**, **Reset password** (with a new temporary password) and **Delete** open a dialog that asks for the admin's own password (`adminPassword`); **Activate** needs none. Errors (`auth.lastAdmin`, `auth.usernameTaken`, `auth.passwordRequired` and the field rules) are shown as translated messages in the dialog, which keeps what was typed; a wrong admin password empties its field.
- **Admin hardening:** default-deny routing (section 10), role check on the server for every admin route, destructive actions (purge, user deletion, deactivating a user, resetting a password) require re-entering the password (`adminPassword` in the body; missing or wrong: 403 `auth.passwordRequired`).

### 12.2 `settings`

- Provides the cog in `shell.topbar.right` and the settings page at `/settings`. A second press on the cog (0.78) leads back to the page it was opened from (with its query), or to `/` when the settings page was opened directly; on the settings page the cog is marked pressed (`aria-pressed`, accent colour) and labelled "Close the settings".
- Contract: other modules register **sections**:

```ts
{ id, titleKey, scope: 'user' | 'device' | 'global', settingsId?, roles: string[], component, order? }
```

- **Feature switches** (0.100, 11.7): `GET /api/settings/_features` (every logged-in user) → `{ features: { "<id>": { allowed, defaultOn } } }` and `PUT` (admin; every entry needs exactly `allowed` and `defaultOn`, ids like `orders.move`, at most 200; else 400 `settings.invalid` with `details.problems`), stored in `settings_values` under the module id `_features`; every change is announced to everybody as `features.changed` (with `live@1`). The settings module provides `features@1`.
- The contract lives in `@mcrs/core-client` (`SettingsSection`, `SETTINGS_SECTIONS`), so modules do not depend on the settings module: they put `provideSettingsSection({ ... })` into their `providers`. Without an installed settings module the sections are not shown anywhere.
- Scopes (0.103, #237): `user` is personal (theme, language, the feature choices): kept on the phone and saved per user on the server; `device` is what describes this phone only (the "App" section of `pwa`); `global` is for admins. A `user` section keeps its settings under `settingsId` (default: the part of `id` before the first dot, so `theme.mode` keeps `theme`).
- Who sees a section (`canSeeSection`): `global` sections only users with the role `admin`; if `roles` is not empty, only users with one of them. The user comes from the token `CURRENT_USER` of `@mcrs/core-client`, which the auth module provides; without it nobody counts as logged in.
- The page lists the visible sections by `order` (default 100, then registration order) as accordions (`<details>`), all closed at first. A section's component is only created when it is opened; several can be open at once.
- **Order** (0.116): with a module in `list.row.controls` (`reorder`) every section has its controls in its header, left of the arrow that opens it (at the far right, wider). The order is kept on this phone (`core-settings-order`), as for the admin menu.
- **Set all to default** (0.116): a section with `reset` shows this button, asks first (`resetMessageKey` says what is lost), and is built anew afterwards. The admin sections have it (features, kitchen, close the till, default appearance and language, receipt printers, stock, daily special); **My Features** asks too before it removes the person's choices. `DELETE /api/settings/:moduleId` and `DELETE /api/settings/_features` (admin) remove what was saved, so the config block of `mcrs.config.json`, else the module's own default, counts again.

- `user` and `device` settings are kept on the phone/browser: under the key `mcrs.settings.<moduleId>` (JSON), through `DeviceSettings` of `@mcrs/core-client`. When the browser does not allow storage, reading gives `null` and saving does nothing.
- **Admin defaults for phones** (0.111, #245): a module whose `configSchema` says `"x-public": true` has its global settings given to everybody, also before the login, by `GET /api/settings/_public` → `{ modules: { "<id>": values } }` (access `public`; such settings must hold nothing secret). `AdminDefaults` (`@mcrs/core-client`) loads them, keeps the last copy (`mcrs.defaults`) so a later start shows them before the first paint (only the very first start waits, at most 3 s), and loads them again on `settings.changed`. The rule for a setting with a default: the phone's (person's) choice while the admin allows one (`allowChoice`), else the admin's default, else what is built in. Without the `settings` module nothing changes.
  - `theme` (11.4): `defaultMode` (`system` | `light` | `dark`) and `allowChoice`. `i18n` (11.5): `defaultLanguage` (a language there are texts for, else English) and `allowChoice`. With `allowChoice` false the section (Appearance, Language) is not listed and every phone uses the default. The admin sections **Default appearance** and **Default language** edit them; the theme's boot script applies the kept default before the app starts.
- **Personal settings** (0.103, #237) follow the person to another phone. The phone keeps its local copy (as for `device`), so the app works offline and before the login answered, and `PersonalSettings` (`@mcrs/core-client`, started with the client modules) keeps the settings of the `user` sections in step with the server:
  - **Server** (module `settings`): collection `settings_user` (`userId`, `moduleId` (a settings id, for example `theme` or `features`), `values`; unique per `(userId, moduleId)`). `GET /api/settings/_me` (any logged-in user) → `{ modules: { "<id>": { values, rev } } }`. `PUT /api/settings/_me/:id` `{ values, ifRev? }` → `{ moduleId, values, rev }`: the id looks like a module id (`^[a-z][a-z0-9-]{0,63}$`), `values` is an object of at most 16 KiB of JSON, a user has at most 50 ids; else 400 `settings.invalid`; a stale `ifRev` (or one for settings that are not there) is 409 `settings.conflict`; without `ifRev` the last save wins. `DELETE /api/settings/_me/:id` → 204 (also when there is nothing). The routes know only the caller: nobody reads another user's settings, an admin neither. They are not part of the export file. `_me` cannot clash with a module id.
  - A deleted user: `auth` announces `auth.user.deleted` (`{ userId }`, after the commit of the deletion, 12.1) and `settings` removes their records.
  - With `live@1`, every save or removal is announced as `settings.me.changed` (`{ moduleId }`) to the same user only (`userIds`), so their other phones follow at once.
  - **At login** the copy of the server replaces the local copy of every personal id. What the server does not have is created from this phone's copy, but only when that copy is nobody's yet (`mcrs.personal.owner` missing: the first login after the update) or the user's own; otherwise (another person used the phone) it is removed, so settings are never mixed. A change on the phone is sent at once (`PUT`, or `DELETE` when the choice is removed, so **Reset to default** removes it on the server too). When the server does not answer, the change waits (`mcrs.personal.pending`, with its values, per user; the latest change per id wins), also after a restart, and is sent when the phone is online again (the `online` event, else every 30 s); what waits is newer than the server's copy and is not replaced by it. A change made here while an answer is on its way is not undone by it.
  - **At logout** the local copies of the personal ids are removed (the screens show the defaults), what waits stays for the next login of the same user. A login screen shows the local copy until the login answered (no flash); `ThemeService`, `LanguageService` and `FeatureFlags` read their copy again when `DeviceSettings.changes` says it was replaced.
  - A failure never blocks the app: the local copy stays in use.
- `global` settings (printer setup, stock rules, module config) are stored on the server through `storage`, admin only, validated against the module's `configSchema`:
  - `GET /api/settings/:moduleId` (role `admin`) answers `{ moduleId, values, source }`: what an admin saved (`source: "stored"`), or while nothing was saved the module's config block from `mcrs.config.json` with defaults (`source: "config"`).
  - `PUT /api/settings/:moduleId` (role `admin`) with `{ values }` replaces all values of the module. They are checked against its `configSchema` (defaults filled in; unlike in the config file, unknown fields are refused): 400 `settings.invalid` with `details.problems`. Stored in the collection `settings_values` (one record per module).
  - **Guard and announcement** (0.102, #229): inside the transaction of a save, after the configSchema accepted the values, the guard `settings.values.saving` (`{ moduleId, values }`) runs, so a module can check what a schema cannot say (unique texts); a `Reject` refuses the save (409 with the guard's code, nothing is stored). After the save, with `live@1`, every phone gets `settings.changed` (`{ moduleId }`), so screens that show something made of the settings load it again.
  - An unknown module gets 404 `settings.unknownModule`, a module without `configSchema` 404 `settings.notConfigurable`.
  - The settings module provides `settings@1`: `get(moduleId)` gives other server modules the same values (null for a module without `configSchema`). `ctx.config` stays the config block from the file; a module that lets admins change its settings while it runs reads them through `settings@1`.
  - In the client, `GlobalSettings` of `@mcrs/core-client` reads and saves them. It calls `/api/settings/:moduleId`, the routes of the module with the id `settings`: a module that replaces `settings` (another provider of `settings@1`) has to keep that id and these routes, or the global sections of other modules (`output`, `escpos-printer`, `stock`, `daily-special`) can neither load nor save. A way without the id is open decision 9 (19).
- Built-in admin section **Modules**: read-only list of installed modules (id, version, parts, provides, requires), `fingerprint` and `clientFingerprint` with a copy button. Modules cannot be switched here (section 1, principle 5).
  - Data from `GET /api/settings/_modules` (role `admin`): `{ fingerprint, clientFingerprint, modules: [{ id, name, version, parts, provides, requires, optional }] }`, the full fingerprints computed like the handshake's (section 9). `config` blocks are never included, as they may hold secrets. Module ids cannot start with `_`, so the path never collides with `/:moduleId`.
  - A `global` section (role `admin`, `order` 1000, so it comes last). The fingerprints show 12 characters; **Copy** copies all 64. On plain HTTP, where browsers have no clipboard API, it copies through a hidden text field.
  - A table on larger screens; on a phone every module becomes a small card with labelled lines.

### 12.3 `storage-sqlite`

- Implements `storage@1` with SQLite, using the `node:sqlite` module that is built into Node.js (22 and
  later), so nothing has to be installed. Node still marks it as experimental and prints a warning at startup.
- One file in the data directory (`config.file`, default `mcrs.db`; a plain file name, or `:memory:`), in WAL mode.
- One table per collection, named like the collection. Booleans are stored as 0 and 1, `json` fields as text.
  The table `_mcrs_collections` remembers the version and shape of every collection.
- Soft delete through `deletedAt`. Unique groups are checked by the module and also protected by partial
  unique indexes (`WHERE "deletedAt" IS NULL`).
- `migrate()` creates missing tables and upgrades older collections (7.1): it checks every collection first
  and refuses, changing nothing, when a step `migrations[N]` is missing, the database is newer than the code,
  the definition changed without a new version, a field changes its type or a dropped field comes back.
  Each upgrade (new columns, the steps, the new indexes) runs in one transaction. Dropped fields keep their data.
- Several processes may share the file: every change outside a transaction takes the write lock first.
- **`backup@1`** (0.80, `BackupProvider` in `packages/shared/src/till.ts`): `backUp()` copies the database with SQLite's online backup into `backups/` next to the data directory (the folder of `npm run backup` with the default setup), named `mcrs-YYYY-MM-DD-HHMM.db` (`-2`, `-3` … within the same minute), one self-contained file; resolves with the file name. Not provided for `:memory:`. Optional for everyone; the till uses it.
- Must pass the **storage conformance suite** (section 17).

---

## 13. Optional modules

What each module needs is what its `module.json` says; the table follows the files (checked again for 0.83). Capabilities are written without `@1`; all are major version 1.

| Module            | Parts  | Provides                    | Requires (optional)                                                                 | Notes                                 |
| ----------------- | ------ | --------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------- |
| `catalog`         | both   | `catalog`, `export.section` | `storage`, `auth`, `dialog` (`live`, `features`)                                    | Admin lists, waiter navigation        |
| `tables`          | both   | `tables`, `export.section`  | `storage`, `auth`, `dialog` (`live`)                                                | Admin defines table labels            |
| `orders`          | both   | `orders`                    | `storage`, `auth`, `catalog`, `tables`, `dialog` (`features`, `settings`, `live`)   | Bills, sending, paying                |
| `stock`           | both   | `stock`, `export.section`   | `storage`, `auth`, `catalog` (`live`, `settings`)                                   | Quantities and sold-out               |
| `reorder`         | client | –                           | –                                                                                   | Move buttons, drag and drop           |
| `dialogs`         | client | `dialog`                    | –                                                                                   | Dialog implementation                 |
| `back-button`     | client | –                           | –                                                                                   | Visible back button                   |
| `theme`           | client | –                           | –                                                                                   | Light/dark/system                     |
| `i18n`            | client | –                           | –                                                                                   | Other languages, language picker      |
| `output`          | both   | –                           | `auth`, `settings`, `tables`, `catalog` (`output.target`, `output.targets`, `live`) | Routes jobs to printers/displays      |
| `kitchen-display` | both   | `output.target`             | `storage`, `auth` (`live`, `settings`)                                              | Kitchen screen for the role `display` |
| `escpos-printer`  | both   | `output.targets`            | `auth`, `settings`                                                                  | ESC/POS network printers              |
| `reports`         | both   | `till.figures`              | `auth`, `orders`, `catalog` (`settings`)                                            | Revenue reports, CSV/JSON export      |
| `cancellations`   | both   | –                           | `storage`, `auth`, `orders`, `dialog` (`settings`, `features`)                      | Audit log, cancelling sent lines      |
| `discounts`       | both   | –                           | `storage`, `auth`, `orders`, `dialog` (`settings`, `features`)                      | Discounts on rows or the bill (13.11) |
| `import-export`   | both   | –                           | `storage`, `auth` (`export.section`, `live`)                                        | JSON container (section 15)           |
| `pwa`             | client | `service-worker`            | –                                                                                   | Service worker, offline queue         |
| `till`            | both   | –                           | `storage`, `auth` (`backup`, `live`, `settings`, `till.figures`)                    | Close the till (13.10)                |
| `daily-special`   | both   | –                           | `auth`, `settings`                                                                  | The handbook's example, not installed |

`theme` and `i18n` put their sections into `settings.section` (12.2) without needing anything: without a settings module the sections are just not shown. `daily-special` is the example module of `docs/module-authors.md` and is not in the default `mcrs.config.json`.

### 13.1 `catalog`

- **Data:** collections `catalog_categories` (`name`, `parentId`, `active`, `sortOrder`) and `catalog_items` (`categoryId`, `name`, `priceCents`, `active`, `sortOrder`; `priceCents` may be empty since 0.96, schema 3). A category with `parentId` null is a top-level category; one whose parent is top-level is a sub-category. A third level is refused (`catalog.tooDeep`), and items only belong to sub-categories (`catalog.notASubCategory`). Names have 1 to 100 characters; prices are whole cents from 0 to 10,000,000. A new entry goes to the end of its list.
- **API** under `/api/catalog` (reading: logged in; writing: role `admin`):
  - `GET /categories` (top level) or `GET /categories?parentId=<id>` (sub-categories) → `{ categories }`, `GET /categories/:id` → `{ category }`, `GET /categories/:id/items` → `{ items }`, `GET /items/:id` → `{ item }`. Lists are in `sortOrder` and include deactivated entries.
  - `GET /categories/:id/orderables` → `{ orderables }`: the items of a sub-category as `Orderable` (with `available` and `unavailableReason`) through `listOrderables`, so the filter `catalog.items.list` applies and gets the request. 404 `catalog.categoryNotFound` for an unknown category. The waiter screens use it.
  - `POST /categories` (`{ name, parentId? }`), `PATCH /categories/:id` (`name`, `active`, `ifRev`), `GET /categories/:id/contents` (admin: `{ subCategories, items }`), `DELETE /categories/:id` (soft delete; a category that still has sub-categories or items gets 409 `catalog.notEmpty` with its contents, unless `?withContents=true`: then the category, its sub-categories and all their items are soft-deleted in one transaction, and `catalog.item.removed` is emitted for each item).
  - `POST /items` (`{ categoryId, name, priceCents }`), `PATCH /items/:id` (`name`, `priceCents`, `active`, `categoryId`: moving it puts it at the end of the new list; `ifRev`), `DELETE /items/:id` (soft delete).
  - Categories and items carry `rev`. A `PATCH` with `ifRev` that no longer matches (somebody else changed the entry meanwhile) changes nothing and gets 409 `catalog.conflict` with `details.expected` and `details.actual`.
  - `POST /reorder` with `{ parentId, orderedIds }` (as `catalog@1.reorder`), 400 `catalog.invalidOrder` otherwise.
  - Not found: 404 `catalog.categoryNotFound` / `catalog.itemNotFound`.
- **Optional prices** (0.96): a price is optional. Empty (`null`, also when `priceCents` is left out) is **no price**; `0` is free. A choice without a price of its own uses the price of its item and follows when that changes (nothing is copied); a number in the choice is its own price. An item that has choices needs no price of its own. Something without a usable price (an item without choices and without price, a choice whose item has no price either) cannot be ordered: `getOrderable` gives `available: false, unavailableReason: 'no-price'` (`priceCents` 0 there, never shown), `GET …/orderables` leaves it out (and an item whose choices all lack a price), and sending it is refused (409 `orders.itemUnavailable`), so a bill never has a line without a price. `CatalogItem.priceCents` is the saved value (`number | null`); `Orderable.priceCents` is the price now. The admin form says under the price what empty means (a choice: "Leave empty to use the price of the item (9.00)"), and tiles without a usable price carry the warning "No price: waiters cannot order this"; a choice without a price shows the price of its item. Clearing an item's price is allowed.
- **Choices** (0.86): an item can have choices ("Schnitzel with chips", "Schnitzel with salad"): items under it (`catalog_items.parentId`, schema 2), each with its own full name and price. That name is what waiters, bill, kitchen, receipt, reports and cancellations show.
  - `POST /items` takes `parentId` instead of `categoryId`: a choice stands in its item's sub-category, moves and is removed with it, and cannot have choices itself (`catalog.tooDeep`). `POST /reorder` with an item as `parentId` orders its choices. Choices do not count as items in `contents`.
  - `listOrderables` returns the items only; an item with choices carries them in `Orderable.choices`, each with `parentId`. The filter `catalog.items.list` sees one flat list of items and choices. A choice is unavailable when its item is.
  - **Switch** (0.109, #242): the feature `catalog.choices` (11.7, default on). Off: the admin screens have no **Add choices** / **Choices (n)** link and the choices screen says it is switched off; when the admin does not allow it, the server also refuses a new choice (`POST /items` with `parentId`, 403 `features.off`). Choices that exist keep working for waiters, stock and orders: the switch hides the tools to make new ones, it never changes what can be ordered.
  - An item with choices is not ordered by itself (`getOrderable`: `available: false`, `has-choices`); to sell it plain, add it as a choice. Without choices it is an ordinary item again.
  - Admin screens: every item has **Add choices** / **Choices (n)**, which opens `/admin/catalog/:categoryId/:subCategoryId/:itemId`; a new choice's name starts with the item's. A choice's form has no fields of other modules. Waiter screens: tapping the item opens its choices at `…/s/:subId/i/:itemId`.
- **Events** `catalog.item.created` / `updated` / `removed` with `{ itemId }`.
- **Admin screens** (nested): level 1 categories, level 2 sub-categories, level 3 items. Each list ends with a **"+" tile**; tapping it opens a dialog.
  - Addresses: `/admin/catalog` (categories), `/admin/catalog/:categoryId` (its sub-categories), `/admin/catalog/:categoryId/:subCategoryId` (the items). The admin home page links to `/admin/catalog` (slot `area.menu.admin`).
  - Entries are big tiles (two columns on a phone, more on larger screens): tapping a category or sub-category opens the next level; items show their price. The "+" tile is always the last tile. Above the title, links lead back up (Catalog › Drinks).
  - The "+" tile opens a dialog (`dialog@1`, so the catalog `requires` it): a name for categories and sub-categories, name and price for items. A new entry is added at the end of the list.
  - Prices are typed with up to two decimals, with a point or a comma (`3,5` is 3.50), and shown with two decimals.
- **Item form:** name (required), price (optional, two decimals, stored as integer cents; empty is no price, 0.96). Other modules add fields through the slot `catalog.item.form.field` (for example stock's optional remaining quantity).
  - The same form creates an item (the "+" tile) and edits one (tapping an item's tile); editing sends only what changed. It saves the item itself and closes with the saved item.
  - Messages are translation keys, shown at their field (`catalog.nameRequired`, `catalog.nameInvalid`, `catalog.priceInvalid`); the server's `catalog.invalidName` / `catalog.invalidPrice` are shown the same way.
  - Fields of other modules inject `FORM_FIELD_HOST` (`FormFieldHost` of `@mcrs/core-client`): `record()` is the item (null while it is new), `onValidate(check)` can stop the save with a translation key, and `onSave(save)` is called with the saved item, so a module can store its own data under the item's id. The catalog never saves other modules' data.
- **Every entry** has Edit and Delete (soft delete), a drag/up/down area through `list.row.controls`, and items and categories can be **deactivated**.
  - Edit opens the item form for items and the name dialog (filled in) for categories. Delete asks first through `dialog@1` (`confirm`, as a warning); for a category the question names its contents ("It contains 2 sub-categories and 7 items. They are deleted with it."), and confirming deletes them with it.
  - Every change is sent with `ifRev`. On `catalog.conflict` (or an entry that is gone) the page reloads its list and says that somebody else changed it meanwhile; the item form says so and stays open.
- **Deactivated or unavailable** entries are greyed out and show `(No longer available)` (key `catalog.item.unavailable`).
  - Every entry in the admin screens has an **Available** switch (`role="switch"`), which sends `PATCH … { active }` for the item or category.
  - An entry is unavailable when it or a category above it is switched off; then it is greyed out (name struck through) with `(No longer available)`, and a list inside a switched-off category says so above its tiles (`catalog.inheritedOff`). The entry's own switch still shows its own state.
  - The same rule is in the contract: `Orderable.available` is false with `unavailableReason: 'inactive'` (7.3). **Unavailable items cannot be ordered:** the waiter screens show them greyed out and do not add them, and the orders module refuses a line whose `getOrderable(itemId).available` is false when it is sent.
- The order set by the admin is the order shown to waiters (`sortOrder`): the admin lists and `catalog@1` (`listOrderables`) use the same order. Entries with the same `sortOrder` (for example after an import) are ordered by creation time, then id, so the order is always stable.
- **Waiter screens:** tap a category, then a sub-category, then tap an item once to add one to the draft.
  - Addresses (11.3): `/waiter/t/:tableId` (the categories, title "Menu"), `…/c/:categoryId` (its sub-categories), `…/c/:categoryId/s/:subId` (the items with prices). Each level is its own history entry, so the browser's back button goes one level up, a refresh keeps the place and a link can be shared. A path above the title links back to the levels above.
  - Everything is in the admin's order. Switched-off categories and sub-categories are greyed out with `(No longer available)` and cannot be opened; inside a switched-off category the page says so. Unavailable items are greyed out and disabled, with `(No longer available)` or `Sold out` (`unavailableReason: 'sold-out'`).
  - Loading errors offer "Try again".

### 13.2 `tables`

- Collection `tables_tables`: `label` (free text such as `B1` or `7`, unique among non-deleted), `active`, `sortOrder`.
  - Labels have 1 to 20 characters and are unique in any case: the collection also stores `labelKey` (the label in lowercase) with the unique group, so "b1" and "B1" are the same table. A deleted table frees its label.
- API under `/api/tables` (reading: logged in; writing: role `admin`): `GET /api/tables` (`{ tables }`, in `sortOrder`, switched-off ones included), `GET /api/tables/:id`, `POST /api/tables` (`{ label }`, 201; added at the end), `PATCH /api/tables/:id` (`label`, `active`, `ifRev`), `DELETE /api/tables/:id` (soft delete), `POST /api/tables/reorder` (`{ orderedIds }`, every table exactly once). Errors: 409 `tables.labelTaken`, 409 `tables.conflict` (stale `ifRev`), 400 `tables.invalidLabel` / `tables.invalidOrder`, 404 `tables.notFound`.
- Event `tables.table.changed` (`{ tableId }`) after every change.
- `tables@1` (types in `@mcrs/shared`, `tables.ts`): `listTables()` (all tables in their order, with `active`) and `getTable(id, tx?)`.
- Tables are listed in `sortOrder`, then creation time, then id, in the admin list and in `listTables()`; each admin row has the `list.row.controls` slot (11.2).
- Admin list with "+" tile at `/admin/tables` (entry on the admin home page): big labels as tiles, each with the Available switch, Rename and Delete (after a confirmation); a switched-off table is greyed out with `(No longer available)`.
- The waiter picks a table at `/waiter/tables`. That page belongs to the orders module (13.3); it lists the tables through `tables@1` and offers only active ones.

### 13.3 `orders`

Model:

- **Bill** (`orders_bills`): one open bill per table. `status`: `open`, `paid`, `noted` or `merged` (0.98: its lines were joined into the open bill of another table, `mergedInto`; schema 5).
- **Order** (`orders_orders`): one "round" sent to the kitchen/bar, belongs to a bill. Its `id` is created **by the client**.
- **Line** (`orders_lines`): `itemId`, snapshot `name` and `priceCents`, `qty`, optional `note`. Schema 3 (0.101): `kind`, `reason`, `forLineIds` for discount lines (13.11), which have a negative price.

Table selection:

- `GET /api/orders/tables` (roles `waiter` and `admin`) → `{ tables }`: the active tables from `tables@1`, in their order, each as `{ id, label, openBillId }` (`openBillId` null without an open bill; type `WaiterTable` in `@mcrs/shared`).
- `/waiter/tables` shows them as big tiles (two columns on a phone). A table with an open bill is highlighted (accent border, "Open bill" badge). A table whose draft on this phone has items shows a second badge "Not sent" (0.97; no number; read from the phone's own drafts, so it needs no request and other phones do not show it). Tapping a table opens its category list at `/waiter/t/:tableId` (13.1). Without tables it says so; when loading fails it offers to try again.
- The orders module adds the entry "Tables" to the waiter home page (`area.menu.waiter`).

Flow:

1. The waiter picks a table. The **draft** (lines not yet sent) lives on the client and survives a page refresh.
2. Tapping an item adds one to the draft. The bill bar at the bottom of the screen is always reachable.
   - The draft is a signal-based service of the orders module (`DraftService`): lines per table (`itemId`, `name`, `priceCents`, `qty`, `note`?), in the order they were first added; the same item again raises its `qty`. Every change is mirrored to local storage (`mcrs.orders.drafts`) and restored on load; damaged entries are dropped. Other tabs of the browser follow through the `storage` event. Nothing goes to the server before sending.
   - Other modules reach it through the core-client contract `ORDER_DRAFT` (`add(tableId, { id, name, priceCents, categoryId? })`, `quantity(tableId, itemId)`). The catalog's item tiles inject it optionally: without the orders module the items are listed but cannot be tapped.
   - A tap gives quick feedback: the tile pulses (an outline instead with reduced motion) and shows how many of the item are in the draft.
3. In the bill view, `+` and `-` change draft lines. At 0 the line is removed. Each line can have a note.
   - **Notes** ("no onions"): every draft line has an optional `note`, edited in a dialog (`dialog@1`) from the line's "Add a note" button. Notes are trimmed, at most 200 characters; an empty note removes it. A line is its item **and** its note: lines with different notes are kept apart, and a line that gets the same note as another one is joined with it. With more than one piece the dialog offers "Only for one of them", which splits one piece off. A tap in the menu always adds to the line without a note. The note is sent with the line and stored on it (`orders_lines.note`); the bill view shows it under sent lines.
   - **Quick notes** (0.102, #229): the admin keeps a list of ready-made notes ("no onions", "well done") that waiters tap instead of typing. Each has a text (1 to 200 characters after trimming, like a typed note) and optional **categories** (ids of top-level categories; none = offered for every item). They are the setting `quickNotes` of the module (`configSchema`: at most 50 entries `{ id, text, categories }`; the guard `settings.values.saving` also refuses a text that is empty once trimmed, a text that is there twice (case and the spaces around it are ignored) and an id that is there twice: 409 `orders.quickNotes.invalid`). `GET /api/orders/quick-notes` (`waiter`, `admin`) → `{ notes }` in their order (what is not a note is left out; without a settings module the list is empty). In the note dialog of a new line the notes for the line's top-level category (the draft line remembers the `categoryId` it was picked in; older lines have none and get only the notes for every category) are buttons above the text field, at least 44 px high. A tap adds the text to the note joined with ", " ("no onions" + "well done" = "no onions, well done"), a tap on a note that is in it takes it away; a tap that would make the note longer than 200 characters is refused with a message. Typing works as before, "For one piece only" too. The stored note is plain text: tickets, bills and receipts do not change. The phone loads the list when the dialog is first opened, again on `settings.changed`, and keeps the last list for offline use (`mcrs.orders.quickNotes`). The admin page `/admin/quick-notes` (entry **Quick notes** on the admin home page, slot `area.menu.admin`) lists the notes with add, edit, delete, a choice of the top-level categories (from `GET /api/catalog/categories`; hidden when that does not answer, then every note is offered everywhere) and the slot `list.row.controls` (so `reorder` can move them); every change is saved at once through the settings API, and after a refusal the list is shown as the server has it.
   - **Bill bar** (slot `shell.bottom`, which the shell keeps at the bottom of the screen above the safe-area inset): on every waiter page below a table except the bill itself. It shows the number of new (unsent) pieces and the total of the bill (sent plus new) and opens `/waiter/t/:tableId/bill`.
   - **Bill view** (`/waiter/t/:tableId/bill`): the table's label, the new lines with unit price, `-` quantity `+` and line sum, then the sent lines (read-only, with their notes) and the total. The same item sent in several orders with the same price and note is shown as one line with the quantities added up (`mergeLines()` from `@mcrs/shared`, at the place it was first sent); the server keeps one line per order, for kitchen tickets and cancellations. "Back to the menu" goes back in the history (to the sub-category the waiter came from), or to `/waiter/t/:tableId` when the bill was opened directly.
   - **Clear all** (0.97): below the new lines a button "Clear all" (disabled while an order is being sent) asks "Clear all new items of table B1?" / "They have not been sent and will be removed." and then forgets the whole draft of this table at once. Sent lines are never touched.
   - `GET /api/orders/bills/:tableId` (roles `waiter` and `admin`) → `TableBill`: `{ table: { id, label }, bill: { id, status, lines } | null }` with the open bill's sent lines (`BillLine`: `id`, `orderId`, `itemId`, `name`, `priceCents`, `qty`, `note`) in the order they were sent. 404 `orders.tableNotFound`. The collections `orders_orders` (`billId`, `sentBy`) and `orders_lines` (`orderId`, `billId`, `itemId`, `name`, `priceCents`, `qty`, `note`, `position`: the place of the line in its bill, which keeps the lines of one order in their order) are defined; sending (step 4) fills them.
4. **Send:** `POST /api/orders/bills/:tableId/orders` with `{ id, lines }`.
   - Runs in one transaction: guards `orders.order.sending` (stock reserves quantities), insert, commit, then event `orders.order.sent`.
   - If any guard rejects, nothing is saved and the client gets the reason (for example `stock.soldOut` with the item id).
   - Body (`SendOrderRequest`): `id` (chosen by the client, a UUIDv7 from `createId()`; the storage's rule for chosen ids, 1 to 64 letters, digits, `-` and `_`, else 400 `orders.invalidOrder`), `lines`: 1 to 200 of `{ itemId, qty, note? }` with `qty` a whole number from 1 to 999 and `note` trimmed to at most 200 characters. Roles `waiter` and `admin`; the order stores who sent it (`sentBy`). Name and price come from `catalog@1` (`getOrderable`, inside the transaction), never from the client.
   - Order of the checks, all inside the transaction: the table exists (404 `orders.tableNotFound`) and is active (409 `orders.tableInactive`); every item exists and is available (409 `orders.itemUnavailable` with `{ itemId, reason }`, `reason` `unknown`, `inactive`, `sold-out`, …); the guards (payload `{ orderId, tableId, lines }`; a `Reject` becomes 409 with its code). Then the open bill is reused or opened, the order and its lines are inserted (lines get the next `position`s of the bill: after the highest one, also of a line that a cancellation removed, so no place is given twice) and the outbox announces `orders.order.sent` (`SentOrder`: `{ id, billId, tableId, lines }` with the stored lines) after the commit. A bad body is 400 `orders.invalidOrder`; an order id that exists already is handled by step 5.
   - Answer: 201 `{ order: SentOrder }`. The client clears the table's draft only after this answer; on an error the draft stays and the bill view names the reason (the item for `stock.soldOut` and `orders.itemUnavailable`).
5. **Idempotent:** if the same order `id` arrives again with identical content the server returns the existing order; with different content it returns `409`. A dropped connection can be retried safely.
   - The server looks the id up first, inside the transaction. Identical means the same table and the same lines in the same order (`itemId`, `qty`, `note` after trimming). Then it answers **200** `{ order }` with the stored order: no checks, no guards, no event, nothing stored twice; this holds even when an item was switched off or sold out since. Other content gets 409 `orders.orderConflict` (`{ orderId }`). When two requests with the same id arrive at the same moment, the second one's insert fails with `duplicate-id` and is answered the same way. A new order is answered with **201**.
   - The client keeps the order on its way as **pending** (local storage `mcrs.orders.pending`, per table: `{ id, lines }`) from before the request leaves until the server answers. A confirmation (200 or 201) takes exactly the sent quantities off the draft, so lines added meanwhile stay. A refusal (4xx except 408 and 429) means nothing was stored: the pending order is dropped and the draft stays. No answer, a timeout or a 5xx keep it: the bill view says the server did not answer and the button becomes "Send again", which sends the pending order unchanged, with the same id, also after a page refresh.
6. **Pay:** `POST /api/orders/bills/:id/pay` closes the bill (guard `orders.bill.paying`, event `orders.bill.paid`). A paid bill is read-only.
   - **Amounts and tip** (0.89): **Pay** opens a panel with the total and two optional amounts, what the guest pays including the tip and what was received (quick: exact, 20, 50, 100). Tip = guest pays − total, change = received − guest pays (or − total); amounts that are too small cannot be confirmed, and no tip is guessed from the received amount. Change stays on screen after paying until **Finished**. Only the tip is sent: the body takes `tipCents` (integer 0 to 1 000 000, else 400 `orders.invalidTip`), stored beside the bill (`orders_bills` schema version 4), never in `totalCents`; `PaidBill` and `PaidBillSummary` carry it when above 0. It belongs to who took the payment (`paidBy`). A noted bill settled later has no tip.
   - `:id` is the bill's id. Roles `waiter` and `admin`. One transaction: the bill exists (404 `orders.billNotFound`) and is open (409 `orders.billPaid`); the guards `orders.bill.paying` (`{ billId, tableId, totalCents }`) may refuse (a `Reject` becomes 409, the bill stays open); then `status: 'paid'`, `paidAt` and `paidBy` are stored (`orders_bills` schema version 2) and, after the commit, `orders.bill.paid` is announced. Answer 200 `{ bill: PaidBill }` (`{ id, tableId, totalCents, paidAt, paidBy, lines }`, also the event payload; `lines` are the sent lines in their order, for receipts).
   - **A part of the bill** (0.93): when several groups pay at one table, the body can name pieces: `{ lines: [{ lineId, qty }], tipCents? }`, up to 100 different open lines of this bill, each with a whole number of pieces from 1 up to what the line has (400 `orders.invalidParts` for an empty list, a double line, a quantity that is no whole number from 1; 404 `orders.lineNotFound` for a line that is not on this bill; 409 `orders.partTooMany`). Without `lines` the whole bill is paid, as before; when the pieces are everything, so is the whole bill. For a part, in the same transaction: a new bill is stored as paid (`paidAt`, `paidBy`, `tipCents`) for the same table; a line that is taken whole moves to it (same id), of a line that is taken in part the pieces are copied to it and taken off the open one; the guards `orders.bill.paying` run with the open bill's id and the total of the part; after the commit `orders.bill.paid` announces the new bill with only the lines of the part (so receipts, tips and reports see it as a bill of its own). The open bill stays open with the rest, can be paid in parts again (any number of groups) and the last payment closes it. The tip belongs to the part. A part is not taken from a noted bill.
   - **Client** (0.93): the pay panel has "Pay only some items": a row per merged line with − and + (0 up to its quantity) and the chosen total. Guest pays, received, tip and change work on the chosen total. The client sends the pieces of a row from the row's stored lines, one after the other. After a part is paid the waiter stays on the bill (change stays until Finished), a line says what was paid and that the rest is open, and what was ordered but not sent stays in the draft. Choosing nothing cannot be confirmed; choosing everything pays the whole bill and returns to the table selection.
   - Read-only: nothing changes a paid bill. Sending looks only for an open bill of the table, so the next order opens a fresh one; the table selection and the bill view show the table as free.
   - Client: "Pay" in `bill.footer.actions`, shown when the table has an open bill and disabled while an order is unconfirmed. It asks for a confirmation ("Pay table B1?", "Total 8.00."); new pieces that were not sent are named there (a warning) and discarded after paying. Then it returns to `/waiter/tables`. A bill that was paid meanwhile is reported and the view reloads.
7. **Note** (0.85): instead of paying, somebody pays later. `POST /api/orders/bills/:id/note` `{ name }` (roles `waiter`, `admin`; `name` 1 to 100 characters after trimming, else 400 `orders.invalidNote`) closes the open bill like paying does (same transaction, same guards `orders.bill.paying`, same errors), with status `noted`, the time, the user and the name. After the commit `orders.bill.noted` (`NotedBill`) is announced; `output` prints a receipt that names who pays later.
   - **A part of the bill** (0.94): `lines: [{ lineId, qty }]` as in step 6 (same checks and errors, `name` still required). Only those pieces are noted, as a noted bill of its own with its own name, time and user (same guards `orders.bill.paying` with the part's total, event `orders.bill.noted` with the part's lines); the rest stays open. So any mix works at a table with several groups, in any order: groups that pay now and groups that are noted, each taking its pieces, and the last group takes what is left (as a whole bill, paid or noted). The note panel offers the same choice of items as the pay panel ("Pay only some items" is shared); after a part is noted the waiter stays on the bill and a line says what was noted for whom.
   - A noted bill is no revenue and counts for nobody. The table is free; it does not hold up closing the till.
   - `GET /api/orders/noted` (admins) → `{ bills: NotedBillSummary[] }`, not paid yet, oldest first. `POST /api/orders/noted/:id/settle` (admins) marks one paid (404 `orders.billNotFound`, 409 `orders.notNoted`): from then on it is revenue of that moment, with the name kept (`PaidBillSummary.payer`). Nothing is announced, so no second receipt.
   - Client: **Note** next to **Pay** opens a field "Who pays?" and **Save note**. Admins have the page `/admin/noted` (menu entry) with **Mark as paid**, which asks first.
8. **Move or join** (0.98): guests change tables or join another group. `POST /api/orders/bills/:billId/move` `{ tableId }` (roles `waiter`, `admin`) → `{ bill: { id, tableId }, joined }`.
   - One transaction: the bill exists (404 `orders.billNotFound`) and is open (409 `orders.billPaid`, also for `noted` and `merged`); the table is a different one (400 `orders.sameTable`), exists (404 `orders.tableNotFound`) and is active (409 `orders.tableUnavailable`); no `tableId` is 400 `orders.invalidMove`; the guards `orders.bill.moving` (`{ billId, fromTableId, toTableId, intoBillId }`) may refuse (a `Reject` becomes 409).
   - **A free table** gets the bill itself: same id, same lines, only `tableId` changes; the old table is free (its next order opens a fresh bill).
   - **A table with an open bill** gets the lines (same ids) after its own: `position` continues after its last place, also one that a cancellation removed. The orders of the old bill point to the joined one (`orders_orders.billId`), and the old bill is closed as `merged` with `mergedInto`: no revenue, not noted, no receipt, read-only, counts for nobody (reports, the noted list and the till's check for open bills only know `paid`, `noted` and `open`). A join cannot be undone; paying a part (step 6) is how a group leaves a joined bill.
   - After the commit `orders.bill.moved` (`BillMoved`: `billId`, `intoBillId`, `fromTable`, `toTable` with labels, `orderIds` of the moved bill's orders). Like sending an order, it sends no live message: another phone shows the change when it loads the table list or the bill again. An order whose answer was lost and that is sent again after its bill moved gets 409 `orders.orderConflict` (its table is another now), like any order with other content; the phone that moves a bill refuses while an order of it is unconfirmed.
   - **Client:** **Move** in `bill.footer.actions` (order 20) with an open bill, disabled while an order is unconfirmed. A sheet shows the other active tables as tiles ("Open bill" where there is one); a question follows ("Move the bill of B1 to B2?", or "B2 has an open bill. Join the bills of B1 and B2?" naming both totals); then the waiter lands on the bill of the new table. In the history the old table's bill is replaced by the menu of the new table (`/waiter/t/:tableId`) and the bill comes on top, so Back leads to the new table's menu. The unsent draft of this phone goes along (lines with the same item and note join); drafts on other phones stay. Without an open bill, **Move** is also offered when this phone's draft of the table has items: then only the draft moves (the question reads "Move the unsent items of B1 to B2?"), no request is made, and the table's own draft joins the target's.
   - **Discounts** (0.101, 13.11): a discount on a row goes along with its pieces when a part is moved; one on the whole bill is a row of its own.
   - **Only some items** (0.99): `lines: [{ lineId, qty }]` in the body, as for paying a part (same checks and errors: 400 `orders.invalidParts`, 404 `orders.lineNotFound`, 409 `orders.partTooMany`); all pieces chosen is the whole move. The chosen pieces go to the target table: a **new open bill** when it has none, otherwise they are **added to its open bill** after its last place. A line that moves whole keeps its id; of a line that moves in part the pieces are copied to a line of the receiving bill (same item, price, note and order, new id) and taken off the old one. The old bill stays open with the rest. Answer `{ bill: { id, tableId }, joined, rest: { id } | null }`: `bill` holds the moved pieces, `rest` is the old bill (null for the whole move). The guard `orders.bill.moving` gets `lineIds` (null for the whole bill); the event `orders.bill.moved` has `lines` (the moved pieces) and `orderIds` of the orders that moved completely (nothing of them stays), so the kitchen relabels only those tickets. An order whose pieces are on two bills points to one of them (`orders_orders.billId`, as when paying a part): sending it again later gets 409 `orders.orderConflict`. Client: **Move** opens the sheet with **Move only some items**: the sent rows and this phone's unsent lines with − and +, the total, then the table tile; the question names what moves ("Move part of the bill of B1 to B2?", "4 pieces, 14.00. They become an open bill on B2. The rest stays on B1."), the chosen unsent items go along (`DraftService.moveParts`), and after a part the waiter stays on the bill with a line "Moved 2 pieces to B2." Only unsent items chosen: no request. Choosing everything is the whole move of 0.98.
   - `kitchen-display` (13.5a): on the event the open tickets of the moved orders show the new table and "was B1" (`KitchenTicket.movedFrom`, collection schema 2). Nothing is printed.
9. Sent lines are read-only. Without the `cancellations` module they cannot be changed afterwards.

### 13.4 `stock`

- Collection `stock_levels`: `itemId`, `quantity` (`null` = unlimited, which is also the default when the field is left blank).
  - One record per item, whose **id is the item's id** (`itemId` is stored too, unique), so the guard can count it down with `adjust(itemId, 'quantity', …)`. An item without a record is unlimited as well.
  - API under `/api/stock` (reading: logged in; writing: role `admin`): `GET /levels` (`{ levels }`: the items with a limited quantity), `GET /levels/:itemId` (`{ level }`, `quantity: null` when unlimited), `PUT /levels/:itemId` with `{ quantity }`: a whole number from 0 to 1,000,000, or `null` or `""` for unlimited (a blank form field). Errors: 400 `stock.invalidQuantity`, 404 `stock.itemNotFound` (checked through `catalog@1`). Every change emits `stock.changed` (`{ itemId, quantity }`).
  - `stock@1` (types in `@mcrs/shared`, `stock.ts`): `getLevel(itemId, tx?)` → `{ itemId, quantity }` and `listLevels()` (the limited ones).
- Guard on `orders.order.sending`: for every limited line `adjust(itemId, 'quantity', -qty, { min: 0 })` inside the transaction. Any failure rejects the whole order.
  - Lines of the same item (for example with different notes) are added up first; unlimited items are not touched. Too few left: `Reject('stock.soldOut', { itemId, remaining })` (409 for the client); the order's transaction rolls back what was taken for its other lines, so it is all or nothing. A repeated order id (13.3, step 5) runs no guards and reserves nothing again.
  - `stock.changed` for the reserved items is emitted from a listener on `orders.order.sent`, which only comes after the commit; a refused order announces nothing. The bill view says "Only N × Item left" when `remaining` is above 0, otherwise that the item is sold out.
- **Choices share the stock of their item** (0.86, 13.1): only the item has a level (`PUT` for a choice: 400 `stock.choice`). Reserving, restocking, `stock.changed` and the sold-out filter count a choice on `parentId` (a refusal also carries the item's `name` for the message), which the order's guard payload, lines (`orders_lines` schema 2) and cancelled lines carry.
- **Also uses** (0.90): an item or choice can name one other item whose stock every ordered piece takes too, one portion each ("Schnitzel with chips" uses "Chips"); an item's setting holds for its choices without one of their own. `GET`/`PUT /api/stock/uses/:itemId` (`{ usesId }`, `null` for nothing; admins; 400 `stock.invalidUses` for itself, its own item or a choice, 404 `stock.itemNotFound`), `GET /api/stock/targets` (the items with a limited quantity). Collections `stock_uses` (part of the export, section schema 2) and `stock_taken` (what each order took, so a cancellation gives back exactly that). Reserving, refusing (naming the used item), restocking, `stock.changed` and the sold-out filter count both. An item whose choices are all sold out shows as sold out. The field is in the item form and, through the slot `catalog.choice.form.field`, in the form of a choice.
- Filter on `catalog.items.list`: `quantity === 0` becomes `available: false, unavailableReason: 'sold-out'`.
  - Filters run synchronously (section 8), so the stock module keeps the limited levels in memory: loaded in `start()`, updated after every committed change (setting a level, an order that was sent). The guard never relies on this copy; it counts down in the storage inside the transaction, so a level that changed a moment ago can at worst show an item as available that the guard then refuses.
  - An item that is unavailable for another reason keeps that reason. Only the waiter list (`listOrderables`) is filtered; the admin lists and `/api/stock/levels` show the real numbers.
  - The waiter screens show such an item greyed out with **"Sold out"** instead of `(No longer available)`, so waiters can tell an empty stock from a switched-off item.
- **Quantity field** in the catalog's item form (slot `catalog.item.form.field`, 11.2): the catalog knows nothing about stock; the field is there only when the stock module is installed. It shows the item's level (empty = unlimited), stops the save for anything but a whole number from 0 to 1,000,000 or empty (`stock.quantityInvalid`), and after the form saved the item it saves the level with `PUT /api/stock/levels/:itemId`, only when it changed. A new item left empty stays unlimited without a request.
- Listens to `orders.order.cancelled` and restocks (setting `restockOnCancel`, default `true`): after the cancellation's commit, the cancelled pieces of every item with a limited quantity go back (one transaction per item), followed by `stock.changed`; unlimited items are left alone. The value comes from `settings@1` (optional; admins switch it in the section "Stock" on the settings page) and otherwise from the module's config block. `false` suits kitchens where cancelled food is usually already prepared.
- Emits `stock.changed`; `live` pushes it so other phones update at once.

### 13.5 `output`

- Listens to `orders.order.sent`, `orders.bill.paid` and `orders.bill.noted` (0.85: the receipt carries `payer`), creates jobs (`order-ticket`, `receipt`). Types in `packages/shared/src/output.ts`.
- Targets implement the multi-provider capability `output.target@1`. A module provides a capability only once, so a driver of several devices (several printers) provides `output.targets@1` instead (0.79, also multi): `OutputTargetSource { targets(): Promise<readonly OutputTarget[]> }`. `output` reads both, the lists anew for every job, so a printer added on the settings page gets jobs at once; a list that cannot be read is logged and skipped.

```ts
export interface OutputTarget {
  id: string;
  kind: 'printer' | 'display' | string;
  accepts: Array<'order-ticket' | 'receipt' | 'closing-report'>;
  send(job: OutputJob): Promise<void>;
}
export interface OutputJob {
  id: string;
  type: 'order-ticket' | 'receipt' | 'closing-report';
  createdAt: string;
  table: { id: string; label: string };
  billId: string;
  orderId?: string; // order-ticket
  lines: Array<{ itemId; name; qty; priceCents; note; path: string[] }>; // path: category names
  totalCents?: number; // receipt
  paidAt?: string; // receipt
}
```

- **Closing report** (0.115, #230): on `till.report.requested` every target that accepts `closing-report` gets one job with `closing` (the `TillClosing`; no table, bill or lines; the delivery shows `#<number>`). Rules with `job: 'closing-report'` choose the targets; without such a rule all of them get it, also when there are rules for other jobs. `escpos-printer` accepts it and prints it in its own language on 58 or 80 mm (`closingReport()` in `@mcrs/shared`).
- **Routing rules** (global setting `rules` of `output`, edited on `/admin/output`): `{ target, job, category? }`. Without any rule, every target gets every job it accepts. With rules, a target gets only what its rules for that job type send: without `category` every line, with `category` the lines whose category or sub-category has that name (any case). A receipt always goes whole. A target without lines gets nothing. Example: `{ target: 'bar', job: 'order-ticket', category: 'Drinks' }`.
- **Receipts** (0.107, #243): the global settings `receiptOnPay` and `receiptOnNote` (default true) say whether paying or noting a bill makes a receipt job; `receiptCopies` (default 1, 1 to 5) how many jobs each target gets, each with its own id and delivery. Order tickets are never affected and the routing rules apply as before. Where a receipt must be handed out (`docs/fiscal-requirements.md`), `receiptOnPay` has to stay on; the admin page says so. No receipt is kept for printing later.
- **Delivery** runs after the commit and never holds up an order: every target gets its job at the same time; a rejection is logged and kept. `GET /api/output/targets` and `GET /api/output/deliveries` (the last 100, newest first, with `status` and `error`) are for admins; with `live@1` admins get `output.changed` after each delivery. The admin page shows targets, rules and deliveries.
- Drivers (ESC/POS printer, kitchen display page with its own `display` role) are separate modules.
- **`kitchen-display`** (13.5a): an output target (`id: 'kitchen-display'`, `kind: 'display'`, order tickets only) that stores the tickets it gets (collection `kitchen-display_tickets`) and shows them at `/display`, the home of the area for the role `display`. Large tiles, oldest first: table, items with quantities, notes, minutes since sending (red from 15 minutes, or as set below). "Done" deletes a ticket for good (`POST /api/kitchen-display/tickets/:id/done`; of two screens at the same moment the second gets 404 `kitchen-display.notFound`), so the collection only holds open tickets; done tickets that versions up to 1.1.0 kept (soft delete) are deleted once at the start; `GET /api/kitchen-display/tickets` lists the open ones (roles `display` and `admin`). Changes are pushed as `kitchen-display.changed` to `display` and `admin`. What it shows is decided by the routing rules of `output`, for example only "Food".
  - **Late tickets** (0.113, #247): global settings of the module: `lateAfterMinutes` (default 15, 1 to 240; the tile turns red from this minute), `warnAfterMinutes` (absent: none; a yellow step before, has to be smaller, else the guard `settings.values.saving` refuses with 409 `kitchen-display.warn.invalid`) and `showMinutes` (default true: the age on the tile). Admins edit them in the section **Kitchen** of the settings page. The screen reads them from `GET /api/kitchen-display/config` (`display`, `admin`) → `{ lateAfterMinutes, showMinutes, warnAfterMinutes }` and again on `settings.changed`.
  - **Cancellations** (0.87): on `orders.order.cancelled` the open ticket keeps the cancelled pieces, crossed out and marked, next to what is still to make, and is marked as changed; a ticket cancelled completely stays until Done. Job lines carry `lineId` for this. Printers print nothing: the waiter tells the kitchen.
- **`escpos-printer`** (13.5b): the reference driver for ESC/POS network printers, for as many printers as its settings list (0.79). It provides `output.targets@1`: every printer is a target (`id` = the printer's name, `kind: 'printer'`, order tickets and receipts), so the routing rules send for example Drinks to `bar` and Food to `kitchen`. Global setting `printers` (up to 20): `name` (letters, digits and `-`, up to 32, unique; the target id), `host` (IP or host name; empty = not set up), `port` (default 9100, the raw port), `paperWidth` (58 or 80 mm, 32 or 48 characters per line) and `language` (`en` or `de`, for the printed words). The earlier single-printer fields (`host`, `port`, `paperWidth`, `language` at the top level) still work while there is no `printers` list: they are one printer named `printer`, so existing rules keep working. Order tickets print the table and the items in large type with notes; receipts the items with prices and the total, the same item from several orders on one line (`mergeLines()`). Code page WPC1252 (umlauts, €), partial cut at the end. A failure (no address, not reachable, no answer within 5 s) rejects the job with a readable reason, so `output` logs it and shows it to the admins; orders are never held up. `POST /api/escpos-printer/test/:name` (admin) prints a test page on one printer (404 unknown name, 409 no address, 502 failed); its section on the settings page lists the printers with **Test print** and **Remove** each, and **Add a printer**.

### 13.6 `reports`

Uses only the `orders@1` contract (`listPaidBills`, `listNotedBills`) for the bills; it never reads the orders collections. Categories (the top level of an item's path) come from `catalog@1`, waiter names from `AuthProvider.findUser` (optional in `auth@1`; it also finds deactivated and deleted users).

- `GET /api/reports/summary?from&to&tz` (admins) → `{ report: Report }` (`packages/shared/src/reports.ts`): bills, pieces and revenue in total, and rows (`key`, `name`, `pieces`, `bills`, `revenueCents`) per **day** (by when the bill was paid, counted in the time zone `tz`, oldest first), **item**, **category**, **waiter** (who sent the line) and **table** (highest revenue first). `name` is null for what is no longer known (removed table, item no longer in the catalog, unknown user). `from`/`to` are ISO 8601 (to exclusive), at most 366 days; otherwise 400 `reports.invalidRange`.
- `GET /api/reports/export?…&format=csv|json` → the same report as a file `mcrs-report-<first day>.csv|json`. CSV: RFC 4180 with comma, UTF-8 with BOM, columns `group,key,name,pieces,bills,revenue`, a `total` row first, amounts with a decimal point; texts that start like a formula get a leading `'`.
- `/admin/reports` (menu entry): from and to (local days, quick choices Today, Yesterday, This month), totals, one grouping at a time, export links. With `?from&to` in the address (exact ISO 8601 times, 0.80) it shows that period instead ("Period: 30.11.2026, 18:00 – 23:40", **Choose days** returns to days).
- **Defaults** (0.110, #244): global settings of the module (`settings@1`), edited on `/admin/reports` under "What the page opens with": `defaultRange` (`today` | `yesterday` | `month`, default `today`), `defaultGroup` (`days` | `items` | `categories` | `waiters` | `tables`, default `items`) and `timeZone` (empty: the browser's). Days ("today", midnight to midnight, the grouping and the shown period) are counted in that zone, so a server or a browser elsewhere counts a day as the place does. A zone the platform does not know is refused by the guard `settings.values.saving` (409 `reports.timeZone.invalid`). Without a settings module: today, items, the browser's zone.
- **Noted bills** (0.85, 13.3 step 7): not part of any total or row above. `report.noted` lists those noted in the period and not paid yet, per name (`name`, `bills`, `totalCents`), highest first; the page shows them as "Noted, not paid yet" and the CSV adds `noted` rows. A noted bill that was paid later is revenue of the day it was paid, in every group but **waiter**.
- On every closing of the till (13.10) the module puts a link **Report** to that period (slot `till.closing.links`, 0.83; the first closing, which has no start: from a year before). It knows the till only through the slot and `TILL_CLOSING`; without the till module nothing fills the slot.
- **Tips** (0.89, 13.3 step 6): not revenue and not in any row above. `report.tips` has the sum and the tips per waiter who took the payment (`key`, `name`, `tipCents`), highest first; the page shows them as "Tips" and the CSV adds a `tip-total` and `tip` rows.
- Removing the module affects nothing else.

### 13.7 `cancellations`

Adds a **Cancel** action to the sent lines of an open bill (slot `bill.line.actions`) for waiters and admins. A dialog asks how many pieces (for a row of several pieces) and why (free text up to 200 characters, or a quick reason: wrong item, wrong table, guest changed their mind, complaint).

- The bill view gives each sent row a `BillLineContext` (`BILL_LINE`, `billLineInjector` in `@mcrs/core-client`): `lineIds` (all stored lines behind a merged row, see 13.3), `itemId`, `name`, `qty`, `priceCents`, `note`.
- `POST /api/cancellations` `{ lineIds, qty, reason }` (roles `waiter`, `admin`) → `{ cancelled: OrderCancelled }`. The bill is changed by `orders` (`orders@1` `cancelLines`, 7.3), in one transaction: all lines exist (404 `orders.lineNotFound`) and are on one open bill (409 `orders.billPaid`), they have enough pieces (409 `orders.cancelTooMany`), the request is valid (400 `orders.cancelInvalid`), and the guards `orders.order.cancelling` (`{ billId, tableId, lineIds, qty, reason, userId }`) agree (a `Reject` becomes 409). The pieces are taken from the newest line first; a line at 0 is removed. The audit record is written in the same transaction; after the commit `orders.order.cancelled` (`OrderCancelled`: `billId`, `tableId`, `reason`, `userId`, `cancelledAt`, `lines` with `qty` cancelled and `left`) is announced.
- Audit log `cancellations_log`: one record per line that lost pieces: bill, table, line, order, item, name, price, qty, reason, user id, user name at the time, time. Never changed. `GET /api/cancellations/log?billId=&from=&to=` (admin): newest first, at most 200; `from` (included) and `to` (excluded) are optional ISO 8601 times, broken ones are 400 `cancellations.invalidPeriod`. The admin page `/admin/cancellations` lists it; with `?from&to` in the address (`from` may be left out: everything until `to`, 0.81) it shows exactly that period ("Period: …"), with **Show all** to go back. On every closing of the till the module puts a link **Cancellations** to that period (slot `till.closing.links`, 0.83; the first closing: only `to`).
- **Rules** (0.106, #241): the global settings of the module (`settings@1`): `waitersMayCancel` (default true; false: only admins, 403 `cancellations.notAllowed`, and waiters see no **Cancel**), `waiterMinutes` (absent: no limit; 1 to 1440: waiters cancel only pieces of orders sent in the last N minutes, 409 `cancellations.tooLate`; admins have no limit), `onlyQuickReasons` (free text off, 400 `cancellations.reasonNotAllowed`; ignored while no list is saved or it is empty) and `quickReasons` (up to 30, absent: the four translated reasons). A line is as old as its order, also after it moved to another table: the module passes `sentAfter` to `cancelLines`, which takes pieces only from such orders (409 `orders.cancelTooLate`). `GET /api/cancellations/config` (`waiter`, `admin`) → `{ mayCancel, onlyQuickReasons, quickReasons }` for this user. The feature `cancellations.use` (11.7, default on) switches **Cancel** off for everybody; the server refuses with `features.off`. `/admin/cancellations` has the rules and the quick reasons (add, rename, move, remove) above the log.
- With the module `till` (13.10) the module adds a guard `till.closing` that puts `figures.cancellations = { count, cents }` (pieces and value cancelled in `check.period`) into the check. The closing keeps it, and the till page shows it through the slot `till.closing.figures`. Without `till` nothing happens; closings made before keep no figures.
- Cancelled pieces leave the bill, its total and the reports. Removing the module makes sent lines read-only again: `orders` has no cancel route of its own.

### 13.8 `pwa`

- Client-only. Service worker for app files, plus an **offline queue** that retries idempotent `POST`s (order sending) when the connection returns. Declares `"provides": ["service-worker@1"]` (0.83), which tells the core that the client registers a worker (9).
- **Installable** (0.70): the module adds `<link rel="manifest" href="/pwa/manifest.webmanifest">`, an apple-touch icon and the theme colour at start; manifest and icons (192, 512, maskable 512) are its public files (`modules/pwa/public/`, served at `/pwa/`). Where the browser offers it (`beforeinstallprompt`), its settings section shows **Install as app**.
- **App files** (0.70): the Angular service worker (`@angular/service-worker`). `apps/client/ngsw-config.json` (production builds only) prefetches the app (index, scripts, styles) and keeps language files, icons and `/pwa/` on first use; `/api` is never cached and never a navigation. The module registers `ngsw-worker.js` only in a production build on HTTPS or `localhost`, once the app is stable (at the latest after 30 s). Builds always contain `ngsw-worker.js` and `ngsw.json`; without the module nothing registers them and the page has no manifest.
- **Offline queue** (0.71): the contract `REQUEST_QUEUE` in `@mcrs/core-client` (`requests`, `enqueue({ id, url, body, label })`, `results`); `pwa` provides it. Requests are kept in IndexedDB (`mcrs-pwa`, store `queue`) and sent again, oldest first, with the same body, on `online`, when the app becomes visible, and on a timer (5 s doubling up to 1 min); the first one without an answer stops the round. A 2xx or a refusal (4xx except 401, 408, 429) leaves the queue and goes to `results`; no answer, 5xx, 401, 408 or 429 keeps it (attempts counted). The top bar (`shell.topbar.right`) shows "⟳ n" while requests wait (its label says what waits); a tap sends now. The queue works without the service worker, also on plain HTTP.
- **Switch** (0.112, #246): the feature `pwa.offlineQueue` (11.7, default on). Off: `RequestQueue.enabled()` is false, so an order without an answer is not handed over and the bill shows **Send again** as without the module; what waits already is still sent and answered. It only concerns the app: the server has nothing to refuse, and the service worker and installing are not affected.
- Orders use it (13.3): an order without an answer is handed to the queue (its id makes resending safe). The bill says it will go out by itself. When the queue's answer arrives, also after the app was closed: accepted takes the lines off the draft and reloads the bill; refused keeps the lines, drops the pending order and shows why on the bill (for example "Cola is sold out"). An answer for another id than the table's pending order is ignored. Without `pwa` the waiter taps "Send again" as before.
- Requires HTTPS or `localhost`; on plain HTTP it reports "not available" in its settings section ("App", device scope, everyone). The section says "Ready" only when a worker is active for the page ("Getting ready" until then), "Not active in this build" for development builds, and offers **Check for updates** and, when a new version is ready, **reload**.
- **Kill switch** (0.72): the handshake answer has `serviceWorker` (true when a client module provides `service-worker@1`, as `pwa` does). When it is `false`, the core (`ServiceWorkerCleanup` in `@mcrs/core-client`) unregisters every service worker of the origin and deletes the Angular service worker's caches (`ngsw:…`); a page that a worker still controlled is loaded once more (flag `mcrs.swCleanupReloaded` in session storage, so never in a loop). Only after a successful handshake: offline, or with an older server that sends no flag, nothing is removed. IndexedDB (the offline queue) is left alone. So removing the module really does give a plain, cache-free app on the next load.

### 13.9 `import-export`: see section 15.

### 13.10 `till`

Closing the till (Kassenabschluss, 0.80): an admin ends the current period, for example at the end of the day. Words in the app: "Close the till" / "Kassenabschluss", never tied to events, so it fits a restaurant as well as a club's festival.

- `POST /api/till/closings` `{ force?: boolean }` (admins) → 201 `{ closing: TillClosing }` (`packages/shared/src/till.ts`: `id`, `from` (the closing before, `null` for the first), `to`, `closedBy { id, name }`, `openBills`, `backup` (file name or `null`), `figures` (0.81: what modules added, by module id, `{}` when none)). Steps:
  1. The guards `till.closing` run as a check (payload `TillClosingCheck { force, period { from, to }, openBills: { count }, figures }`, nothing is written; `period` is the one that ends now, a guard adds what it knows about it to `figures` under its own module id). `orders` refuses while bills are open: 409 `orders.openBills` with `details { count, tables }` (table labels in the order of the tables), unless `force`; then it counts them in `openBills.count`. Open bills stay open and count in the next period once they are paid (reports go by the time of payment).
  2. Backup through `backup@1` (optional). A failure is 502 `till.backupFailed`, and nothing is closed. Without the capability the closing records `backup: null`.
  3. One transaction: the guards again, then the record (`till_closings`, never changed, with `figures`). When someone else closed the till in between: 409 `till.changed`. After the commit `till.closed` (payload `TillClosing`), and with `live@1` `till.changed` to admins.
- **Closing report** (0.115, #230): every closing has a running `number` (1, 2, 3, …, never reused; earlier closings are numbered in their order at the first start; `till_closings` schema 3). After the check and before the closing is stored, the till asks every provider of `till.figures@1` (`ClosingFiguresProvider { id, figures(period) }`, multi) and keeps the answer in `figures[id]`; if one fails, nothing is closed (502 `till.reportFailed`). `reports` provides `figures.reports` (`ClosingRevenue`: bills, pieces, revenue, per category, per who took the payment, tips per waiter, noted and unpaid). A capability and not the guard, because the guard runs inside the transaction and `orders` cannot be read there. With the setting `printReport` (default on) the till announces `till.report.requested` after the closing. Admins: `POST /api/till/closings/:id/print` (202, the same event) and `GET /api/till/closings/:id/report?format=txt|csv|json&lang=en|de` (file `mcrs-closing-<number>-<date>.<ext>`; TXT is the printout on 48 characters, CSV RFC 4180 with BOM and `section,name,value`); 404 `till.notFound`. The page shows the number, **Print** and the downloads.
- **Automatic backup** (0.115, #230): settings `autoBackupAt` ("HH:MM" in the server's local time, empty = off) and `autoBackupKeep` (1 to 365, default 30). Once a minute the till backs up through `backup@1` (`backUp({ automatic: true })`, then `prune(keep)`, which deletes only older automatic copies, `mcrs-auto-*.db`) when no attempt was made since the last time of day set: so a server that was off makes it at its next start, and it is also made at once when first switched on. A failure is logged, shown on `/admin/till` with the last good time (`autoBackup { at, lastGood, lastError }` in `GET /api/till/closings`) and tried again the next day; collection `till_backup`; events `till.backup.done` and `till.backup.failed`, live `till.changed`.
- **Settings** (0.114, #248): global settings of the module, in the section **Close the till** of the settings page: `allowForce` (default true; false: `force` is refused with 403 `till.forceNotAllowed`, nothing changes, and the page offers no **Close the till anyway**) and `backupOnClose` (default true; false: no backup, the closing records `backup: null`).
- `GET /api/till/closings` (admins) → `{ closings, since, allowForce, backupOnClose }`: the last 100, newest first; `since` is when the current period started (`null`: never closed).
- Takes part only through hooks and events; nothing else changes: menu, users, tables, settings and bills stay. `kitchen-display` deletes all its tickets on `till.closed`, in one transaction. Without `orders` there is no check for open bills; without `kitchen-display` nothing is cleared; without `backup@1` there is no backup.
- `/admin/till` (menu entry): the current period, **Close the till** → a confirmation ("A backup is made first") → closed, with the backup's name. When bills are open it names the tables and offers **Close the till anyway**. Below, the closings with period, who closed, bills that stayed open, the backup, and the slots `till.closing.figures` and `till.closing.links` (11.2), where other modules add what they know of the period: `cancellations` its pieces and value and a link **Cancellations** to `/admin/cancellations?from&to` (13.7), `reports` a link **Report** to `/admin/reports?from&to` (13.6). The till asks for no module by its id (0.83; before, it looked for `reports` and `cancellations` in the client's module list).
- `reports` (13.6) shows an exact period given in the address (`?from&to`, ISO 8601) instead of the chosen days, with **Choose days** to go back.
- Removing the module changes nothing else.

### 13.11 `discounts`

A percent or an amount off some pieces of a row or off the whole bill, with a reason (0.101, #228), by waiters and admins. The bill is changed by `orders` (`orders@1` `addDiscount` and `removeDiscount`); this module checks who may do what and keeps the audit log.

- **A discount is a line.** It is stored in `orders_lines` (schema 3: `kind`, `reason`, `forLineIds`) with `kind: 'discount'`, `itemId: 'discount'`, `name` and `reason` the reason, `qty: 1`, a **negative** `priceCents` and, for a discount on a row, `forLineIds`, the lines it belongs to (none for one on the whole bill). It sits in an order of its own (`orders_orders`), so every line has one; for the reports it counts for the waiter of what it discounts (the whole bill: the waiter of the bill's first order). So paying, receipts, the bill's total and the guards need no special case: the total is the sum of all lines. `BillLine` has `kind?`, `reason?` and `forLineIds?`; `mergeLines` never merges discount lines. A percent is turned into an amount when it is given (rounded half up, in whole cents) and stored as that amount; later changes to the bill do not change it.
- **Giving** (`orders@1` `addDiscount`, one transaction): the bill is open (404 `orders.billNotFound`, 409 `orders.billPaid`). **On a row**: `lineIds` (all lines behind a merged row) and `qty` pieces (taken from the oldest line first); they exist and are no discount lines (404 `orders.lineNotFound`, 409 `orders.discountTooMany`). **On the whole bill**: neither. A `percent` (a whole number 1 to 100) or an `amountCents` (from 1), never both, and a reason of 1 to 200 characters, else 400 `orders.discountInvalid`. The amount is at most what the pieces cost less the discounts that are on those lines already (the whole bill: what it comes to now, so it is never below 0.00) and, for a waiter, at most `maxPercent` of it: 409 `orders.discountTooHigh`. The guards `orders.bill.discounting` (`{ billId, tableId, amountCents, reason, userId }`) may refuse; then the line is stored and `record` runs in the same transaction; after the commit `orders.bill.discounted` (`DiscountAdded`) is announced.
- **Removing** (`removeDiscount`): only on an open bill (404 `orders.discountNotFound`, 409 `orders.billPaid`); `orders.discount.removed` follows the commit.
- **Cancelling** (13.7): a discount on a row is never more than what is left of the lines it belongs to. After pieces are cancelled it shrinks to it and goes away at nothing (`orders.discount.adjusted`, `DiscountAdjusted`), in the same transaction. Discount lines have no **Cancel**; they are taken back with **Remove**.
- **Parts of a bill** (13.3 steps 6 to 8): a discount on a row **goes along with its pieces**. Paying, noting or moving a part takes its share of the discount: `discountShare(amount, chosen, total)` in `@mcrs/shared`, rounded half up, all of it for all pieces. A discount that is shared moves whole or is split into two lines, each pointing at the lines it belongs to. The server and the screens use the same function (`partTotalCents`), so the amount shown is the amount booked. A discount on the whole bill is a row of its own in "Pay only some items", "Note only some items" and "Move only some items", chosen like an item; choosing everything that can be named is the whole bill. A discount on a row cannot be named (404 `orders.lineNotFound`).
- **API** (module `discounts`): `POST /api/discounts` `{ billId, lineIds?, qty?, percent? | amountCents?, reason }` (waiters and admins) → `{ discount }`; `DELETE /api/discounts/:id` → `{ removed }`; `GET /api/discounts/config` → `DiscountConfig` (what the settings mean for this user: `mayGive`, `maxPercent`, `onlyQuickReasons`, `quickReasons`); `GET /api/discounts/log?billId=&from=&to=` (admin) → `{ entries }`, newest first, at most 200 (400 `discounts.invalidPeriod`).
- **Settings** (global, admins; `configSchema`): `waitersMayGive` (default true; false: 403 `discounts.notAllowed` for waiters, who then do not see the actions), `maxWaiterPercent` (1 to 100; empty: no limit; admins never have one), `onlyQuickReasons` (default false; true: another reason is 400 `discounts.reasonNotAllowed`), `quickReasons` (up to 30, default Staff, Helper, Complaint, Invitation). The feature `discounts.use` (11.7) switches the module off for everybody: 403 `features.off`.
- **Audit log** `discounts_log`: one record for every discount given, removed or made smaller (`action`, `discountId`, bill, table, lines, kind, percent, amount, base, reason, user id and name at the time, time). Never changed.
- **Receipts and reports:** `OutputLine.kind` (13.5): the receipt prints a discount as its own line, "Discount: Staff -3.00" ("Rabatt" on a German printer), never merged; order tickets have none. `reports` (13.6): the revenue (total, days, waiters, tables) is **after** the discounts, items and categories show it **before** them; a discount is no piece; `report.discounts` has the sum and per reason (highest first), the CSV `discount-total` and `discount` rows.
- **Till** (13.10): the guard `till.closing` adds `figures.discounts = { count, cents }`: what was given in the period less what was removed or became smaller (a removal in a later period than the discount counts there); the till page shows it through `till.closing.figures`.
- **Client:** the slot `bill.line.actions` gets **Discount** on an item row and **Remove** on a discount row; `bill.footer.actions` gets **Discount on the bill**. A dialog asks for the pieces (a row), Percent or Amount, the number and the reason (the quick reasons as buttons, free text unless the admin switched it off), shows "-13.50 · new total …", and does not accept more than the pieces cost or, for a waiter, the limit. `/admin/discounts` (menu entry): the rules, the quick reasons (add, rename, move, remove) and the log. German texts use "Sie".
- Removing the module leaves existing discount lines in the bills and receipts as they are; nobody can give or remove one any more.

---

## 14. Data conventions

- **IDs:** UUIDv7 strings, may be generated by clients.
- **Time:** ISO 8601 in UTC.
- **Money:** integer cents; currency code from `mcrs.config.json`.
- **Names:** collections and tables are prefixed `<moduleId>_`; routes live under `/api/<moduleId>/`.
- **Ownership:** a module only reads and writes its own collections (the core enforces it, 7.1). Other data is reached through contracts.
- **Deleting:** `remove` is a soft delete; lists hide deleted records; `purge` is explicit, admin only, and asks for the password again.
- **Uniqueness** (such as table labels) applies to non-deleted records only.

---

## 15. Import and export (JSON)

Container format:

```json
{
  "format": "mcrs-export",
  "version": 1,
  "created": "2026-10-06T12:00:00Z",
  "fingerprint": "c01d8e5a3b92",
  "modules": {
    "catalog": { "version": "1.0.0", "schema": 2, "checksum": "sha256:…", "data": {} },
    "stock": { "version": "1.0.0", "schema": 1, "checksum": "sha256:…", "data": {} }
  }
}
```

- `fingerprint` is the first 12 characters of the installation's fingerprint (section 9). `schema` is the module's `schemaVersion` (1 without one).
- Each module with `exportable: true` provides the multi capability `export.section@1` (`packages/shared/src/export.ts`): `moduleId`, `exportData()`, `importData(data, mode, tx)` and `migrate(data, fromSchema)`. The import calls `migrate` first when the file's `schema` is older, then `importData` inside the import's transaction. A section of a module that is not `exportable`, or an `exportable` module without a section, is left out of the file and logged.
- Modules that keep their data in collections use `collectionSection()` from `@mcrs/core-server`: the section is `{ <collection>: [records] }` with the active records (the id and the declared fields; `createdAt`, `updatedAt` and `rev` start fresh on import). `replace` deletes every record of the collections first; `merge` inserts new ids and overwrites known ones. Exportable today: `auth` (users, with their password hashes), `settings`, `catalog`, `tables` and `stock`. A section with `sensitive: true` (`auth`) is only in the file when the admin asks for it. Bills (`orders`) are not exported.
- `checksum` is `sha256:` and the hex SHA-256 over the canonical JSON (keys sorted, no spaces) of `data` (`checksumOf()`). It detects accidental damage, not deliberate edits. An HMAC signature can be added later as an optional feature.
- **Export:** `GET /api/import-export/export` (admin) answers with the file as a download: JSON, but named `mcrs-export-<date>.mcrs` with the media type `application/vnd.mcrs+json`, so it is recognised as an MCRS export (the import's file picker offers `.mcrs` files); the page `/admin/import-export` links to it. Sensitive sections (the users) are left out unless the request has `?sensitive=true`: the page has a box "Include sensitive data", off by default, that adds it and shows a warning.
- **Import runs in two steps:**
  1. **Dry run:** `POST /api/import-export/dry-run` with the file as the body (`application/octet-stream`, so the core's 100 kB JSON limit does not apply; the module's own limit is `maxFileMb`, default 20; larger: 413 `import.tooLarge`). Nothing is written. The answer (`ImportReport`) has a `token`, `sameInstallation` (same fingerprint) and a status per section: _compatible_, _needsMigration_ (older schema; migrated already during the dry run), _incompatible_ (newer schema, or the migration failed), _checksumFailed_, _notInstalled_ (skipped), _missingInFile_ (left unchanged). `importable` is false when any section is incompatible or has a bad checksum; such a file is not imported at all (409 `import.notImportable`). Not an export file: 400 `import.invalidFile`.
  2. **Confirmation:** `POST /api/import-export/import` with `{ token, mode, includeSensitive?, password }`. The admin's password is checked again through `auth@1`'s `checkPassword` (wrong or missing: 403 `import.passwordRequired`). The token belongs to that admin, is used once and expires after 30 minutes (410 `import.expired`). The import then runs in one transaction: `importData` of every section, then every section's `checkImport` (auth: an active admin must remain, else 409 `auth.lastAdmin`); anything that throws undoes all of it. Afterwards `afterImport` (stock reloads its in-memory levels) and `live.reset`, so every open screen loads its data again. Mode: `replace` or `merge`.
- Sections for modules that are not installed are never imported, only reported. Sensitive sections (users) are only imported with `includeSensitive`; the page offers a box for it when the file has such a section.
- Admin only.

---

## 16. Security summary

| Topic         | Decision                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------ |
| Passwords     | argon2id, configurable minimum length                                                                  |
| Session       | JWT in `HttpOnly` cookie, 12 h sliding, revocable through `tokenVersion`                               |
| CSRF          | Double-submit token header plus Origin check                                                           |
| Brute force   | Rate limit per IP and user, also re-entered passwords; generic errors                                  |
| Authorization | Mandatory `access` on every route, enforced on the server                                              |
| Transport     | `Secure` cookie flag configurable for plain-HTTP local networks                                        |
| Headers       | `helmet`, CSP, body size limit                                                                         |
| Data          | Soft delete by default, purge needs password                                                           |
| Modules       | Namespaced routes, events, hooks and collections (enforced by the core), locked registry while running |

---

## 17. Testing

- **Vitest** for client and server (already configured by the Angular CLI scaffold).
- **Contract conformance suites** in `packages/shared/conformance`, for example `runStorageConformance(factory)`. Anyone writing a replacement for `storage@1` (or any other contract) runs the suite against their module. `createMemoryStorage()` in `@mcrs/shared/conformance` is a storage module that keeps everything in memory and passes the suite; it is the reference, and a stand-in for tests of other modules. A module that passes is a valid drop-in.
- **Core tests:** loader errors (missing capability, duplicate provider, cycles), fingerprint stability, handshake diff, mandatory route access, guard rollback.
- **API tests** with `supertest`: login, rate limit, CSRF rejection, idempotent order sending, concurrent sends of the last item (exactly one succeeds).
- **Load tests for orders** (`modules/orders/server/hammer.test.ts`), over HTTP, each against the in-memory storage and against SQLite on a real file: 40 sends of the same order id at once store one order (one 201, the others 200, one event); among 30 parallel orders, the ones a guard rolls back leave no order, line or bill behind; 30 orders to the same table at once end up in one open bill with every line and the places 0, 1, 2, … of the bill without gaps or doubles; 20 orders for the last piece of a stock sell it once; paying while orders arrive loses no line, and the paid total matches the paid bill's lines.
- **Client tests:** slot rendering with and without contributing modules, URL-based back navigation from the bill to the sub-category.
- **Removal tests** (`npm run test:removal`, `tools/removal-test.mjs`, also in CI): for every module of `mcrs.config.json` the real server is started once without it (fresh data folder, free port, API only). When another module then lacks a capability that only the removed one provided, or a required capability is gone, the start has to fail with the loader's message (`needs "<capability>", but no installed module provides it` / `MCRS needs a module that provides "<capability>"`); then it is started again without the module and everything that needs it, which has to work, unless that takes a required module with it. Otherwise the server has to start and pass a smoke test: health, first-run setup, login, and where the modules are there, a menu with an item, a table, sending an order, the bill and paying. The script also fails when a module imports another module's code (only the packages are shared), tests included (0.83): they play other modules' parts with stand-ins (guards and events run as the other module would, a slot's context provided by hand). The only exception is the load tests of orders above, which also run against `storage-sqlite` (`ALLOWED_TEST_IMPORTS`). The core (`src` of the apps, the packages) imports no module at all: only the generated client module list names them (0.83).
- **Client removal** (0.83, part of `npm run test:removal`): for every module with a client part, the client module list is generated for the config without it (into a temporary folder; the real generated files stay), and nothing of the module may be left in the client: not in `clientModules` or `clientModuleVersions`, not among the language files, the public files or the boot scripts, while every other client module stays. The client is not type-checked once per module: the files of a removed module stay on disk, so a client without it can only break through an import, which the import checks above find.

---

## 18. Roadmap

| Milestone | Content                                                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| M0        | Restructure the repo into the workspace layout; Express skeleton with proxy for `ng serve`                      |
| M1        | `core-server`: config, loader, registry, fingerprints, router with access rules, events/hooks, error format     |
| M2        | `storage@1` contract, conformance suite, `storage-sqlite`                                                       |
| M3        | `auth` with CSRF and rate limiting; `core-client` shell, slots, module generator, handshake and mismatch screen |
| M4        | `settings` (cog, module overview), `dialogs`                                                                    |
| M5        | `catalog` and `tables` (admin side)                                                                             |
| M6        | `orders` (waiter flow, sending, paying, idempotency)                                                            |
| M7        | `stock`, SSE/`live`, sold-out display                                                                           |
| M8        | `back-button`, `theme`, `i18n`, `reorder`                                                                       |
| M9        | `import-export`, `output`, `reports`, `cancellations`                                                           |
| M10       | `pwa` and the HTTPS options                                                                                     |

---

## 19. Open decisions

1. **Dialogs:** this draft makes `dialog@1` a hard requirement of the modules that use popups, with no fallback in the core. The alternative is a small native `<dialog>` fallback in the core.
2. **Mismatch policy default:** `block` (safer) or `warn`.
3. **Draft location:** the draft bill lives on the client. If two waiters regularly share one table at the same time, a server-side draft would be better.
4. **Restock on cancel:** default `true`; food that is already prepared may argue for `false`. It is one switch for all items (0.69); a per-category choice could follow.
5. **Sent lines without `cancellations`:** read-only. Who may cancel: waiters and admins (decided for 0.68); stricter rules go into the guard `orders.order.cancelling`.
6. ~~**Password hashing library:** `argon2` needs a native build; bcrypt is the fallback if installation on the target device is a problem.~~ Decided: argon2id from `node:crypto` (Node.js 24.7 and later), no native build and no fallback needed (12.1).
7. **Capability versioning:** strict major version matching (this draft) versus semver ranges.
8. **Fiscal rules:** none implemented (see non-goals).
9. **Global settings in the client** (0.83): `GlobalSettings` of `@mcrs/core-client` knows the routes of the module `settings` (12.2), so a replacement has to keep that id. The way that follows the capability rule (5) would be a client contract `GLOBAL_SETTINGS` in `@mcrs/core-client` (like `DIALOG_SERVICE`, 11.6), provided by the client part of the module that provides `settings@1`; the modules with global sections inject it and list `settings@1`, as they do already. Not done yet: it changes an API that module authors use.

---

## 20. Changelog

| Version | Changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0.116   | Settings page (12.2): sections can be moved; **Set all to default** with a question on admin sections, `DELETE /api/settings/:moduleId` and `_features`; "Features" is now "My Features".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 0.115   | Closing report and scheduled backup (13.10, 13.5, #230): numbered closings, `till.figures@1`, job type `closing-report`, export as TXT, CSV and JSON, automatic daily backup with pruning.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.114   | `till` (13.10, #248): settings `allowForce` and `backupOnClose`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.113   | `kitchen-display` (13.5a, #247): settings for when a ticket is late, a warning before it, and the age on the tile; `GET /api/kitchen-display/config`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.112   | `pwa` (13.8, #246): switch `pwa.offlineQueue`; `RequestQueue.enabled()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.111   | Admin defaults for theme and language (11.4, 11.5, 12.2, #245): `x-public` settings, `GET /api/settings/_public`, `AdminDefaults`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.110   | `reports` (13.6, #244): default period, grouping and time zone for days.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.109   | `catalog` (13.1, #242): switch `catalog.choices` for item choices in the admin screens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 0.108   | Features screen (11.7): hidden while logged out, **Set all to default**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.107   | `output` (13.5, #243): settings for receipts on paying and noting, and their copies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.106   | Cancellation rules (13.7, #241): who may cancel, time limit, quick reasons, feature `cancellations.use`; `cancelLines` takes `sentAfter`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 0.105   | `orders` (13.3, 11.7, #240): switches for tip and change, **Note** and line notes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.104   | Features screens (11.7): toggle switches instead of On/Off and Allowed/Default buttons; the admin's two boxes say their state in the title.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.103   | Personal settings (12.2, 11.7, #237): scope `user` for sections, `PersonalSettings`, `GET/PUT/DELETE /api/settings/_me`, collection `settings_user`, live message `settings.me.changed`; `live.publish` takes `userIds`; `auth` announces `auth.user.deleted`; theme, language and the feature choices follow the person.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 0.102   | Quick notes (13.3, #229): the setting `quickNotes` of `orders`, `GET /api/orders/quick-notes`, buttons in the note dialog, `/admin/quick-notes`; the guard `settings.values.saving` and the live topic `settings.changed` of the settings module; `DraftItem.categoryId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 0.101   | Discounts (13.11, #228): new module `discounts`, discount lines in `orders_lines` (schema 3), `orders@1` `addDiscount` and `removeDiscount`, shares in parts, shrinking on cancel; reports, receipts and the till show them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 0.100   | Feature switches (11.7, 12.2): `provideFeature`, `FeatureFlags`, `GET/PUT /api/settings/_features`, `features@1`, the sections "Features"; first features of `orders` (move, pay and note a part, clear all, the unsent marker); `SettingsSection.available`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 0.99    | Move only some items of a bill (13.3, step 8): `lines` in the move request, new or joined bill on the target, the rest stays open; `rest` in the answer, `lineIds` in the guard, `lines` in the event; the sheet chooses items; unsent items in part.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.98    | Move a bill to another table or join two bills (13.3, step 8): `POST /api/orders/bills/:id/move`, status `merged`, `orders_bills` schema 5, guard `orders.bill.moving`, event `orders.bill.moved`, kitchen tickets show the new table (13.5a).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 0.97    | Back from the reports and the cancellations log returns to the till (11.3); "Not sent" badge on table tiles (13.2, 13.3); "Clear all" for the new lines of a table (13.3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.96    | Optional prices (13.1): an item without a price, a choice that uses the price of its item; no price means not orderable (`no-price`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.95    | Reorder (11.2): the grip sits after the arrows; on the admin home page an entry and its controls are one box.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 0.94    | Noting a part of a bill (13.3, step 7): `lines` in the note request; any mix of paying and noting groups at one table.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 0.93    | Paying a part of a bill (13.3, step 6): `lines` in the pay request, a part becomes a paid bill of its own; `BILL_CONTEXT.sentLines` (11.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.92    | Admin home page (11.2, 11.3): the entries can be moved by the admin, in one column, with the controls of `reorder`; the order is kept per browser. `ListRow.vertical` makes the arrows ▲ ▼.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.91    | Reorder (11.2): the grip and drag and drop work on touch screens too, not only with a mouse or pen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 0.90    | Stock (13.4): an item or choice also uses the stock of another one; slot `catalog.choice.form.field` (11.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 0.89    | Paying (13.3, 13.6): amount received, change and tip; `tipCents`, `orders_bills` schema 4, tips per waiter in reports.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 0.88    | Theming (11.4): a forced theme sets `color-scheme`, so native controls follow it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 0.87    | Kitchen display (13.5a): cancelled pieces stay on the ticket, crossed out; `OutputLine.lineId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.86    | Item choices (13.1) with their own name and price that share the stock of their item (13.4): `parentId` on items, orderables and order lines, choice screens for admins and waiters.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.85    | Noted bills (13.3 step 7): note instead of paying, `orders.bill.noted`, `/admin/noted`, `listNotedBills`, receipt with `payer`, noted amounts in reports.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 0.84    | Password fields get an eye button that shows the password while held down (`PasswordInput`, 11.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.83    | Modularity gaps closed: every module gets its own view of `storage@1`, which refuses the collections of other modules (5, 7.1, 14, 16); closings of the till get the slot `till.closing.links`, which `reports` and `cancellations` fill, instead of checks for their ids (11.2, 13.6, 13.7, 13.10); the handshake's `serviceWorker` comes from the client capability `service-worker@1` that `pwa` declares (6.2, 7, 9, 13.8); a module that replaces `settings` keeps its id (12.2, open decision 9); module boot scripts (`client/boot.js` into `/boot.js`), the theme's now in its module (11.1, 11.4); tests use stand-ins for other modules, and the removal test checks the imports of tests and of the core and the client without each module (17); the tables of sections 5, 7 and 13 follow the `module.json` files, checked by `tools/spec-tables.test.mjs`. |
| 0.82    | Review fixes: `createId()` keeps the order within a millisecond (7.1); `orders` answers 400 for ids the storage refuses and puts new lines after cancelled ones (13.3); `auth` counts re-entered passwords toward the login limit and hashes outside transactions (12.1, 16); `kitchen-display` deletes done tickets (13.5a); update: port check also for HTTPS.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.81    | Cancellations of a period (13.7, 13.10): the log takes `?from&to` (also in the address, with **Show all**); the guard `till.closing` carries `period` and `figures`, the closing keeps them; slot `till.closing.figures` with `TILL_CLOSING`; the till links to the cancellations of each closing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.80    | Close the till (Kassenabschluss, 13.10): new module `till` (guard `till.closing`, event `till.closed`, `/admin/till`); `orders` refuses closing while bills are open unless forced; `kitchen-display` clears on `till.closed`; `storage-sqlite` provides `backup@1`; `reports` shows an exact period from the address.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 0.79    | Several ESC/POS printers (for example kitchen and bar): new multi capability `output.targets@1` (a module's changing list of targets), read by `output` for every job; `escpos-printer` keeps a list `printers`, each a target named by its name, with a test print each (`POST /api/escpos-printer/test/:name`); the earlier single printer counts as the printer `printer`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 0.78    | Navigation: the back button goes one level up (parent), the bill keeps returning where it was opened from (`data.back: 'history'`); the "MCRS" title leads to the area's start page (`AREA_START`); a second press on the cog returns to the previous page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.77    | Continuous delivery: tag `vX.Y.Z` → release workflow (checks, package with built app, smoke test, GitHub release); `update-mcrs.cmd`/`tools/update.mjs` (backup, download, checksum, install keeping config and data, dependencies, rollback with `--version`); core-server declares `ajv` and `semver`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.76    | Module author's handbook (`docs/module-authors.md`) with the example module `daily-special` (not installed by default); catalogue: the cancel guard and event are run by `orders` (since 0.68); `display` route area in 11.1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 0.75    | Production: `npm run build` + `npm start` (server through tsx, no bundle), `start-mcrs.cmd`/`.sh`, `npm run backup` (SQLite online backup, `--keep`), `docs/deployment.md`, release notes, version 1.0.0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 0.74    | Required modules enforced at start (`REQUIRED_CAPABILITIES`: storage, auth, settings); removal tests for every module (`npm run test:removal`, in CI): clear refusal or start with smoke test (login, menu, order, payment); no module may import another.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.73    | Server serves the built client (`clientDir`) and can speak HTTPS (`https`: cert and key); no inline critical CSS in production builds (CSP); `docs/https.md` compares plain HTTP, mkcert, Caddy and a real domain.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.72    | Kill switch (13.8): handshake `serviceWorker`; without `pwa` the core unregisters service workers, deletes `ngsw:` caches and reloads a controlled page once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 0.71    | Offline queue (13.8): `REQUEST_QUEUE` contract, IndexedDB queue in `pwa` with retries and top-bar indicator; orders hand unanswered orders to it and show refusals.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 0.70    | `pwa` module (13.8): web manifest and icons, Angular service worker (`ngsw-config.json`, production, HTTPS or localhost), settings section with status, install and updates; modules' `public/` files served at `/<id>/` (11.5).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.69    | Stock restocks after cancellations (13.4): listener on `orders.order.cancelled`, setting `restockOnCancel` (configSchema, settings section), `stock.changed` afterwards.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.68    | Cancellations (13.7): `orders@1` `cancelLines` with guard `orders.order.cancelling` and event `orders.order.cancelled`, `BillLineContext` for `bill.line.actions`, module `cancellations` with reason dialog, audit log and admin page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 0.67    | `orders` provides `orders@1` (`listPaidBills`, `PaidBillSummary`); optional `AuthProvider.findUser`; module `reports` (13.6): summary per day, item, category, waiter, table; CSV and JSON export.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.66    | Bill view (13.3) and printed receipts (13.5) show the same item from several orders as one line (`mergeLines()`); stored lines stay one per order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.65    | Module `escpos-printer` (13.5): ESC/POS network printer as output target, settings for address, port, paper width and language, test print.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.64    | User page (12.1): `/admin/users` with create, edit (role checkboxes `waiter`, `admin`, `display`), activate, deactivate, reset password and delete; the admin's password in a dialog; auth needs `dialog@1`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 0.63    | Area `display` (11.1, 12.1) for the role `display`; module `kitchen-display` (13.5): stored tickets, live board, Done.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 0.62    | Output (13.5): `OutputJob`, routing rules as global setting (default: everything to every accepting target), deliveries with failures, admin page; `PaidBill.lines`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.61    | Export file extension `.mcrs` (JSON inside, `application/vnd.mcrs+json`). Import (15): dry run with report and token (file as raw body, `maxFileMb`), confirmation with the password again (`AuthProvider.checkPassword`), one transaction, `checkImport`/`afterImport`, users only when asked for, `live.reset`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 0.60    | Export (15): sensitive sections (`ExportSection.sensitive`, `auth`) only with `?sensitive=true`, ticked on the export page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.59    | Import and export (15): container with fingerprint and per-module schema, `export.section@1` (multi), `collectionSection()`, canonical-JSON checksum, admin download; exportable: auth, settings, catalog, tables, stock.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 0.58    | Reorder by dragging (11.2): grip on fine pointers, CDK drag and drop on the tiles, one request per drop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.57    | Reorder module (11.2): move buttons in `list.row.controls`, the slot as a row of its own in the tiles; it needs no server part.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.56    | Translation (11.5): German for every module and the core, keys for core screens, auth and dialogs, `check:i18n`, translation guide.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 0.55    | Translation (11.5): English in `i18n/en.json`, `use()` and fallback, language files copied by the generator, the `i18n` module without Transloco.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 0.54    | Theme module (11.4): Appearance section, `data-theme` per device, boot script against a flash of the wrong palette.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 0.53    | Theming (11.4): tokens `on-danger`, `backdrop`, `shadow`; the core sets `data-mcrs-module` on pages and slot contributions; styling guide.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.52    | Back button (11.3): history depth, `data.parent` with parameters, area home as fallback, start pages without it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.51    | Live updates (10): `catalog.changed`, `tables.changed`, `stock.changed` from the modules; waiter screens reload quietly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.50    | Realtime client (10): `LiveService` with `on`, `changes`, `status`, reconnect with backoff and resume, closed on logout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.49    | Realtime (10): `live@1` from the core, wire format, roles on resume, ring buffer of 200 and `live.reset`, shutdown.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 0.48    | Quantity field (13.4): stock's field in the item form through `catalog.item.form.field`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.47    | Sold-out filter (13.4): levels kept in memory for the synchronous filter, other reasons kept, "Sold out" on the waiter screens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.46    | Reserving stock (13.4): guard details, `remaining` in `stock.soldOut`, `stock.changed` after the commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.45    | Stock levels (13.4): record per item with the item id, API under `/api/stock`, `stock@1` with `getLevel` and `listLevels`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.44    | Testing (17): load tests for orders (parallel sends, rollbacks, same table, last piece, paying while sending).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 0.43    | Paying (11.2, 13.3, step 6): pay endpoint, guard and event payloads, `orders_bills` v2, `BILL_CONTEXT` for `bill.footer.actions`, Pay with confirmation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.42    | Idempotent sending (13.3, step 5): 200 for an identical repeat, 409 `orders.orderConflict`, pending order on the client with "Send again".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.41    | Sending (13.3): body and limits, order of the checks, error codes, `SentOrder` as answer and event payload; orders needs `catalog@1`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.40    | Notes on draft lines (13.3): note dialog, lines kept apart by note, one piece can get its own note; orders needs `dialog@1`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 0.39    | Bill bar and bill view (11.2, 13.3): slot `shell.bottom`, `GET /api/orders/bills/:tableId`, `orders_orders` and `orders_lines`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.38    | Draft bill (13.3): `DraftService` with local storage, `ORDER_DRAFT` in core-client, tap feedback on item tiles.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.37    | Waiter screens (13.1): addresses below a table, `GET /categories/:id/orderables`, greyed and disabled unavailable entries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.36    | Table selection (13.2, 13.3): `GET /api/orders/tables`, `/waiter/tables` with open bills highlighted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.35    | Environment variables (4.2): `MCRS_CONFIG`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.34    | Order (11.2, 13.1, 13.2): `list.row.controls` gets `LIST_ROW` with `move()`, on every admin row; stable order by `sortOrder`, then creation time.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 0.33    | Tables module (13.2): label rules, API under `/api/tables`, event, `tables@1`, admin list; the waiter's table page comes with orders.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.32    | Edit and delete (13.1): row actions, confirmation, deleting a category with its contents, `rev`/`ifRev` and `catalog.conflict`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.31    | Deactivation (13.1): Available switch, inherited unavailability, greyed look; unavailable items cannot be ordered.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.30    | Item form (13.1): create and edit, messages as keys, `FORM_FIELD_HOST` for fields of other modules (11.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.29    | Catalog admin screens (13.1): addresses, tiles, "+" dialogs, typing prices; dialogs focus the first field of the content (11.6).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.28    | Catalog data and API (13.1, 7.3): collections, two levels, validation, endpoints, deleting, reorder, events; `listOrderables` request optional.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.27    | Dialogs (11.6): `dialog@1` contract in shared, tokens in core-client, `dialogs` module on the Angular CDK, sizes and the sheet on small screens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.26    | Module overview (12.2): `GET /api/settings/_modules`, no config blocks, section order, copy on plain HTTP, phone layout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.25    | Device and global settings (12.2): storage key, `GET`/`PUT /api/settings/:moduleId`, validation and errors, `settings@1`; `ctx.modules` in the module context (6.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.24    | Settings module (12.2): `/settings`, section contract in core-client, visibility rules, lazy accordions, `CURRENT_USER`; first `TranslateService` with `provideTranslations` and the `t` pipe (11.5); `settings@1` is the server side (7).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.23    | A session that ends while the app is open returns to `/login` (12.1); modules can contribute HTTP interceptors (11.1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 0.22    | Login screen and areas (11.1, 11.3, 12.1): area home pages and fallbacks, `AREA_ACCESS` guards, route `canActivate`, setup on `/login`, `/` redirect, password change, logout in the top bar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 0.21    | Client side of the handshake (9): app initializer, `CLIENT_API`, mismatch screen instead of the page, Reload and Continue anyway, failure does not stop the app.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 0.20    | Client module generator (11.1, 4.1): when it runs, default export of `client/index.ts`, import forms, skipped and missing modules, `clientModuleVersions`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.19    | Client shell (11.1, 11.2, 11.4): `provideClientModules`, route areas and conflicts, start page, slot outlet and order, token file and new tokens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 0.18    | User management and change-password (12.1): endpoints, `tokenVersion` rules, re-entered password, last active admin.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.17    | CSRF (12.1, 10, 10.2): enforced by the core for all modules, cookie details, `csrf.badToken` and `csrf.badOrigin`, handshake exception.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 0.16    | Login rate limiting (12.1): lockout length, config keys, 429 `auth.tooManyAttempts`, parallel attempts, memory only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.15    | Sessions (12.1): JWT details, validity rules, sliding refresh, `sessionHours`, key file, login/logout/me answers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 0.14    | First-run setup (12.1): `GET /api/auth/setup-status`, `POST /api/auth/setup` with 409 `auth.setupDone` once a user exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 0.13    | `auth` users and passwords (12.1): argon2id from `node:crypto`, username and role rules, open decision 6 decided; `storage-sqlite` migrations and several processes (12.3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 0.12    | `storage-sqlite` on `node:sqlite` (12.3); using collections before `migrate()` and shared storage checks (7.1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.11    | Storage details every module has to get the same (7.1), the storage conformance suite and the in-memory reference storage (17).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.10    | Storage contract (7.1): exact behaviour of every operation, `migrate()`, options with `tx`, error codes, collection and field rules, `createId()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 0.9     | Handshake and health endpoints (9): request limits, answer with `api` and full fingerprints, what is never revealed, warning once per mismatch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 0.8     | Route registry with mandatory access rules, error format with codes, request ids, logging and security headers (10); `ModuleRoutes` in the context (6.2); async `AuthProvider` (7.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.7     | Events and hooks (8): ownership rules, priority, outbox, `Reject`, typed payloads; `ModuleEvents` and `ModuleHooks` in the context (6.2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 0.6     | Server module entry, lifecycle order, capability rules, error handling and shutdown (6.2); `dataDir` and `getAll` in the module context.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.5     | Fingerprint details (sorting, encoding, shared SHA-256) and the registry freeze (6, 9).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 0.4     | Added the dependency rules (6.1): capability providers, optional dependencies, start order and cycles.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 0.3     | Added the resolution rules for module sources (4.1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 0.2     | Added module sources (`path` and `package`) with the trust warning (4.1), environment variables (4.2) and the CI workflow in the repository layout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 0.1     | First complete draft.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
