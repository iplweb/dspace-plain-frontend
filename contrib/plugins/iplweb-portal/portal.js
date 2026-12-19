// iplweb-portal: the "A+" button of the utility bar cycles the text size
// (100 %, 112.5 %, 125 %), remembered in localStorage "plain-text-size" and set
// on <html data-text-size> before the first paint by a head script (text-size-head.js).
// Without JavaScript the button stays hidden (browsers zoom by themselves).
(() => {
  const KEY = 'plain-text-size';
  const root = document.documentElement;
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((doc) => {
    for (const button of doc.querySelectorAll('[data-text-size-toggle]')) {
      button.hidden = false;
      button.setAttribute('aria-pressed', root.hasAttribute('data-text-size') ? 'true' : 'false');
    }
  });
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-text-size-toggle]');
    if (!button) {
      return;
    }
    const next = { '': '1', 1: '2', 2: '' }[root.getAttribute('data-text-size') ?? ''] ?? '';
    if (next) {
      root.setAttribute('data-text-size', next);
    } else {
      root.removeAttribute('data-text-size');
    }
    try {
      if (next) {
        localStorage.setItem(KEY, next);
      } else {
        localStorage.removeItem(KEY);
      }
    } catch (error) {
      if (!(error instanceof DOMException)) {
        throw error;
      }
      // storage blocked: the size applies to this page only
    }
    for (const b of document.querySelectorAll('[data-text-size-toggle]')) {
      b.setAttribute('aria-pressed', next ? 'true' : 'false');
    }
  });
})();
