# MCRS - Modular Cash Register System

[![CI](https://github.com/Philip44-0/mcrs/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Philip44-0/mcrs/actions/workflows/ci.yml)
[![License: GPL v2](https://img.shields.io/badge/License-GPL_v2-blue.svg)](LICENSE)

A modular cash register and order system for clubs, voluntary fire brigades and similar events.
Waiters take orders on their phones, administrators manage the menu, the tables and the stock, and
everything beyond a small skeleton is a replaceable module.

> **Status:** in development. Milestones M00 to M06 are done: the core, storage, login, settings,
> dialogs, the menu, the tables and ordering work. Stock and live updates (M07) are next. Not ready
> for a real event yet.

## What works today

- First-run setup: the first visitor creates the first administrator; after that everybody logs in.
- Administrators manage users (through the API for now), build the menu (categories,
  sub-categories and items with prices and an optional remaining quantity), define tables, switch
  entries off and on, and edit or delete them. Items with nothing left show as sold out, and sending
  an order takes its quantities at once. Open waiter screens follow such changes live.
- Waiters pick their table (tables with an open bill stand out), walk the menu (unavailable items
  are greyed out) and tap items into a draft bill that survives a refresh. A bill bar at the bottom shows the total
  and opens the bill, where new lines can be changed with plus and minus and get notes such as
  "no onions", send them as one order (safely, even when the connection drops) and close the bill
  when the guests pay.
- A settings page behind the cog, with per-device and global settings.
- The client refuses to run against a server with different modules and says why.

## What it will do

- One login for waiters and administrators, with separate areas for each role.
- Administrators build the menu (categories, sub-categories, items with prices and optional stock
  limits), define tables and arrange the order of everything.
- Waiters pick a table, tap items to build the bill, add notes, send orders and settle the bill.
- Works on a phone first and on a desktop as well.
- Live updates: a sold-out item is greyed out on every phone within moments.
- Light and dark mode, selectable language (English by default).

## Modular by design

Only a small **skeleton** is fixed: the module loader, the contracts, events and hooks, the API
router and the Angular shell. Everything else is a **module** that can be removed or rewritten:
catalog, tables, orders, stock, reports, cancellations, printing, translations, themes and more.
Modules talk to each other through contracts, events and hooks and never touch each other's data.

The full design is in the [specification](docs/specification.md). To write a module of your own,
start with the [module author's handbook](docs/module-authors.md). Module authors also find the
styling rules and design tokens in the [styling guide](docs/styling.md), and how texts and
languages work in the [translation guide](docs/translating.md). MCRS speaks English and German.

## Repository layout

```
mcrs/
  apps/
    client/      Angular app (the user interface)
    server/      Express server: reads mcrs.config.json and starts the modules
  packages/
    shared/      Contracts and types shared by client and server
    core-server/ Module loader, capabilities, events and hooks, HTTP layer (CSRF), storage contract
    core-client/ Angular shell, slot system, client module registration and design tokens
  modules/       Modules: storage-sqlite (database), auth (users, sessions, login screen),
                 settings (cog and settings page), dialogs (popups), catalog (what is for sale), tables,
                 orders (bills, the waiter's table selection), stock (remaining quantities),
                 back-button (the back button in the top bar), theme (light, dark or like the device),
                 i18n (other languages and the language picker), reorder (move entries in lists),
                 import-export (the whole setup as one file), output (tickets and receipts to
                 printers and displays), kitchen-display (the kitchen's screen),
                 escpos-printer (a receipt and ticket printer), reports (what was sold), cancellations
                 (cancelling sent lines, with a log), pwa (install as an
                 app, app files kept on the device); daily-special is the handbook's example
                 (not installed by default)
  tools/         gen-client-modules.mjs: the client's module list from mcrs.config.json
  docs/          Specification and guides
```

This is an npm workspaces monorepo: one `npm install` in the root sets up everything.

## Requirements

- [Node.js](https://nodejs.org) 24 (LTS), 24.7 or later: passwords are hashed with the argon2id that is
  built into Node.js, so nothing native has to be compiled
- npm 11 (comes with Node 24; the exact version is pinned in `package.json`)

## Getting started

```
git clone https://github.com/Philip44-0/mcrs.git
cd mcrs
npm install
```

### Development

Run both sides in two terminals from the repository root:

```
npm run dev:server    # Express on http://localhost:3000, restarts on changes
npm run dev:client    # Angular on http://localhost:4200, /api is proxied to Express
```

Open <http://localhost:4200>. The request <http://localhost:4200/api/_core/health> returns the
server status through the proxy.

On the first start, `/login` shows the **setup**: the first account becomes an administrator. Do it
right away, before the server can be reached by others, because whoever comes first becomes the
admin. The database and the secrets (such as the session signing key) are kept in `data/` (the
`dataDir` in `mcrs.config.json`, not committed). Deleting `data/` starts over.

### Configuration

`mcrs.config.json` in the repository root says which modules are installed, the port and the data
folder (see section 4 of the [specification](docs/specification.md)). Remove a module from the list
and both the server and the client run without it. `MCRS_CONFIG=<file>` selects another config file.

The client only contains the modules listed in `mcrs.config.json`. Before the client starts, builds,
tests or lints, `tools/gen-client-modules.mjs` writes that list to
`apps/client/src/app/modules.generated.ts` (not committed). After changing `mcrs.config.json` while
`dev:client` runs, run `npm run gen:modules` (or restart `dev:client`). The same step copies the
modules' language files (`i18n/*.json`) to `apps/client/src/i18n.generated/` (not committed).

The server port can be changed with the environment variable `PORT` (default `3000`). For local
development you can put it into `apps/server/.env`, which is not committed:

```
PORT=3100
```

### Build and run

```
npm run build                    # builds the app and checks the server
npm start                        # runs MCRS (or double-click start-mcrs.cmd on Windows)
npm run backup                   # copies the database into backups/, also while MCRS runs
```

The server serves the built app itself (`clientDir` in `mcrs.config.json`), so phones in the network
open `http://<address of the machine>:3000`. It runs the TypeScript sources through tsx, also in
production, so the modules' server parts need no build step of their own.

Setting it up in a restaurant (address, firewall, wifi client isolation, autostart, backups,
updates with `update-mcrs.cmd`): [docs/deployment.md](docs/deployment.md). HTTPS, which the
installable app needs: [docs/https.md](docs/https.md). What is in a release:
[docs/release-notes](docs/release-notes); how one is made (a tag `vX.Y.Z` publishes it):
[docs/releasing.md](docs/releasing.md).

### Checks

```
npm run lint            # ESLint
npm run typecheck       # TypeScript, including test files (tsc --noEmit)
npm run format:check    # Prettier (use `npm run format` to fix)
npm test                # unit tests (run once, no watch mode) and the language check
npm run test:removal    # starts the server once without each module (about a minute)
npm run check:i18n      # only the language check: every language has every text
```

The same checks run on every push in [GitHub Actions](.github/workflows/ci.yml).

## Roadmap

The work is organised in eleven milestones (M0 to M10), each with its own issues:

- [Milestones](https://github.com/Philip44-0/mcrs/milestones)
- [Issues](https://github.com/Philip44-0/mcrs/issues)

## Contributing

Please read [CONTRIBUTING.md](docs/CONTRIBUTING.md) first. It explains branches, commit messages,
labels and the checks that have to pass.

## License

MCRS is released under the GNU General Public License v2.0 (GPL-2.0). See [LICENSE](LICENSE).
