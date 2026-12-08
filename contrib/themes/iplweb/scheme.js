// dspace-iplweb appearance: the light/dark switch on themed pages
// (<html data-ap>). The theme decides the mode shown before the visitor
// chooses (data-ap-scheme: light, dark or system), so "back to the default"
// is that mode, not always the device's; the choice is kept where plain's
// own switch keeps it (localStorage "plain-scheme"), so plain's inline
// script applies it before the first paint. Runs before plain's handler.
document.addEventListener('click', (event) => {
  const root = document.documentElement;
  const button = event.target.closest && event.target.closest('[data-scheme-toggle]');
  if (!button || !root.hasAttribute('data-ap')) {
    return;
  }
  event.stopImmediatePropagation();
  if (!root.hasAttribute('data-ap-toggle')) {
    return;
  }
  const def = root.getAttribute('data-ap-scheme');
  const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const initial = def === 'system' ? system : def;
  const next = (root.dataset.scheme || initial) === 'dark' ? 'light' : 'dark';
  try {
    if (next === initial) {
      delete root.dataset.scheme;
      localStorage.removeItem('plain-scheme');
    } else {
      root.dataset.scheme = next;
      localStorage.setItem('plain-scheme', next);
    }
  } catch (e) {
    if (!(e instanceof DOMException)) {
      throw e;
    }
    root.dataset.scheme = next; // storage blocked (privacy settings): switch for this page only
  }
}, true);
