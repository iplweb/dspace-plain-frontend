// Administration pages: reload a page marked data-admin-refresh="<ms>" while
// it is visible (running processes), keeping the scroll position. With
// instant navigation (plugins/instant) the timer stops when the page goes.
(function () {
  var onPage = (window.plain && window.plain.onPage) || function (fn) { fn(document); };
  onPage(function (root) {
    var el = root.querySelector('[data-admin-refresh]');
    if (!el) {
      return null;
    }
    var ms = Number(el.getAttribute('data-admin-refresh')) || 5000;
    var timer = setTimeout(function tick() {
      var busy = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      // do not reload away a selection (bulk delete) or a field being filled in
      if (document.hidden || busy || document.querySelector('[data-admin-refresh] input[type=checkbox]:checked')) {
        timer = setTimeout(tick, ms);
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
    return function () { clearTimeout(timer); };
  });
}());
