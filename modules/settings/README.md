# settings

The settings module (spec 12.2): the cog in the top bar and the settings page at `/settings`, where
other modules show their settings as sections. Required.

A second press on the cog leads back to the page it was opened from (for example
`/admin/catalog`), or to `/` when the settings page was opened directly.

## The module overview

The built-in admin section **Modules** shows what is installed: every module with id, name, version,
parts, provides and requires, and `fingerprint` and `clientFingerprint` with a **Copy** button (it
copies all 64 characters, also on plain HTTP). The quickest way to compare two installations. It is
read-only: modules are changed in `mcrs.config.json`, followed by a restart and a new client build.

The data comes from `GET /api/settings/_modules` (admin only). It never contains the modules'
`config` blocks.

## Adding a section from another module

The contract is in `@mcrs/core-client`, so a module does not depend on this one:

```ts
import { provideSettingsSection, provideTranslations, type ClientModule } from '@mcrs/core-client';

const theme: ClientModule = {
  id: 'theme',
  providers: [
    provideTranslations({ 'theme.mode': 'Light or dark' }),
    provideSettingsSection({
      id: 'theme.mode',
      titleKey: 'theme.mode',
      scope: 'user', // personal: on this phone and saved per user on the server; 'device': this phone only; 'global': on the server, admins only
      roles: [], // empty: everybody the scope allows
      component: ThemeSettings,
      order: 10, // lower comes first, default 100
    }),
  ],
};
```

## Where settings are kept

**Personal settings** (`scope: 'user'`, spec 12.2): theme, language and the feature choices. They
follow the person to another phone: see [Personal settings](#personal-settings) below.

**Device settings** (`scope: 'device'`, also the local copy of the personal settings): in this
browser, under `mcrs.settings.<moduleId>`, through `DeviceSettings` from `@mcrs/core-client`:

```ts
const device = inject(DeviceSettings);
device.set('theme', { mode: 'dark' });
device.get<{ mode: string }>('theme'); // null when nothing is saved or storage is not allowed
```

**Global settings** (`scope: 'global'`): on the server, admin only, checked against the module's
`configSchema` in its module.json.

| Request                       | Body         | Answer                                             |
| ----------------------------- | ------------ | -------------------------------------------------- |
| `GET /api/settings/:moduleId` |              | `{ moduleId, values, source }`                     |
| `PUT /api/settings/:moduleId` | `{ values }` | the saved `{ moduleId, values, source: "stored" }` |

- While nothing was saved, `GET` gives the module's config block from `mcrs.config.json`
  (`source: "config"`).
- `PUT` replaces all values: read them first and send them back changed. Defaults of the schema are
  filled in; unknown fields and wrong values are refused with 400 `settings.invalid` and
  `details.problems`.
- Before a save is stored, the guard `settings.values.saving` (`{ moduleId, values }`) runs in the same
  transaction, so a module can check what a schema cannot say (the quick notes of `orders` must be
  unique). A refusal is a 409 with the guard's code, and nothing is stored. After the save, with
  `live@1`, every phone gets the live message `settings.changed` (`{ moduleId }`).
- 404 `settings.unknownModule` for a module that is not installed, `settings.notConfigurable` for one
  without `configSchema`.
- In the client: `GlobalSettings` from `@mcrs/core-client` (`get(moduleId)`, `save(moduleId, values)`).
  It calls these routes, so a module that replaces this one has to keep the id `settings` (spec 12.2).
- On the server, other modules read them through the capability `settings@1`:
  `ctx.capabilities.get<SettingsProvider>('settings@1').get('output')`. `ctx.config` stays what the
  file says; a module that wants admins to change its settings while it runs reads `settings@1`.

The values are stored in the collection `settings_values`, one record per module.

## Personal settings

A section with `scope: 'user'` keeps its settings under its `settingsId` (default: the part of its
`id` before the first dot) in `DeviceSettings` on the phone, and `PersonalSettings` from
`@mcrs/core-client` also saves them per user on the server, so a waiter who logs in on another phone,
or on a phone that was cleared, gets their theme, language and feature choices back.

| Request                        | Body                 | Answer                                     |
| ------------------------------ | -------------------- | ------------------------------------------ |
| `GET /api/settings/_me`        |                      | `{ modules: { "<id>": { values, rev } } }` |
| `PUT /api/settings/_me/:id`    | `{ values, ifRev? }` | `{ moduleId, values, rev }`                |
| `DELETE /api/settings/_me/:id` |                      | 204 (also when there is nothing to remove) |

- Every logged-in user, only their own: nobody reads another user's settings, an admin neither.
- `values` is an object of at most 16 KiB of JSON; at most 50 ids per user; the id looks like a
  module id. Otherwise 400 `settings.invalid`. A stale `ifRev` is 409 `settings.conflict`; without it
  the last save wins.
- Collection `settings_user` (`userId`, `moduleId`, `values`), not part of the export file. When
  `auth` announces `auth.user.deleted` the records of that user are removed.
- Live message `settings.me.changed` (`{ moduleId }`) goes to the same user only, so their other
  phones follow at once.
- **Which copy wins:** at login the copy of the server replaces the one on the phone. What the server
  does not have yet is created from the phone's copy, but only when that copy is nobody's yet (the
  first login after the update) or the user's own; on a phone that another person used it is removed,
  so settings are never mixed. A change is sent at once; when the server does not answer it waits
  (also after a restart) and is sent when the phone is online again, the latest change winning. After
  a logout the phone shows the defaults again.
- Before the login answers, the phone's copy is used, so there is no flash of the wrong theme and the
  app works offline.

## Public settings

A module whose `configSchema` says `"x-public": true` (theme, i18n) has its saved settings given to
everybody by `GET /api/settings/_public`, also before the login, so keep nothing secret there.
Phones read them with `AdminDefaults` from `@mcrs/core-client`.

## The page

- Sections are accordions (`<details>`), closed at first; several can be open at once. A section's
  component is only created when it is opened.
- `global` sections are only shown to admins; `roles` narrows it down further. Who is logged in comes
  from `CURRENT_USER` (provided by the auth module), and the list follows logins and logouts.
- One column, at most 40 rem wide, with 44 px rows: made for phones.

## Order and default

With the `reorder` module each section can be moved (kept on this phone). A section registered with
`reset` has **Set all to default**, which asks first; for global settings it calls
`GlobalSettings.reset(moduleId)` (`DELETE /api/settings/:moduleId`).

## Feature switches

Modules register functions as **features** (`provideFeature`, spec 11.7). The admin decides per feature
whether it is **allowed** at all and what the **default** is; a waiter can change an allowed feature on
themselves (a personal setting, saved on the server, so it follows them to another phone) and **Reset to default**. Not allowed means off for everybody, and
the server refuses it too (`features@1`, 403 `features.off`). The sections **My Features** (everybody)
and **Features: what is allowed** (admins) are built from the registered features.

API: `GET /api/settings/_features` (every logged-in user), `PUT /api/settings/_features` (admin);
live message `features.changed`.
