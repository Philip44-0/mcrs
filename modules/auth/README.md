# auth

The default auth module: users and their passwords, sessions, the capability `auth@1` (see
`packages/shared/src/auth.ts`), and in the client the login screen. Required: MCRS does not start
without a provider of `auth@1`.

CSRF protection is not part of this
module: the core checks the `mcrs_csrf` token for every module's POST, PUT, PATCH and DELETE, login
and setup included (see the specification, section 12.1).

## Configuration

```json
{
  "id": "auth",
  "path": "modules/auth",
  "config": {
    "minPasswordLength": 8,
    "sessionHours": 12,
    "secureCookie": "auto",
    "loginAttemptsPerUser": 5,
    "loginAttemptsPerIp": 20,
    "loginWindowMinutes": 15,
    "loginLockoutMinutes": 15
  }
}
```

- `minPasswordLength`: the fewest characters a password may have. Default 8, at least 8, at most 128.
- `sessionHours`: how long a session lasts without requests. Default 12, at most 720.
- `secureCookie`: `"auto"` (default: the cookie is `Secure` when the request came over HTTPS), `true` or
  `false`. Plain HTTP on a local network needs `"auto"` or `false`. Behind a reverse proxy that ends
  TLS, the server sees plain HTTP, so use `true` there. Per setup: [docs/https.md](../../docs/https.md).
- `loginAttemptsPerUser`, `loginAttemptsPerIp`, `loginWindowMinutes`, `loginLockoutMinutes`: the login
  limits (see below). Defaults 5, 20, 15 and 15.

Every password field of the module has an eye button on its right: the password is visible only
while the button is held down.

## First-run setup

A fresh installation has no users. While that is so:

- `GET /api/auth/setup-status` answers `{ "needed": true }` (public).
- `POST /api/auth/setup` with `{ "username", "displayName", "password" }` creates the first user with
  the role `admin` and answers 201 `{ "user": { id, username, displayName, roles } }` (public). The
  usual rules for usernames and passwords apply; other fields in the body are ignored.

As soon as one user exists, `setup-status` answers `{ "needed": false }` and `setup` answers
409 `auth.setupDone`, for good, without hashing the password it was sent. Two setups at the same
moment create exactly one admin.

The setup is public because nobody can log in before the first user exists: whoever reaches the
server first becomes its admin. Do the setup right after installing, before the server is reachable
from a network you do not trust.

In the client, `/login` shows the setup screen while setup is needed.

## Sessions

- `POST /api/auth/login` with `{ "username", "password" }` (public) answers
  `{ "user", "mustChangePassword" }` and sets the cookie `mcrs_session`. A wrong password, an unknown
  user and an inactive user all get the same 401 `auth.invalidCredentials`, and unknown users still
  cost one hash, so neither the message nor the time tells whether a user exists.
- `GET /api/auth/me` (logged in) answers `{ "user", "mustChangePassword" }`.
- `POST /api/auth/logout` (public) removes the cookie (204).

The cookie holds a JWT (HS256) with `sub` (user id), `roles`, `tv` (tokenVersion), `iat` and `exp`. It is
`HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` as `secureCookie` says.

- A session counts while the token is valid, the user exists and is active, and `tv` is the user's
  current `tokenVersion`. Raising `tokenVersion` logs the user out on every device.
- Roles are checked against the database, so a changed role counts at once.
- Sliding: once half of the lifetime has passed, the next request gets a fresh cookie.
- The signing key (256 random bits) is made on the first start in `dataDir/secrets/auth-session.key`.
  Back it up with the database. Deleting it logs everybody out. A damaged key file stops the startup.

## Login limits

Guessing passwords is slowed down per username and per address:

- 5 failed logins for one username, or 20 from one address, within 15 minutes lock that username or
  address for 15 minutes.
- While locked, logins are answered with 429 `auth.tooManyAttempts`, with `details.retryAfterSeconds`
  and the header `Retry-After`, without looking at the password (also a correct one).
- Unknown usernames are counted and locked like known ones, so a lock does not reveal users.
- Logins that are still being checked count as failures, so many guesses sent at the same moment
  cannot get past the limit.
- A successful login forgets the failures of its username, so an honest waiter who mistyped twice
  starts again from zero.
- A password that a logged-in user enters again counts toward the limit of the username (not of
  the address): the current password when changing it, the admin's password that confirms a
  destructive action, and `auth@1` `checkPassword` (import-export). So a session cannot be used to
  guess the password. While the username is locked, the change and the confirmation are answered
  with 429 `auth.tooManyAttempts` (with `Retry-After`) and `checkPassword` says false, all without
  looking at the password; the sessions stay. A right password forgets the failures, as a login
  does.
- The counts are kept in memory: a restart forgets them.
- The address is the one of the connection. Behind a reverse proxy, every client has the proxy's
  address, and the per-address limit counts them together; raise `loginAttemptsPerIp` there.

## Client part

`client/index.ts` (default export, listed by the generator because `parts` has `"client"`):

| Address            | What                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------- |
| `/`                | Sends logged-in users to their area and everybody else to `/login`                     |
| `/login`           | The first-run setup while no user exists, then the login; users with both roles choose |
| `/change-password` | Choose a new password (logged-in users; required while `mustChangePassword` is set)    |
| `/admin/users`     | User management for admins (entry on the admin home page, slot `area.menu.admin`)      |

- After login, admins go to `/admin`, waiters to `/waiter/tables`, display screens (role `display`) to
  `/display`; users with several of these roles choose.
