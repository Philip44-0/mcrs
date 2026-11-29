// Applies the appearance chosen on this device (theme module, spec 11.4) before the app starts, so
// the page never shows the other palette for a moment. Loaded as a file: an inline script would be
// blocked by the Content Security Policy.
(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('mcrs.settings.theme') || 'null');
    if (saved && (saved.mode === 'light' || saved.mode === 'dark'))
      document.documentElement.setAttribute('data-theme', saved.mode);
  } catch (error) {
    // no storage: the device's own preference applies
  }
})();
