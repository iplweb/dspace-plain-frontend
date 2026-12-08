// Name suggestions loader (contrib/plugins/iplweb-name-suggest), in the bundle of
// logged-in visitors: on a page with name fields (the settings element
// [data-ns-config]) it loads the suggestion script once; after a content swap
// (the plain:load event) it looks again.
(() => {
  function load() {
    const config = document.querySelector('[data-ns-config]');
    if (!config) return;
    // loaded already (it starts again on plain:load by itself), or on its way
    if (window.plainNameSuggest || document.querySelector('script[data-ns-script]')) return;
    const s = document.createElement('script');
    s.src = config.dataset.nsScript;
    s.dataset.nsScript = '';
    document.head.append(s);
  }
  load();
  document.addEventListener('plain:load', load);
})();
