# i18n

Other languages and the language picker (spec 11.5). Client only; without it the app is English.

- **Texts:** every module keeps its English texts in `i18n/en.json` (keys with the module's id as prefix)
  and registers them with `provideTranslations(en)`. Another language is a file next to it, for
  example `i18n/de.json` with the same keys. Keys a language does not have stay English.
- **Languages:** `languages.json` of this module lists the languages that can be chosen (code → the
  language's own name): English and German so far. How to add one: `docs/translating.md`.
- **Picker:** the settings section "Language" (personal, for everybody). A choice loads the files of
  every installed module, shows them at once and is kept on this phone (`mcrs.settings.i18n`). It is
  also saved per user on the server, so it follows the person to another phone (spec 12.2); the
  language follows a copy that replaces it (a login, a change on another phone), and without a copy it
  is English.
- **Admin default** (admin section **Default language**): the language of phones that did not choose,
  and whether people may choose at all. When they may not, the section **Language** is not listed.
- **Start:** the saved language is shown before the first page (after at most 3 s, English).
- **Build:** `tools/gen-client-modules.mjs` copies the language files of the installed modules to
  `apps/client/src/i18n.generated/`, served as `i18n/<module>/<language>.json`.
