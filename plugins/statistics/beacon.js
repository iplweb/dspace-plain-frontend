// Reports a page view (items, communities, collections) for DSpace usage
// statistics, once for every page the visitor is shown: on load, and after
// instant navigation swapped a new page in (plain:load with the document).
// A page loaded ahead (prefetch) runs no scripts, so it is not counted; one
// prerendered by the browser is counted when it is shown.
(() => {
  if (!navigator.sendBeacon || !window.plain || !window.plain.onPage) {
    return;
  }
  const send = () => {
    const tag = document.querySelector('meta[name="plain-view"]');
    if (!tag) {
      return;
    }
    const [type, id] = tag.content.split(':');
    const body = JSON.stringify({ type, id, referrer: window.plain.referrer || '' });
    navigator.sendBeacon('/_plain/view', new Blob([body], { type: 'application/json' }));
  };
  window.plain.onPage((root) => {
    if (root !== document) {
      return; // only part of the page changed: the same object
    }
    if (document.prerendering) {
      document.addEventListener('prerenderingchange', send, { once: true });
    } else {
      send();
    }
  });
})();
