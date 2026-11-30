# import-export

The whole setup of an installation as one JSON file (spec 15). This part exports; the import with a
dry run and a compatibility report follows (#67).

## Export

`/admin/import-export` (entry on the admin home page) has a **Download export** link. It points at
`GET /api/import-export/export` (role `admin`), which answers with the file as an attachment named
`mcrs-export-<date>.json`:

```json
{
  "format": "mcrs-export",
  "version": 1,
  "created": "2026-11-30T12:00:00.000Z",
  "fingerprint": "c01d8e5a3b92",
  "modules": {
    "catalog": { "version": "1.0.0", "schema": 1, "checksum": "sha256:…", "data": {} }
  }
}
```

- `fingerprint`: the first 12 characters of the installation's fingerprint.
- One section per installed module with `"exportable": true` that provides `export.section@1`.
  Anything else is left out and logged.
- `checksum`: `sha256:` and the SHA-256 of the canonical JSON of `data` (keys sorted, no spaces), see
  `checksumOf()` in `@mcrs/shared`. It finds damage, not deliberate edits.

**Sensitive data.** Sections with `sensitive: true` (the users of `auth`, with their password hashes)
are left out by default. The page has a box **Include sensitive data**; ticking it adds
`?sensitive=true` to the link and shows a warning. Keep such a file safe.

## Taking part as a module

Set `"schemaVersion"` and `"exportable": true` in `module.json`, add
`{ "name": "export.section@1", "multi": true }` to `provides`, and provide the section in `register()`.
A module that keeps its data in collections uses the ready-made one:

```ts
import { collectionSection } from '@mcrs/core-server';

context.capabilities.provide('export.section@1', collectionSection(context.id, storage, [TABLES]));
```

Its data is `{ <collection>: [records] }` with the active records (id and declared fields). On import,
`replace` deletes the collections' records first; `merge` inserts new ids and overwrites known ones.
Pass `{ schema, migrate }` once the module's data format changes, and `{ sensitive: true }` when the
data must not leave the installation unasked. Exportable today: `auth`,
`settings`, `catalog`, `tables`, `stock`.

## Removing it

Nothing else depends on it. The other modules keep providing their sections, which nobody reads.
