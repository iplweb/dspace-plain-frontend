// dspace theme: what dspace-angular 10.1's chrome does that CSS alone cannot.
//  - phones: the menu button opens and closes the navigation (it slides down, theme.css);
//  - phones: "Search Tools" slides the search sidebar in, "Back to results" out
//    (without JavaScript the button is a link to the filters below the results);
//  - desktop: the navbar's dropdowns open while the pointer is over them (Angular's
//    expandable navbar sections, mouseenter / mouseleave);
//  - search filters stay opened or closed as the visitor left them for the rest of
//    the visit (Angular keeps them in its store); a filter with a value applied is
//    always open;
//  - a thumbnail that does not load gives way to the placeholder, as in Angular
//    (ds-thumbnail); no spinner while it loads (the site's choice: the page looks
//    ready sooner with the image simply appearing);
//  - content a script swaps in (instant navigation's swap, the live search) fades in
//    as in Angular (fadeIn, 300 ms; a filter's values: facetLoad, 100 ms): the new
//    elements get .ds-fade / .ds-facet-load on "plain:load" (theme.css). Only those:
//    the rest of the page, drawn by the server, never fades (a flicker in dark mode).
// Event handlers are delegated and installed once; the per-page part runs at load
// and again on `plain:load` (dispatched after a page swap).
(() => {
  if (window.plainDspaceTheme) {
    return;
  }
  window.plainDspaceTheme = true;
  // Angular's @fadeIn / @fadeInOut hosts (theme.css has the same list)
  const FADE = '.item-page, .page-community main > :not(.breadcrumbs), .page-collection main > :not(.breadcrumbs), '
    + '.results-section > .results, .results-grid, .results-cards, .page-browse .results, .page-browse .entries, .recent > .results';
  const play = (el, name) => {
    el.classList.remove(name);
    el.classList.add(name);
    el.addEventListener('animationend', () => el.classList.remove(name), { once: true });
  };
  // a placeholder filter filled in right after the page loaded: no fade (it would play with the first paint)
  const placeholders = new Set();
  document.addEventListener('plain:unload', (event) => {
    for (const root of (event.detail && event.detail.roots) || []) {
      if (root instanceof Element && root.hasAttribute('data-live-facet')) {
        placeholders.add(root.getAttribute('data-live-facet'));
      }
    }
  });
  document.addEventListener('plain:load', (event) => {
    const roots = event.detail && event.detail.roots;
    for (const given of roots || [document]) {
      const root = given === document ? document.body : given; // a whole page swapped in
      if (!(root instanceof Element)) {
        continue;
      }
      const found = [...root.querySelectorAll(FADE)];
      if (root.matches(FADE)) {
        found.push(root);
      }
      for (const el of found) {
        play(el, 'ds-fade');
      }
      // a filter's new values came (the live search): facetLoad, when they are shown
      if (root.matches('details.facet') && placeholders.delete(root.getAttribute('data-facet'))) {
        continue;
      }
      if (root.matches('details.facet[open]')) {
        for (const el of root.querySelectorAll(':scope > :not(summary)')) {
          play(el, 'ds-facet-load');
        }
      }
    }
  });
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
    // the results are hidden while the filters are in: the focus goes with the
    // panel, to its "Back to results" button, and back to "Search Tools" after (WCAG 2.4.3)
    const target = open ? layout.querySelector('[data-search-tools-close]') : layout.querySelector('[data-search-tools]');
    target?.focus();
  };
  // Escape on a phone: the filters slide out again
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) {
      return;
    }
    const layout = document.querySelector('.search-layout.sidebar-open');
    if (layout && layout.contains(document.activeElement)) {
      event.preventDefault();
      setSidebar(layout, false);
    }
  });

  const setNav = (toggle, open) => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.closest('.site-header').classList.toggle('nav-open', open);
  };
  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-nav-toggle]');
    if (toggle) {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      setNav(toggle, open);
      // the button comes after the navigation in the page: opened from the
      // keyboard (no pointer: detail 0), the focus goes to its first link, or
      // Tab would leave the menu behind (WCAG 2.4.3)
      if (open && event.detail === 0) {
        document.getElementById(toggle.getAttribute('aria-controls'))?.querySelector('a[href], summary')?.focus();
      }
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

  // a hover menu closed with Escape (src/ui/ui.js) stays closed while the
  // pointer is still over it, until the pointer leaves (WCAG 1.4.13: dismissible)
  let dismissed = null;
  document.addEventListener('plain:menu-escape', (event) => {
    if (event.target.matches?.('.main-nav details.menu')) {
      dismissed = event.target;
    }
  });
  document.addEventListener('mouseover', (event) => {
    const menu = hoverMenus.matches && event.target.closest('.main-nav details.menu');
    if (menu && menu !== dismissed && !menu.open && !menu.contains(event.relatedTarget)) {
      menu.open = true;
    }
  });
  document.addEventListener('mouseout', (event) => {
    const menu = hoverMenus.matches && event.target.closest('.main-nav details.menu');
    if (menu && !menu.contains(event.relatedTarget)) {
      if (menu === dismissed) {
        dismissed = null;
      }
      if (menu.open) {
        menu.open = false;
      }
    }
  });
  // Escape in the phone navigation closes it and gives the focus back to its button
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) {
      return;
    }
    const toggle = document.querySelector('[data-nav-toggle][aria-expanded="true"]');
    const nav = toggle && document.getElementById(toggle.getAttribute('aria-controls'));
    if (nav && (nav.contains(document.activeElement) || document.activeElement === toggle)) {
      if (nav.querySelector('details[open]')) {
        return; // first Escape: the open submenu (ui.js); the next one: the navigation
      }
      setNav(toggle, false);
      toggle.focus();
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

  // ds-thumbnail: an image that does not load (a restricted thumbnail: 403) gives way to the
  // placeholder, as Angular falls back to it. Angular's spinner while it loads is left out on
  // purpose: the image simply appears.
  // In the covers view the generated title page under the image shows instead.
  const THUMBS = '.ds-thumb > img, .grid-thumb > img, .cover-page > img';
  const thumbFailed = (img) => {
    const box = img.parentElement;
    if (box.classList.contains('cover-page')) {
      box.classList.remove('has-image');
      img.remove();
      return;
    }
    if (!box.dataset.placeholder) {
      return;
    }
    const placeholder = document.createElement('span');
    placeholder.className = box.classList.contains('grid-thumb') ? 'grid-thumb-placeholder' : 'thumbnail-placeholder';
    placeholder.textContent = box.dataset.placeholder;
    img.replaceWith(placeholder);
  };
  const watchThumbs = (root) => {
    for (const img of root.querySelectorAll(THUMBS)) {
      if (img.complete) {
        if (!img.naturalWidth) {
          thumbFailed(img); // failed before this script ran
        }
        continue;
      }
      img.addEventListener('error', () => thumbFailed(img), { once: true });
    }
  };

  restoreFacets();
  watchThumbs(document);
  document.addEventListener('plain:load', (event) => {
    restoreFacets();
    for (const given of (event.detail && event.detail.roots) || [document]) {
      if (given === document || given instanceof Element) {
        watchThumbs(given);
      }
    }
  });
})();
