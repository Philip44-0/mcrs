# settings

The settings module (spec 12.2): the cog in the top bar and the settings page at `/settings`, where
other modules show their settings as sections. Required.

For now it only has a client part. Global settings stored on the server (issue #33) and the module
overview (issue #34) come next.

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
      scope: 'device', // stored on this device; 'global': on the server, admins only
      roles: [], // empty: everybody the scope allows
      component: ThemeSettings,
      order: 10, // lower comes first, default 100
    }),
  ],
};
```

## The page

- Sections are accordions (`<details>`), closed at first; several can be open at once. A section's
  component is only created when it is opened.
- `global` sections are only shown to admins; `roles` narrows it down further. Who is logged in comes
  from `CURRENT_USER` (provided by the auth module), and the list follows logins and logouts.
- One column, at most 40 rem wide, with 44 px rows: made for phones.
