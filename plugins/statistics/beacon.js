// Reports to DSpace usage statistics what the visitor is shown, as
// dspace-angular 10.1 does:
//  - a page view (items, communities, collections: <meta name="plain-view">),
//    once for every page shown: on load, and after instant navigation
//    swapped a new page in (plain:load with the document);
//  - a search event (Angular's trackSearch, /search only: the results carry
//    data-search-event), once for every search shown: on load, and every time
//    other results are put in place (the live search, plugins/search/search.js,
//    or instant navigation: plain:load with the new results); and one more,
//    with clickedObject, when a result is opened (Angular's NavigationStart
//    to an object page).
// A page loaded ahead (prefetch) runs no scripts, so it is not counted; one
// prerendered by the browser is counted when it is shown.
(() => {
  if (!navigator.sendBeacon || !window.plain || !window.plain.onPage) {
    return;
  }
  const post = (path, data) => navigator.sendBeacon(path, new Blob([JSON.stringify(data)], { type: 'application/json' }));
  const sendView = () => {
    const tag = document.querySelector('meta[name="plain-view"]');
    if (!tag) {
      return;
    }
    const [type, id] = tag.content.split(':');
    post('/_plain/view', { type, id, referrer: window.plain.referrer || '' });
  };
  const SEARCH = '[data-search-event]';
  const searchOf = (el) => JSON.parse(el.getAttribute('data-search-event'));
  const sendSearches = (root) => {
    // the results themselves, or a part of them that was replaced (each new
    // set of results comes without data-search-sent: posted once)
    const found = [...(root.closest && root.closest(SEARCH) ? [root.closest(SEARCH)] : []), ...root.querySelectorAll(SEARCH)];
    for (const el of found) {
      if (!el.hasAttribute('data-search-sent')) {
        el.setAttribute('data-search-sent', '');
        post('/_plain/search-event', searchOf(el));
      }
    }
  };
  const whenShown = (fn) => {
    if (document.prerendering) {
      document.addEventListener('prerenderingchange', fn, { once: true });
    } else {
      fn();
    }
  };
  window.plain.onPage((root) => {
    whenShown(() => sendSearches(root));
    if (root === document) {
      whenShown(sendView); // a part of the page changed: the same object
    }
  });

  // Angular's allowedObjectPaths: a result opened from the search
  const OBJECT = /^\/(entities\/[^/]+|items|collections|communities)\/([0-9a-f-]{36})\/?$/i;
  document.addEventListener('click', (event) => {
    const link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    const results = link && link.closest(SEARCH);
    if (!results || event.button !== 0) {
      return;
    }
    const url = new URL(link.getAttribute('href'), location.href);
    const match = url.origin === location.origin && OBJECT.exec(url.pathname);
    if (match) {
      post('/_plain/search-event', { ...searchOf(results), clickedObject: match[2] });
    }
  });
})();
