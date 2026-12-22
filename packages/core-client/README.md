# @mcrs/core-client

The frame of the MCRS client (Angular): the shell, the slot system, the registration of the modules'
client parts and the design tokens. The app in `apps/client` uses it; modules only use its types and
tokens.

```
src/
  client-module.ts  ClientModule, provideClientModules(), buildRoutes(), CLIENT_MODULES
  slots.ts          slot tokens (slotToken, SHELL_TOPBAR_LEFT/RIGHT, SHELL_BOTTOM) and <mcrs-slot>
  logo.ts           <mcrs-logo>: the name as a drawing, in the top bar
  shell.ts          <mcrs-shell>: top bar with the two slots, router outlet or mismatch screen,
                    shell.bottom kept at the bottom of the screen
  areas.ts          AREA_ACCESS guards for /admin and /waiter, and their home page
  translate.ts      TranslateService, provideTranslations(), the t pipe (spec 11.5)
  settings-sections.ts  SettingsSection contract, provideSettingsSection(), CURRENT_USER
  settings-store.ts DeviceSettings (browser) and GlobalSettings (server) for settings values
  dialog.ts         DIALOG_SERVICE, DIALOG_DATA, DIALOG_REF (dialog@1, implemented by the dialogs module)
  form-fields.ts    FORM_FIELD_HOST and FormFields: fields that other modules add to a form's slot
  list-row.ts       LIST_ROW, listRowInjector(), moved(): what list.row.controls sees of its row
  order-draft.ts    ORDER_DRAFT: the draft bill of a table (provided by the orders module)
  bill-context.ts   BILL_CONTEXT: the bill on screen, for the slot bill.footer.actions
  live.ts           LiveService: the live connection (Server-Sent Events), on(topic), changes()
  handshake.ts      HandshakeService: POST /api/_core/handshake on startup, CLIENT_API
  mismatch-screen.ts the screen when client and server modules differ (no module needed)
  start-page.ts     the page at / while no module provides one
  styles/tokens.css the design tokens (light and dark) and the 44 px tap targets; see docs/styling.md
```

## A module's client part

```ts
import type { ClientModule } from '@mcrs/core-client';

const catalog: ClientModule = {
  id: 'catalog',
  routes: [
    { area: 'admin', path: 'catalog', loadComponent: () => import('./admin').then((m) => m.Admin) },
  ],
  slots: [{ slot: 'area.menu.admin', component: CatalogMenuEntry, order: 10 }],
  providers: [],
  styles: ['[data-mcrs-module="catalog"] .price { font-weight: 600; }'],
};
export default catalog;
```

- `area` is `public` (`/<path>`), `admin` (`/admin/<path>`) or `waiter` (`/waiter/<path>`). Two
  modules with the same route stop the client at startup.
- A route can have its own `canActivate`. Guards for a whole area are contributed with
  `{ provide: AREA_ACCESS, multi: true, useValue: { area: 'admin', canActivate } }` in `providers`.
- HTTP interceptors go into `providers` with `{ provide: HTTP_INTERCEPTORS, useClass, multi: true }`
  (the app uses `withInterceptorsFromDi()`).
- `/admin` and `/waiter` have a home page that lists `area.menu.admin` / `area.menu.waiter`. With a module in `list.row.controls` (reorder) the admin entries can be moved; the order is kept in the browser. Any slot outlet can do the same with `<mcrs-slot name="…" sortable="key" />`.
- Texts: `provideTranslations({ '<id>.key': 'English text' })` in `providers`, `{{ '<id>.key' | t }}`
  in templates.
- Settings sections: `provideSettingsSection({ id, titleKey, scope, roles, component })` in
  `providers` (shown by the settings module).
- `slots` put components into slots (spec 11.2). Lower `order` comes first (default 100).
- `styles` are added to the page once. Scope them with `[data-mcrs-module="<id>"]`.

The client part is `client/index.ts` of the module and exports the `ClientModule` as default export.
`tools/gen-client-modules.mjs` writes the list of installed modules from `mcrs.config.json` to
`apps/client/src/app/modules.generated.ts`, and the app passes it to `provideClientModules()`:

```ts
provideClientModules(clientModules, { versions: clientModuleVersions });
```

With `versions`, the handshake runs on startup (it needs `provideHttpClient()`). When client and server
modules differ, the shell shows the mismatch screen instead of the page: with the policy `block` the
app stops there, with `warn` it can be dismissed.

## Tests

The tests (`*.spec.ts`) run with the Angular test runner of the app: `npm run test:ci -w @mcrs/client`.