- Guards for `/admin` (role `admin`), `/waiter` (role `waiter`) and `/display` (role `display`) through `AREA_ACCESS` of
  `@mcrs/core-client`. Visitors go to `/login`, users without the role to their own area. The server
  checks every request anyway.
- The top bar shows the display name and **Log out**.
- When the session ends while the app is open (it expired, the user was deactivated or logged out
  everywhere), the next request that gets 401 `auth.required` sends the user to `/login` with the
  note "Your session has ended". This needs `withInterceptorsFromDi()` in the app, which
  `apps/client` has.
- The screens are one column, full width on a phone, with 44 px controls and inputs of at least
  16 px font (phones do not zoom in).

## Changing the own password

`POST /api/auth/change-password` (logged in) with `{ "currentPassword", "newPassword" }`. A wrong
current password gets 403 `auth.passwordRequired`. The new password follows the usual rules. It clears
`mustChangePassword`, logs the user out on their other devices and gives this device a fresh cookie.

## User management (admins)

All under `/api/auth/users`, only for the role `admin`:

| Request                          | Body                                                                  | Answer         |
| -------------------------------- | --------------------------------------------------------------------- | -------------- |
| `GET /users`                     |                                                                       | `{ users }`    |
| `GET /users/:id`                 |                                                                       | `{ user }`     |
| `POST /users`                    | `username`, `displayName`, `password`, `roles`, `mustChangePassword`? | 201 `{ user }` |
| `PATCH /users/:id`               | any of `displayName`, `roles`, `active`, `mustChangePassword`         | `{ user }`     |
| `POST /users/:id/reset-password` | `password`, `adminPassword`                                           | `{ user }`     |
| `DELETE /users/:id`              | `adminPassword`                                                       | 204            |

- Users are shown without password hash and token version.
- A new user has to change the password on first login unless `mustChangePassword: false` is sent.
  A reset password has to be changed too.
- **Destructive actions need the admin's own password** (`adminPassword`): deactivating
  (`active: false`), resetting a password and deleting. Missing or wrong: 403
  `auth.passwordRequired`. Wrong ones count toward the login limits (see above).
- Deactivating, resetting and deleting log the user out on every device. Deleting is a soft delete,
  and the username can be used again.
- **The last active admin** cannot be deleted, deactivated or lose the role `admin` (409
  `auth.lastAdmin`). Make another user an admin first.
- The username cannot be changed.

### The user page `/admin/users`

The client's page for the API above (role `admin`; it needs `dialog@1` for its dialogs):

- The users as cards: display name ("(you)" for the admin who is logged in), username, roles,
  "Deactivated" or "Has to choose a new password".
- **New user**: username, display name, a temporary password (shown in plain text, so the admin can
  pass it on; the user changes it at the first login) and the roles.
- **Edit**: display name and roles. The roles are checkboxes for `waiter`, `admin` and `display`;
  other roles a user already has are shown as well and kept.
- **Deactivate**, **Reset password** (with a new temporary password) and **Delete** ask for the
  admin's own password in a dialog first. **Activate** does not.
- Errors stay in the dialog with what was typed: `auth.lastAdmin`, `auth.usernameTaken`,
  `auth.passwordRequired`, and the rules for usernames, display names and passwords, as translated
  messages. A wrong admin password empties the password field.
- Every control is at least 44 px high; the cards are one column on a phone.

After the commit of deleting a user the module announces `auth.user.deleted` (`{ userId }`), so other
modules can remove what belongs to them (the settings module removes the personal settings).

## Users

Collection `auth_users`: `username`, `displayName`, `passwordHash`, `roles` (a list), `active`,
`tokenVersion` (raising it will log the user out everywhere) and `mustChangePassword`.

- Usernames are stored trimmed and in lowercase, so "Anna" and "anna" are the same user. They have 3 to
  32 characters: `a`-`z`, digits, `.`, `_` and `-`, starting with a letter or digit.
- Display names have 1 to 100 characters.
- Roles are an open set: lowercase letters, digits and `-`. A user has at least one, each once. This
  module defines `admin`, `waiter` and `display`; other modules may add their own.
- Passwords have at least `minPasswordLength` and at most 1024 characters (counted as characters, so
  an emoji is one).

## Import and export

- `auth@1` also has `checkPassword(userId, password)`: other modules (import-export) ask for the
  admin's password again with it. Inactive or unknown users: false. Wrong passwords count toward
  the login limits; while the user is locked the answer is false.
- `findUser(userId)` gives a user by id, also a deactivated or deleted one (reports show waiter names
  with it); null when there never was one.
- The users are an export section (`export.section@1`) marked **sensitive**: they are only exported
  and imported when the admin ticks the box for it. An import that would leave no active admin is
  refused (409 `auth.lastAdmin`) and undone.

## Password hashing

Passwords are hashed with **argon2id from `node:crypto`**, which is built into Node.js since 24.7.

- Cost: 19 MiB of memory, 2 passes, 1 lane: the minimum that OWASP recommends. One hash takes about
  25 ms on a desktop and a few times that on a Raspberry Pi.
- Stored in the PHC string format that other argon2 libraries use too:
  `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>` (16-byte random salt, 32-byte hash).
- A password is checked with the parameters stored in its hash, so the cost can be raised later
  without breaking old passwords. A hash that cannot be read counts as a wrong password.
- New passwords (setup, new users, resets, changes) are hashed before the transaction that stores
  them starts: transactions run one after another, so a hash inside one would hold up every other
  change, an order for example.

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
