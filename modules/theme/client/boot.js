// The boot script of the theme module (spec 11.4): applies the appearance chosen on this device
// before the app starts, so the page never shows the other palette for a moment. The client's
// module generator puts it into /boot.js, which index.html loads in <head> (a file: an inline script
// would be blocked by the Content Security Policy). Without the module it is not there.
(function () {
  var read = function (key) {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch (error) {
      return null; // no storage or damaged: the device's own preference applies
    }
  };
  // The admin's default (kept from the last start) counts when the phone chose nothing, or may not.
  var admin = (read('mcrs.defaults') || {}).theme || {};
  var saved = read('mcrs.settings.theme');
  var chosen = admin.allowChoice !== false && saved ? saved.mode : null;
  var mode =
    chosen === 'system' || chosen === 'light' || chosen === 'dark' ? chosen : admin.defaultMode;
  if (mode === 'light' || mode === 'dark')
    document.documentElement.setAttribute('data-theme', mode);
})();
