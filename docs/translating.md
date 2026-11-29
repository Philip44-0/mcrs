# Translating MCRS

Every text the app shows comes from a language file (spec 11.5). English is built in; other
languages are files next to it. MCRS ships with English and German.

## Where the texts are

- Each module: `modules/<id>/i18n/<language>.json`, for example `modules/orders/i18n/de.json`.
- The core's own screens (start page, area home, the "does not match the server" screen):
  `packages/core-client/i18n/<language>.json`.
- The languages that can be chosen in the settings: `modules/i18n/languages.json`, each with its name
  in that language.

A file is a flat list of keys and texts:

```json
{
  "orders.payTitle": "Tisch {label} bezahlen?",
  "orders.total": "Summe"
}
```

The keys are the same in every language; only the texts change. `{label}` is a placeholder that the
app fills in: keep every placeholder of the English text, in whatever place the sentence needs it.

## Adding a language

French as an example:

1. Add the language to `modules/i18n/languages.json`:
   ```json
   { "en": "English", "de": "Deutsch", "fr": "Français" }
   ```
2. Next to every `en.json` (all `modules/*/i18n/` folders and `packages/core-client/i18n/`), put a
   `fr.json`: copy the `en.json` and translate the texts. Leave keys and placeholders as they are.
3. Run the check. It lists every file or key that is missing and every placeholder that does not
   match:
   ```
   npm run check:i18n
   ```
4. Restart `npm run dev:client` (or build again): the files of the installed modules are copied into
   the app before it starts.

"Français" now appears under Settings → Language. A text that is missing in a language shows in
English, so a language can grow step by step; the check (part of `npm test` and CI) still asks for
every key of the languages offered in this repository.

## For module authors

- Keep the English texts of your module in `i18n/en.json`, every key starting with your module's id
  (`reports.title`), and register them in `client/index.ts`:
  ```ts
  import en from '../i18n/en.json';
  providers: [provideTranslations(en)];
  ```
- Use the keys everywhere: `{{ 'reports.title' | t }}` in templates,
  `inject(TranslateService).t('reports.title')` in code, `{{ 'reports.total' | t: { total } }}` with
  placeholders.
- Write whole sentences with placeholders, never pieces glued together: word order differs between
  languages.
- Ship the other languages you can as `i18n/<language>.json` next to `en.json`. Languages your module
  does not have simply show English.
- Messages from the server (in error answers) are English; show your own text by its `code` where it
  matters.
