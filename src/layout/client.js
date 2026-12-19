// Page life cycle for browser scripts. plain.onPage(init) runs init(root)
// with root = document now, and again after instant navigation (plugins/instant,
// swap mode) put new content in the page ("plain:load"): with document after
// a whole new page, with each replaced part (an element) when only parts of
// the page changed (search results and filters). So init queries with
// root.querySelectorAll(…), never document.…, and binds only what is inside
// root. A function init returns is called when its root goes
// ("plain:unload": stop timers, remove maps). Listeners on document or window
// belong outside init (they stay across pages). plain.referrer: the page the
// visitor came from (document.referrer stays that of the first page).
window.plain = window.plain || {};

// This browser runs scripts: pages that render otherwise for such visitors
// (route option varyClient: the search's filters come as placeholders that
// plugins/search/search.js fills in) may do so. No personal data; a
// functional cookie ("preferences").
if (!/(?:^|;\s*)plain_js=1(?:;|$)/.test(document.cookie || '')) {
  document.cookie = 'plain_js=1; Path=/; Max-Age=31536000; SameSite=Lax';
}

(function (plain) {
  let cleanups = []; // [{ root, cleanup }]
  plain.referrer = document.referrer;
  plain.onPage = function onPage(init) {
    const run = (root) => {
      const cleanup = init(root);
      if (typeof cleanup === 'function') {
        cleanups.push({ root, cleanup });
      }
    };
    run(document);
    document.addEventListener('plain:load', (event) => {
      for (const root of event.detail?.roots ?? [document]) {
        run(root);
      }
    });
  };
  document.addEventListener('plain:unload', (event) => {
    const going = event.detail?.roots ?? null; // null: the whole page
    const due = cleanups.filter((c) => !going || (c.root !== document && going.some((r) => r === c.root || r.contains(c.root))));
    cleanups = cleanups.filter((c) => !due.includes(c));
    for (const { cleanup } of due) {
      try {
        cleanup();
      } catch (error) {
        console.error('plain:unload: a page script failed to clean up', error); // the next page still loads
      }
    }
  });
}(window.plain));

// Light / dark switch: cycles auto -> dark -> light, remembered in localStorage.
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-scheme-toggle]');
  if (!button) {
    return;
  }
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  const current = root.dataset.scheme || system;
  const next = current === 'dark' ? 'light' : 'dark';
  if (next === system) {
    delete root.dataset.scheme;
    localStorage.removeItem('plain-scheme');
  } else {
    root.dataset.scheme = next;
    localStorage.setItem('plain-scheme', next);
  }
});

// <select data-autosubmit> submits its form on change (forms also work without JS).
document.addEventListener('change', (event) => {
  if (event.target.matches('select[data-autosubmit]')) {
    const form = event.target.form;
    // requestSubmit: a submit event, so instant navigation (plugins/instant) can take it
    if (form.requestSubmit) {
      form.requestSubmit();
    } else {
      form.submit();
    }
  }
});

// Escape closes the header's open menus (<details> dropdowns: browse, language,
// log in…) and brings the focus back to the menu's button when it was inside
// (WCAG 1.4.13, 2.1.1). Escape inside a field of a menu (the login form)
// closes it too. A theme that opens menus on hover listens for "plain:menu-escape".
// Here, not in src/ui/ui.js: that one comes only to logged-in visitors, and
// every visitor has the header's menus.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented) {
    return;
  }
  const open = [...document.querySelectorAll('.site-header details[open]')];
  if (!open.length) {
    return;
  }
  for (const menu of open) {
    const focusInside = menu.contains(document.activeElement);
    menu.open = false;
    if (focusInside) {
      menu.querySelector('summary')?.focus();
    }
    menu.dispatchEvent(new CustomEvent('plain:menu-escape', { bubbles: true }));
  }
  event.preventDefault(); // handled: one Escape closes one layer
});
