// Themed pages before the first paint (app.headScript), told by attributes of
// <html> that contrib/themes/iplweb/index.mjs sets:
//   data-head-ap-safe     ?appearance=safe: the theme stays off for this tab (sessionStorage)
//   data-head-ap          a themed page: off when the tab is in safe mode
//                         (?appearance=on turns it back on), else
//   data-head-ap-mode     the designer's preview mode (light/dark) wins over the visitor's choice
//   data-head-ap-fixed    the theme has no light/dark switch: its default mode
// Runs after <link id="ap-theme">, which it disables in safe mode.
(function () {
  var KEY = 'dspace-appearance-safe';
  var d = document.documentElement;
  if (d.hasAttribute('data-head-ap-safe')) {
    try {
      sessionStorage.setItem(KEY, '1');
    } catch (e) {
      if (!(e instanceof DOMException)) throw e;
    }
    return;
  }
  if (!d.hasAttribute('data-head-ap')) return;
  try {
    var s = sessionStorage;
    if (/[?&]appearance=on(&|$)/.test(location.search)) s.removeItem(KEY);
    if (s.getItem(KEY)) {
      var l = document.getElementById('ap-theme');
      if (l) l.disabled = true;
      for (var a = d.attributes, i = a.length - 1; i >= 0; i--) {
        if (a[i].name.indexOf('data-ap') === 0) d.removeAttribute(a[i].name);
      }
      return;
    }
  } catch (e) {
    if (!(e instanceof DOMException)) throw e; // storage blocked: the theme stays on
  }
  var mode = d.getAttribute('data-head-ap-mode');
  if (mode) d.setAttribute('data-scheme', mode);
  else if (d.hasAttribute('data-head-ap-fixed')) d.removeAttribute('data-scheme');
})();
