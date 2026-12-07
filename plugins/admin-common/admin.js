// Administration pages: reload a page marked data-admin-refresh="<ms>" while
// it is visible (running processes), keeping the scroll position.
(function () {
  var el = document.querySelector('[data-admin-refresh]');
  if (!el) {
    return;
  }
  var ms = Number(el.getAttribute('data-admin-refresh')) || 5000;
  setTimeout(function tick() {
    var busy = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    // do not reload away a selection (bulk delete) or a field being filled in
    if (document.hidden || busy || document.querySelector('[data-admin-refresh] input[type=checkbox]:checked')) {
      setTimeout(tick, ms);
      return;
    }
    sessionStorage.setItem('admin-scroll', String(window.scrollY));
    window.location.reload();
  }, ms);
  var y = sessionStorage.getItem('admin-scroll');
  if (y !== null) {
    sessionStorage.removeItem('admin-scroll');
    window.scrollTo(0, Number(y));
  }
}());
