# theme

Light, dark or like the device (spec 11.4). Client only.

- Adds the section **Appearance** to the settings page (device scope, for everybody): like the device,
  light or dark. The choice is applied at once and kept on this device under `mcrs.settings.theme`.
- It sets `data-theme="light"` or `"dark"` on `<html>`, which the design tokens of the core read; for
  "like the device" the attribute is removed and `prefers-color-scheme` decides.
- Its boot script `client/boot.js` applies the saved choice before the app starts, so the page never
  shows the other palette for a moment. The client's module generator puts it into `/boot.js`, which
  `index.html` loads in `<head>`. Without this module the script is not in the build: a choice saved
  earlier stays in the browser's storage but is not applied, and the device decides.
