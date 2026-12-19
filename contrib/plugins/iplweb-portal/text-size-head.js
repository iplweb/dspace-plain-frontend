// The A+ button's text size before the first paint (app.headScript): on pages
// whose <html> has data-head-text-size (the utility bar's textSize, without
// plugins/accessibility), so cached pages are the same for everybody.
(function () {
  var d = document.documentElement;
  if (!d.hasAttribute('data-head-text-size')) return;
  try {
    var z = localStorage.getItem('plain-text-size');
    if (z) d.setAttribute('data-text-size', z);
  } catch (e) {
    if (!(e instanceof DOMException)) throw e;
  }
})();
