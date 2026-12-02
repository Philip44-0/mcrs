// The boot script of the theme module (spec 11.4): applies the appearance chosen on this device
// before the app starts, so the page never shows the other palette for a moment. The client's
// module generator puts it into /boot.js, which index.html loads in <head> (a file: an inline script
// would be blocked by the Content Security Policy). Without the module it is not there.
(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('mcrs.settings.theme') || 'null');
    if (saved && (saved.mode === 'light' || saved.mode === 'dark'))
      document.documentElement.setAttribute('data-theme', saved.mode);
  } catch (error) {
    // no storage: the device's own preference applies
  }
})();
