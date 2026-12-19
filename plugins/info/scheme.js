// /info/accessibility without plugins/accessibility: the light/dark/auto
// radio buttons (COLOR_SCHEME=auto), kept in localStorage "plain-scheme" as
// plain's switch does.
plain.onPage(function (root) {
  var k = 'plain-scheme', c;
  try { c = localStorage.getItem(k) || 'auto'; } catch (e) { c = 'auto'; }
  root.querySelectorAll('.a11y-scheme input').forEach(function (i) {
    i.checked = i.value === c;
    i.addEventListener('change', function () {
      try {
        if (i.value === 'auto') {
          localStorage.removeItem(k);
          delete document.documentElement.dataset.scheme;
        } else {
          localStorage.setItem(k, i.value);
          document.documentElement.dataset.scheme = i.value;
        }
      } catch (e) {}
    });
  });
});
