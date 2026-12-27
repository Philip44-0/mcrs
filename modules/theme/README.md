# theme

Light, dark or like the device (spec 11.4). Client only.

- Adds the section **Appearance** to the settings page (personal scope, for everybody): like the
  device, light or dark. The choice is applied at once and kept on this phone under
  `mcrs.settings.theme`. It is also saved per user on the server, so it follows the person to another
  phone (`PersonalSettings`, spec 12.2); the copy on the phone is used until the login answered, and
  after a logout the phone shows the default again.
- **Admin default** (admin section **Default appearance**): the appearance of phones that did not
  choose, and whether people may choose at all. When they may not, the section **Appearance** is not
  listed. Phones keep the last default, so the next start shows it at once.
- It sets `data-theme="light"` or `"dark"` on `<html>`, which the design tokens of the core read; for
  "like the device" the attribute is removed and `prefers-color-scheme` decides.
- Its boot script `client/boot.js` applies the saved choice before the app starts, so the page never
  shows the other palette for a moment. The client's module generator puts it into `/boot.js`, which
  `index.html` loads in `<head>`. Without this module the script is not in the build: a choice saved
  earlier stays in the browser's storage but is not applied, and the device decides.
