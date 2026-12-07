// Reports a page view (items, communities, collections) for DSpace usage statistics.
(() => {
  const tag = document.querySelector('meta[name="ungular-view"]');
  if (!tag || !navigator.sendBeacon) {
    return;
  }
  const [type, id] = tag.content.split(':');
  const body = JSON.stringify({ type, id, referrer: document.referrer });
  navigator.sendBeacon('/_ungular/view', new Blob([body], { type: 'application/json' }));
})();
