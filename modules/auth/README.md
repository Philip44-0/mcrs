# auth

The default auth module: users and their passwords, and the capability `auth@1` (see
`packages/shared/src/auth.ts`). Required: MCRS does not start without a provider of `auth@1`.

Sessions (login, logout, the cookie), rate limiting, CSRF protection and the user management API come
in the next issues of milestone M03. Until then `auth@1` reports nobody as
logged in, so only public routes can be reached.

## Configuration

```json
{ "id": "auth", "path": "modules/auth", "config": { "minPasswordLength": 8 } }
```

- `minPasswordLength`: the fewest characters a password may have. Default 8, at least 8, at most 128.

## First-run setup

A fresh installation has no users. While that is so:

- `GET /api/auth/setup-status` answers `{ "needed": true }` (public).
- `POST /api/auth/setup` with `{ "username", "displayName", "password" }` creates the first user with
  the role `admin` and answers 201 `{ "user": { id, username, displayName, roles } }` (public). The
  usual rules for usernames and passwords apply; other fields in the body are ignored.

As soon as one user exists, `setup-status` answers `{ "needed": false }` and `setup` answers
409 `auth.setupDone`, for good. Two setups at the same moment create exactly one admin.

The setup is public because nobody can log in before the first user exists: whoever reaches the
server first becomes its admin. Do the setup right after installing, before the server is reachable
from a network you do not trust.

The client part (`client/`) has `SetupService` and the setup screen `SetupComponent`. The screen is
not routed yet: the login screen (issue #31) shows it while setup is needed.

## Users

Collection `auth_users`: `username`, `displayName`, `passwordHash`, `roles` (a list), `active`,
`tokenVersion` (raising it will log the user out everywhere) and `mustChangePassword`.

- Usernames are stored trimmed and in lowercase, so "Anna" and "anna" are the same user. They have 3 to
  32 characters: `a`-`z`, digits, `.`, `_` and `-`, starting with a letter or digit.
- Display names have 1 to 100 characters.
- Roles are an open set: lowercase letters, digits and `-`. A user has at least one, each once. This
  module defines `admin` and `waiter`; other modules may add their own.
- Passwords have at least `minPasswordLength` and at most 1024 characters (counted as characters, so
  an emoji is one).

## Password hashing

Passwords are hashed with **argon2id from `node:crypto`**, which is built into Node.js since 24.7.

- Cost: 19 MiB of memory, 2 passes, 1 lane: the minimum that OWASP recommends. One hash takes about
  25 ms on a desktop and a few times that on a Raspberry Pi.
- Stored in the PHC string format that other argon2 libraries use too:
  `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>` (16-byte random salt, 32-byte hash).
- A password is checked with the parameters stored in its hash, so the cost can be raised later
  without breaking old passwords. A hash that cannot be read counts as a wrong password.

### Why not the `argon2` or `bcrypt` package

The specification left this open (open decision 6): the `argon2` npm package is native code that
needs prebuilt binaries or a compiler on the target device, and bcrypt was the fallback. Node.js 24.7
added argon2 to `node:crypto`, so there is nothing to install or build, and argon2id stays the
algorithm. The same reasoning made `storage-sqlite` use `node:sqlite`.

### Installation

Nothing beyond Node.js itself:

- **Windows:** install Node.js 24 LTS (24.7 or later) from <https://nodejs.org>. No build tools,
  Python or Visual Studio are needed.
- **Raspberry Pi:** use a 64-bit Raspberry Pi OS (arm64) with Node.js 24 LTS (24.7 or later), for
  example from the official Linux arm64 download or the NodeSource packages. A Pi 3 or newer has
  enough memory: each login needs 19 MiB for a moment.
- Check with `node -p "typeof require('node:crypto').argon2"`: it has to print `function`.

## Tests

`npm test -w @mcrs/module-auth` runs the tests for hashing, users and the module, on the in-memory
storage from `@mcrs/shared/conformance`.
