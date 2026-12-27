# MCRS - Modular Cash Register System

[![CI](https://github.com/Philip44-0/mcrs/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Philip44-0/mcrs/actions/workflows/ci.yml)
[![Release workflow](https://github.com/Philip44-0/mcrs/actions/workflows/release.yml/badge.svg)](https://github.com/Philip44-0/mcrs/actions/workflows/release.yml)
[![Node.js](https://img.shields.io/badge/node-%E2%89%A524.7-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Downloads](https://img.shields.io/github/downloads/Philip44-0/mcrs/total)](https://github.com/Philip44-0/mcrs/releases)
[![Release](https://img.shields.io/github/v/release/Philip44-0/mcrs)](https://github.com/Philip44-0/mcrs/releases/latest)
[![Commits since release](https://img.shields.io/github/commits-since/Philip44-0/mcrs/latest)](https://github.com/Philip44-0/mcrs/commits/main)
[![License: GPL v2](https://img.shields.io/badge/License-GPL_v2-blue.svg)](LICENSE)

A modular cash register and order system for clubs, voluntary fire brigades, restaurants and similar
events. It runs on a PC or laptop on site; the waiters' phones are the order pads. Everything beyond
a small skeleton is a replaceable module.

> **Status:** version 1.15, all eleven milestones (M00 to M10) are done.
> MCRS is not a certified fiscal cash register; check your local rules before using it for
> commercial sales.

## What it does

- **Waiters** pick a table, tap items from the menu into a draft bill (with notes such as "no
  onions"), send it as one order and close the bill when the guests pay (with change and tip), or note who pays later. Several
  groups at one table can split the bill: each pays or notes its own items. Guests who change
  tables take their items with them (move a whole bill, join two, or move only some items). Notes can be
  tapped from a list of quick notes, and discounts go on some items or on the whole bill, with a
  reason. The same item from several
  orders shows as one line. Orders that get no answer wait on the phone and go out by themselves when
  the connection is back.
- **Kitchen and bar** get their tickets on a kitchen display (`/display`) and on an ESC/POS network
  printer, with routing rules (for example drinks to the bar printer, food to the kitchen screen).
- **Administrators** decide which functions are on at all and what waiters may change on their own
  phone (feature switches), keep the quick notes and the discount rules, manage users and roles, the menu (categories, sub-categories, items with choices,
  prices, stock with sold-out), tables and settings; see reports per day, item, category, waiter and table
  (CSV and JSON export); cancel sent lines with a reason and a log; close the till at the end of the
  day (backup first, a numbered closing report to print or download, the reports per closing); back up
  automatically every day; export and import the whole setup. Many functions can be
  set to fit the place: who may cancel or give discounts, receipts, the kitchen's late time, closing the
  till, the default appearance and language; every setting can go back to its default.
- Every phone follows changes live: a sold-out item is greyed out everywhere within moments.
- A waiter's own settings (theme, language, which functions they use) are saved on the server and
  follow them to every phone they log in on.
- Phone first, desktop too; light and dark mode; English and German; installable as an app (with
  HTTPS).
- The app refuses to run against a server with other modules and says why.

## Modular by design

Only a small **skeleton** is fixed: the module loader, the contracts, events and hooks, the API
router and the Angular shell. Everything else is a **module** that can be removed or rewritten:
catalog, tables, orders, stock, reports, cancellations, discounts, printing, translations, themes and more.
Modules talk to each other through contracts, events and hooks and never touch each other's data.
`npm run test:removal` proves on every change that each module can be taken out.

| Guide                                              | For                                                        |
| -------------------------------------------------- | ---------------------------------------------------------- |
| [Deployment](docs/deployment.md)                   | Installing and running MCRS on site, backups, updates      |
| [HTTPS](docs/https.md)                             | Plain HTTP, mkcert, Caddy or a real domain                 |
| [Module author's handbook](docs/module-authors.md) | Writing, testing and sharing a module                      |
| [Styling](docs/styling.md)                         | Design tokens and layout rules for module authors          |
| [Translating](docs/translating.md)                 | Texts and languages                                        |
| [Releasing](docs/releasing.md)                     | How a release is made                                      |
| [Fiscal requirements](docs/fiscal-requirements.md) | What a fiscal till needs and what MCRS lacks               |
| [Specification](docs/specification.md)             | The full design: contracts, events, every module           |
| [Contributing](docs/CONTRIBUTING.md)               | Branches, commits, labels and the checks that have to pass |

## Installing it on site

You need a Windows PC or laptop (a Raspberry Pi works too) with [Node.js](https://nodejs.org) 24 LTS.

1. Download `mcrs-vX.Y.Z.zip` from the [newest release](https://github.com/Philip44-0/mcrs/releases/latest)
   and unpack it, for example to `C:\mcrs`. The app is already built.
2. In that folder: `npm ci --omit=dev`.
3. Double-click `start-mcrs.cmd`, open `http://localhost:3000` and create the first administrator
   right away (whoever comes first becomes the administrator).
4. Phones open `http://<address of the PC>:3000`.

Updates: close MCRS, double-click `update-mcrs.cmd`. It backs up the database, installs the newest
release and starts MCRS again. Backups: `npm run backup`. Everything else (fixed address, firewall,
wifi client isolation, autostart, going back to an older version) is in the
[deployment guide](docs/deployment.md).

## Development

### Requirements

- [Node.js](https://nodejs.org) 24 (LTS), 24.7 or later: passwords are hashed with the argon2id that
  is built into Node.js, so nothing native has to be compiled
- npm 11 (comes with Node 24; the exact version is pinned in `package.json`)

### Getting started

```
git clone https://github.com/Philip44-0/mcrs.git
cd mcrs
npm install
```

Run both sides in two terminals from the repository root:

```
npm run dev:server    # Express on http://localhost:3000, restarts on changes
npm run dev:client    # Angular on http://localhost:4200, /api is proxied to Express
```

Open <http://localhost:4200>. On the first start, `/login` shows the **setup**: the first account
becomes an administrator. The database and the secrets (such as the session signing key) are kept in
`data/` (the `dataDir` in `mcrs.config.json`, not committed). Deleting `data/` starts over.

### Configuration

`mcrs.config.json` in the repository root says which modules are installed, the port, the data
folder, the built app (`clientDir`) and optionally HTTPS (see section 4 of the
[specification](docs/specification.md)). Remove a module from the list and both the server and the
client run without it; the required ones (`storage-sqlite`, `auth`, `settings`, `dialogs`) cannot go,
and the server says so. `MCRS_CONFIG=<file>` selects another config file.

The client only contains the modules listed in `mcrs.config.json`. Before the client starts, builds,
tests or lints, `tools/gen-client-modules.mjs` writes that list to
`apps/client/src/app/modules.generated.ts` and copies the modules' language and public files (all
not committed). After changing `mcrs.config.json` while `dev:client` runs, run `npm run gen:modules`
(or restart `dev:client`).

The server port can be changed with the environment variable `PORT` (default `3000`). For local
development you can put it into `apps/server/.env`, which is not committed and wins over the
config's `port`:

```
PORT=3100
```

### Build and run

```
npm run build                    # builds the app and checks the server
npm start                        # runs MCRS (or double-click start-mcrs.cmd on Windows)
npm run backup                   # copies the database into backups/, also while MCRS runs
```

The server serves the built app itself, next to the API. It runs the TypeScript sources through tsx,
also in production, so the modules' server parts need no build step of their own.

### Checks

```
npm run lint            # ESLint
npm run typecheck       # TypeScript, including test files (tsc --noEmit)
npm run format:check    # Prettier (use `npm run format` to fix)
npm test                # unit tests (run once, no watch mode), tool tests and the language check
npm run test:removal    # the server and the client's module list without each module (about a minute)
npm run check:i18n      # only the language check: every language has every text
```

The same checks run on every push in [GitHub Actions](.github/workflows/ci.yml). Pushing a tag
`vX.Y.Z` also builds, smoke-tests and publishes a release ([docs/releasing.md](docs/releasing.md)).

## Repository layout

```
mcrs/
  apps/
    client/      Angular app (the user interface)
    server/      Express server: reads mcrs.config.json, starts the modules, serves the app
  packages/
    shared/      Contracts and types shared by client and server, conformance suites
    core-server/ Module loader, capabilities, events and hooks, HTTP layer (CSRF, access rules)
    core-client/ Angular shell, slot system, client module registration and design tokens
  modules/       storage-sqlite (database), auth (users, sessions, login, user admin), settings
                 (cog and settings page), dialogs (popups), catalog (what is for sale), tables,
                 orders (bills, the waiter's table selection), stock (remaining quantities),
                 back-button, theme (light, dark or like the device), i18n (languages), reorder
                 (move entries in lists), import-export (the whole setup as one file), output
                 (tickets and receipts to printers and displays), kitchen-display, escpos-printer,
                 reports, cancellations, discounts, till (close the till), pwa (install as an app, offline
                 queue); daily-special is the handbook's example (not installed by default)
  tools/         gen-client-modules (the client's module list), check-i18n, removal-test, backup,
                 package and smoke-release (release package), update (the updater)
  docs/          Specification, guides and release notes
```

This is an npm workspaces monorepo: one `npm install` in the root sets up everything.

## Releases and roadmap

- [Releases](https://github.com/Philip44-0/mcrs/releases), with the notes in
  [docs/release-notes](docs/release-notes)
- [Milestones](https://github.com/Philip44-0/mcrs/milestones) and
  [issues](https://github.com/Philip44-0/mcrs/issues)

## Contributing

Please read [CONTRIBUTING.md](docs/CONTRIBUTING.md) first. It explains branches, commit messages,
labels and the checks that have to pass. To write a module, start with the
[module author's handbook](docs/module-authors.md).

## License

MCRS is released under the GNU General Public License v2.0 (GPL-2.0). See [LICENSE](LICENSE).
