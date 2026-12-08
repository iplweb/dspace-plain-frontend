// dspace theme: what dspace-angular 10.1's chrome does that CSS alone cannot.
//  - phones: the menu button opens and closes the navigation (it slides down, theme.css);
//  - phones: "Search Tools" slides the search sidebar in, "Back to results" out
//    (without JavaScript the button is a link to the filters below the results);
//  - desktop: the navbar's dropdowns open while the pointer is over them (Angular's
//    expandable navbar sections, mouseenter / mouseleave);
//  - search filters stay opened or closed as the visitor left them for the rest of
//    the visit (Angular keeps them in its store); a filter with a value applied is
//    always open;
//  - content a script swaps in (instant navigation's swap, the live search) fades in
//    as in Angular: html.ds-motion from the first "plain:unload" on (theme.css).
// Event handlers are delegated and installed once; the per-page part runs at load
// and again on `plain:load` (dispatched after a page swap).
(() => {
  if (window.plainDspaceTheme) {
    return;
  }
  window.plainDspaceTheme = true;
  document.addEventListener('plain:unload', () => document.documentElement.classList.add('ds-motion'));
  const phone = matchMedia('(max-width: 767.98px)');
  const hoverMenus = matchMedia('(min-width: 768px) and (hover: hover)');
  const KEY = 'plain-facets';

  const readFacets = () => {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) || '{}');
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof DOMException) {
        return {}; // unreadable or storage blocked: Angular's defaults
      }
      throw error;
    }
  };

  const setSidebar = (from, open) => {
    const layout = from.closest('.search-layout');
    if (!layout) {
      return;
    }
    layout.classList.toggle('sidebar-open', open);
    for (const button of layout.querySelectorAll('[data-search-tools]')) {
      button.setAttribute('aria-expanded', String(open));
    }
  };

  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-nav-toggle]');
    if (toggle) {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open));
      toggle.closest('.site-header').classList.toggle('nav-open', open);
      return;
    }
    const tools = event.target.closest('[data-search-tools]');
    if (tools && phone.matches) {
      event.preventDefault();
      setSidebar(tools, true);
      return;
    }
    const close = event.target.closest('[data-search-tools-close]');
    if (close) {
      setSidebar(close, false);
    }
  });

  document.addEventListener('mouseover', (event) => {
    const menu = hoverMenus.matches && event.target.closest('.main-nav details.menu');
    if (menu && !menu.open && !menu.contains(event.relatedTarget)) {
      menu.open = true;
    }
  });
  document.addEventListener('mouseout', (event) => {
    const menu = hoverMenus.matches && event.target.closest('.main-nav details.menu');
    if (menu && menu.open && !menu.contains(event.relatedTarget)) {
      menu.open = false;
    }
  });

  // remember the filters' state (toggle does not bubble: capture)
  document.addEventListener('toggle', (event) => {
    const facet = event.target;
    if (!(facet instanceof HTMLDetailsElement) || !facet.dataset.facet) {
      return;
    }
    const state = readFacets();
    state[facet.dataset.facet] = facet.open;
    try {
      sessionStorage.setItem(KEY, JSON.stringify(state));
    } catch (error) {
      if (!(error instanceof DOMException)) {
        throw error;
      }
      // storage full or blocked: the filters start as Angular's defaults next time
    }
  }, true);

  const restoreFacets = () => {
    const state = readFacets();
    for (const facet of document.querySelectorAll('details.facet[data-facet]')) {
      const wanted = state[facet.dataset.facet];
      if (typeof wanted !== 'boolean' || wanted === facet.open || (!wanted && facet.hasAttribute('data-applied'))) {
        continue;
      }
      // as if the page had been drawn so: without the slide
      facet.classList.add('no-motion');
      facet.open = wanted;
      requestAnimationFrame(() => requestAnimationFrame(() => facet.classList.remove('no-motion')));
    }
  };

  restoreFacets();
  document.addEventListener('plain:load', restoreFacets);
})();
