// The system-wide alert form (/admin/system-wide-alert): the browser's time
// zone offset for the posted date and time, the countdown shown in local time
// (data-iso) unless the form comes back after a post, no date in the past.
plain.onPage(function (root) {
  var f = root.querySelector('#f-tz');
  if (!f) return;
  var p = function (n) { return String(n).padStart(2, '0'); };
  var d = root.querySelector('#f-date'), t = root.querySelector('#f-time');
  var iso = d && d.getAttribute('data-iso');
  var at = iso ? new Date(iso) : new Date();
  f.value = String(at.getTimezoneOffset());
  if (iso && !d.hasAttribute('data-posted')) {
    d.value = at.getFullYear() + '-' + p(at.getMonth() + 1) + '-' + p(at.getDate());
    t.value = p(at.getHours()) + ':' + p(at.getMinutes());
  }
  var m = new Date();
  if (d) d.setAttribute('min', m.getFullYear() + '-' + p(m.getMonth() + 1) + '-' + p(m.getDate()));
});
