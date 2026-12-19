// The visitor's display settings (plugins/accessibility) before the first
// paint: attributes on <html> from localStorage (app.headScript). Storage may
// be blocked (privacy settings: DOMException) or hold something that is not
// JSON (SyntaxError): then the page shows the defaults. Until the visitor
// decides, high contrast and "no animations" follow the device.
(function () {
  var d = document.documentElement;
  var m = function (q) { return window.matchMedia && matchMedia(q).matches; };
  try {
    var a = JSON.parse(localStorage.getItem('plain-a11y') || '{}') || {};
    var z = localStorage.getItem('plain-text-size');
    if (z) d.setAttribute('data-text-size', z);
    if (a.contrast ? a.contrast === 'high' : m('(prefers-contrast: more)')) d.setAttribute('data-contrast', 'high');
    if (a.motion ? a.motion === 'reduce' : m('(prefers-reduced-motion: reduce)')) d.setAttribute('data-a11y-motion', '');
    ['spacing', 'font', 'left', 'links', 'focus'].forEach(function (k) {
      if (a[k]) d.setAttribute('data-a11y-' + k, '');
    });
  } catch (e) {
    if (!(e instanceof DOMException || e instanceof SyntaxError)) throw e;
  }
})();
