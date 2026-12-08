// Live search (plugins/search; docs/live-search.md). On a search page
// (the element marked data-live-search="<path>": /search, the search tab of
// communities and collections, related items, admin search, MyDSpace) a
// click on a filter value, an applied-filter chip, "Reset filters", a page
// number, the view switch, "Show more"/"Show less", and the submission of the
// search form, the sort and page-size selects or a filter's search or range
// form do not load a new page: the script
//   - asks the server for the parts that change, rendered by the same code
//     as the page: ?_fragment=search (the results, chips, pagination, sort
//     controls, filter headings) and ?_fragment=facet:<name> for every filter
//     (one DSpace request each), all in parallel;
//   - puts them in place: the search form itself stays (its query input
//     keeps focus and the quick-search dropdown bound to it), the filters
//     keep their open/closed state and the old values stay (dimmed) until
//     the new ones come, the scroll position stays;
//   - updates the address (pushState; back/forward load the parts again),
//     the language switch links, reads "Showing x - y of z" to screen
//     readers, moves focus only where the activated element went away (to
//     the results heading after a page number, scrolled to when off screen);
//   - aborts what it was loading when a newer click comes.
// A page for a browser that runs scripts has its filters as placeholders
// (the plain_js cookie, set by src/layout/client.js, tells the server); they
// are filled in here. A page script (app.pageScript 'live-search') of the
// pages with a search.
// Anything unexpected (an error status, an answer that is not the fragment)
// loads the address as a normal page. Instant navigation (plugins/instant)
// leaves these clicks, and back/forward between them, to this script
// (plain.liveSearch.owns / handlesPop).
(() => {
  'use strict';

  if (window.plainLiveSearch) {
    return; // the bundle ran twice
  }
  window.plainLiveSearch = true;
  const plain = window.plain = window.plain || {};
  if (typeof fetch !== 'function' || typeof DOMParser !== 'function' || typeof AbortController !== 'function'
    || typeof history === 'undefined' || !history.pushState) {
    return;
  }

  const PARAM = '_fragment';
  const REGION = '[data-live-search]';
  let current = null; // AbortController of what is loading
  let shown = location.href; // the address whose results are on screen
  let busyTimer = null;

  class Fallback extends Error {}

  // ---- which links and forms ------------------------------------------------

  function regionOf(el) {
    return el && el.closest ? el.closest(REGION) : null;
  }

  /** Does a link or form of this region go to other results of the same search? */
  function ownsUrl(region, url) {
    if (url.origin !== location.origin || url.pathname !== region.getAttribute('data-live-search')) {
      return false;
    }
    const here = new URL(location.href);
    return !(url.hash && url.search === here.search); // a jump within the page
  }

  function skipped(link) {
    const target = link.getAttribute('target');
    return link.hasAttribute('download') || (target && target !== '_self')
      || /(^|\s)external(\s|$)/.test(link.getAttribute('rel') || '') || Boolean(link.closest('[data-no-instant]'));
  }

  /** Is this link one the live search takes (instant navigation then leaves it alone)? */
  function owns(link) {
    const region = regionOf(link);
    if (!region || !link.getAttribute('href') || skipped(link)) {
      return false;
    }
    return ownsUrl(region, new URL(link.getAttribute('href'), location.href));
  }

  /**
   * The address a GET form of the region goes to, as the server would
   * redirect it: a filter's search box (fq.<name>=text) becomes the filter
   * f.<name>=text,query, back on page 1.
   */
  function formUrl(form, submitter) {
    const attr = (name, formName) => (submitter && submitter.getAttribute(formName)) || form.getAttribute(name) || '';
    if ((attr('method', 'formmethod') || 'get').toLowerCase() !== 'get' || form.closest('[data-no-instant]')) {
      return null;
    }
    const url = new URL(attr('action', 'formaction') || location.href, location.href);
    const entries = [...new FormData(form)];
    if (submitter && submitter.name) {
      entries.push([submitter.name, submitter.value]);
    }
    const params = new URLSearchParams();
    const facetQueries = [];
    for (const [key, value] of entries) {
      if (typeof value !== 'string') {
        return null; // a file
      }
      if (key.startsWith('fq.')) {
        facetQueries.push([key.slice(3), value.trim()]);
      } else {
        params.append(key, value);
      }
    }
    if (facetQueries.length) {
      params.delete('page');
      for (const [name, text] of facetQueries) {
        if (text) {
          params.append(`f.${name}`, `${text},query`);
        }
      }
    }
    url.search = params.toString();
    url.hash = '';
    return url;
  }

  /** Back/forward between two addresses of the search on screen: the live search's (not instant's). */
  function handlesPop(event) {
    const region = document.querySelector(REGION);
    return Boolean(region && event && event.state && event.state.plainSearch === location.pathname
      && region.getAttribute('data-live-search') === location.pathname && new URL(shown).pathname === location.pathname);
  }

  /** The facets ("Show more" / "Show less") whose paging alone differs between two addresses, or null. */
  function pagedFacets(from, to) {
    const rest = (url) => [...url.searchParams.entries()]
      .filter(([k]) => k !== 'more' && !k.startsWith('more.')).map(([k, v]) => `${k}=${v}`).sort().join('&');
    if (from.pathname !== to.pathname || rest(from) !== rest(to)) {
      return null;
    }
    const names = [from.searchParams.get('more'), to.searchParams.get('more')].filter(Boolean);
    return names.length ? [...new Set(names)] : null;
  }

  // ---- loading ----------------------------------------------------------------

  function fragmentUrl(url, name) {
    const u = new URL(url.href);
    u.hash = '';
    u.searchParams.set(PARAM, name);
    return u.href;
  }

  const listHeader = (response, name) => (response.headers.get(name) || '').split(' ').filter(Boolean);

  function fetchFragment(url, name, signal) {
    return fetch(fragmentUrl(url, name), {
      credentials: 'same-origin', signal, headers: { Accept: 'text/html', 'X-Plain-Fragment': name },
    }).then((response) => {
      if (!response.ok || response.headers.get('X-Plain-Fragment') !== name) {
        if (response.body) {
          response.body.cancel();
        }
        throw new Fallback(`fragment ${name}: status ${response.status}`);
      }
      return response.text().then((text) => ({
        text, scripts: listHeader(response, 'X-Plain-Scripts'), styles: listHeader(response, 'X-Plain-Styles'),
      }));
    });
  }

  function parse(text, selector) {
    const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${text}</body></html>`, 'text/html');
    const el = doc.querySelector(selector);
    return el ? document.adoptNode(el) : null;
  }

  function hrefs(selector, attr) {
    return [...document.querySelectorAll(selector)].map((el) => new URL(el.getAttribute(attr), location.href).href);
  }

  /** Page stylesheets a fragment needs (a map view), loaded before it is shown. */
  function loadStyles(list) {
    const have = hrefs('link[rel="stylesheet"]', 'href');
    return Promise.all(list.filter((href) => !have.includes(new URL(href, location.href).href)).map((href) => new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.addEventListener('load', resolve);
      link.addEventListener('error', resolve); // shown without it, as a page would be
      setTimeout(resolve, 3000);
      document.head.appendChild(link);
    })));
  }

  /** Page scripts a fragment needs, after it is in place (they initialise themselves). */
  function loadScripts(list) {
    const have = hrefs('script[src]', 'src');
    for (const src of list) {
      if (!have.includes(new URL(src, location.href).href)) {
        const script = document.createElement('script');
        script.src = src;
        script.async = false; // in order, as deferred scripts run
        document.body.appendChild(script);
      }
    }
  }

  // ---- putting the parts in place -------------------------------------------------

  const dispatch = (type, detail) => document.dispatchEvent(new CustomEvent(type, { detail }));

  /**
   * The search form stays where it is (the visitor may be typing in it; the
   * quick-search dropdown is bound to its input; a moved input would lose
   * focus): only its hidden fields, the scope and, unless the visitor is in
   * it, the query take the new values.
   */
  function syncForm(form, fresh, typing) {
    for (const input of form.querySelectorAll('input[type="hidden"]')) {
      input.remove();
    }
    const query = form.querySelector('input[name="query"]');
    for (const input of fresh.querySelectorAll('input[type="hidden"]')) {
      form.insertBefore(input, query || null);
    }
    const scope = form.querySelector('select[name="scope"]');
    const freshScope = fresh.querySelector('select[name="scope"]');
    if (scope && freshScope) {
      scope.replaceWith(freshScope);
    }
    const freshQuery = fresh.querySelector('input[name="query"]');
    if (query && freshQuery && !(typing && document.activeElement === query) && query.value !== freshQuery.value) {
      query.value = freshQuery.value;
    }
  }

  function facetIn(region, name) {
    return [...region.querySelectorAll('details[data-facet]')].find((el) => el.getAttribute('data-facet') === name) || null;
  }

  /**
   * The new results in the region: its children are replaced, except the
   * search form (kept, synchronised); its attributes are the new ones (a new
   * data-search-event). Loaded filters stay (dimmed) in place of their
   * placeholders until their values come.
   */
  function showResults(region, fresh, url, typing) {
    const active = document.activeElement;
    let form = region.querySelector('form.search-form');
    const freshForm = fresh.querySelector('form.search-form');
    if (!form || !freshForm || form.parentNode !== region || freshForm.parentNode !== fresh) {
      form = null;
    } else {
      syncForm(form, freshForm, typing);
    }
    for (const placeholder of fresh.querySelectorAll('[data-live-facet]')) {
      const loaded = facetIn(region, placeholder.getAttribute('data-live-facet'));
      if (loaded && !loaded.hasAttribute('data-live-facet')) {
        markStale(loaded);
        placeholder.replaceWith(loaded);
      }
    }
    const going = [...region.children].filter((el) => el !== form);
    dispatch('plain:unload', { url: url.href, roots: going });
    for (const el of going) {
      el.remove();
    }
    for (const name of [...region.getAttributeNames()]) {
      if (!fresh.hasAttribute(name)) {
        region.removeAttribute(name);
      }
    }
    for (const name of fresh.getAttributeNames()) {
      region.setAttribute(name, fresh.getAttribute(name));
    }
    const coming = [...fresh.children];
    const at = form ? coming.indexOf(freshForm) : -1;
    coming.forEach((el, i) => {
      if (i < at) {
        region.insertBefore(el, form);
      } else if (i > at) {
        region.appendChild(el);
      }
    });
    // a filter link the visitor used was moved along with its filter: focus stays on it
    if (active && active !== document.activeElement && region.contains(active)) {
      active.focus({ preventScroll: true });
    }
    dispatch('plain:load', { url: url.href, partial: true, roots: coming.filter((el) => el !== freshForm) });
  }

  /** One filter with its new values (none: it goes, as Angular hides an empty filter). */
  function showFacet(region, name, text, url) {
    const el = facetIn(region, name);
    if (!el) {
      return;
    }
    const fresh = text.trim() ? parse(text, 'details[data-facet]') : null;
    const hadFocus = el.contains(document.activeElement);
    dispatch('plain:unload', { url: url.href, roots: [el] });
    if (!fresh) {
      el.remove();
      if (hadFocus) {
        focusOn(region.querySelector('[data-instant-anchor]'));
      }
      return;
    }
    // the visitor's open/closed state, unless a value is applied or it pages ("Show more"): then open
    if (!fresh.hasAttribute('data-applied') && url.searchParams.get('more') !== name) {
      fresh.open = el.open;
    }
    fresh.classList.add('no-motion'); // as if drawn so: no slide (themes/dspace)
    el.replaceWith(fresh);
    requestAnimationFrame(() => requestAnimationFrame(() => fresh.classList.remove('no-motion')));
    if (hadFocus) {
      focusOn(fresh.querySelector('summary'));
    }
    dispatch('plain:load', { url: url.href, partial: true, roots: [fresh] });
  }

  /** A filter that could not be loaded: its old values stay, a placeholder goes. */
  function facetFailed(region, name, error) {
    console.error(`live search: the filter ${name} could not be loaded`, error);
    const el = facetIn(region, name);
    if (el && el.hasAttribute('data-live-facet')) {
      el.remove();
    } else if (el) {
      el.removeAttribute('data-live-stale');
      const pending = el.querySelector('.facet-pending');
      if (pending) {
        pending.remove();
      }
    }
  }

  /**
   * A filter whose new values are on their way: dimmed (search.css), and
   * Angular's ds-loading dots (without the message) under its values unless
   * they come within 150 ms. The filter is replaced as a whole when they come.
   */
  function markStale(el) {
    el.setAttribute('data-live-stale', '');
    setTimeout(() => {
      if (!el.isConnected || !el.hasAttribute('data-live-stale') || el.querySelector('.facet-pending')) {
        return;
      }
      const loading = document.createElement('div');
      loading.className = 'ds-loading facet-pending';
      const dots = document.createElement('div');
      dots.className = 'loader';
      dots.setAttribute('aria-hidden', 'true');
      for (let i = 1; i <= 10; i++) {
        const dot = document.createElement('span');
        dot.className = `l-${i}`;
        dots.append(dot);
      }
      loading.append(dots);
      el.append(loading);
    }, 150);
  }

  /** Loads the filters of this region still shown as placeholders. */
  function fillPlaceholders(region, url, signal, ready) {
    const names = [...region.querySelectorAll('[data-live-facet]')]
      .filter((el) => !el.hasAttribute('data-live-requested'))
      .map((el) => {
        el.setAttribute('data-live-requested', '');
        return el.getAttribute('data-live-facet');
      });
    return Promise.all(names.map((name) => loadFacet(region, url, name, signal, ready)));
  }

  function loadFacet(region, url, name, signal, ready, request) {
    return (request || fetchFragment(url, `facet:${name}`, signal))
      // after the results; when they failed, visit() loads the whole page instead
      .then((answer) => (ready || Promise.resolve()).then((shownRegion) => {
        if (!signal.aborted && shownRegion !== null) {
          showFacet(currentRegion(region), name, answer.text, url);
        }
      }, (error) => {
        console.debug('live search: results failed, filter left', name, error);
      }))
      .catch((error) => {
        if (error && error.name === 'AbortError') {
          return;
        }
        if (!signal.aborted) {
          facetFailed(currentRegion(region), name, error);
        }
      });
  }

  // the region object may have been replaced meanwhile (results came)
  let latestRegion = null;
  const currentRegion = (fallback) => (latestRegion && latestRegion.isConnected ? latestRegion : fallback);

  function announce(text) {
    let region = document.querySelector('.plain-live-announcer');
    if (!region) {
      region = document.createElement('div');
      region.className = 'plain-live-announcer visually-hidden';
      region.setAttribute('aria-live', 'polite');
      region.setAttribute('role', 'status');
      document.body.appendChild(region);
    }
    region.textContent = '';
    setTimeout(() => { region.textContent = text; }, 100); // a change the screen reader notices
  }

  function focusOn(el) {
    if (!el) {
      return;
    }
    if (!el.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(el.tagName)) {
      el.setAttribute('tabindex', '-1');
    }
    el.focus({ preventScroll: true });
  }

  function busy(region, on) {
    clearTimeout(busyTimer);
    const results = region.querySelector('.results-section');
    const indicator = region.querySelector('.live-loading');
    if (on) {
      region.setAttribute('aria-busy', 'true');
      if (results) {
        results.classList.add('live-busy');
      }
      // Angular's ds-loading ("Loading search results..." and the dots) where the
      // results go, unless the answer is quick
      busyTimer = setTimeout(() => {
        if (indicator) {
          indicator.hidden = false;
        }
      }, 150);
    } else {
      region.removeAttribute('aria-busy');
      if (results) {
        results.classList.remove('live-busy');
      }
      if (indicator) {
        indicator.hidden = true;
      }
    }
  }

  /** The language switch links come back to the address shown. */
  function updateLanguageLinks(url) {
    for (const link of document.querySelectorAll('a[href^="/_plain/lang"]')) {
      const href = new URL(link.getAttribute('href'), location.href);
      href.searchParams.set('next', url.pathname + url.search);
      link.setAttribute('href', href.pathname + href.search);
    }
  }

  function rememberScroll() {
    history.replaceState(Object.assign({}, history.state, { plainInstant: true, scrollY: window.scrollY }), '');
  }

  function record(url, how) {
    if (how === 'push') {
      rememberScroll();
      history.pushState({ plainInstant: true, scrollY: 0, plainSearch: url.pathname }, '', url.href);
    }
    shown = url.href;
    updateLanguageLinks(url);
  }

  /** The normal navigation (also the fallback when something does not fit). */
  function full(url, how) {
    if (how === 'pop') {
      location.reload();
    } else {
      location.assign(url.href);
    }
  }

  /**
   * Shows the results of url in region. options: history ('push' | 'pop'),
   * scrollY (pop), pagination (the visitor chose a page: focus and scroll to
   * the results).
   */
  function visit(region, url, options = {}) {
    if (current) {
      current.abort();
    }
    const controller = new AbortController();
    current = controller;
    const { signal } = controller;
    const how = options.history || 'push';
    const split = region.hasAttribute('data-live-facets');
    const paged = split ? pagedFacets(new URL(shown), url) : null;
    const names = paged || (split ? (region.getAttribute('data-live-facets') || '').split(' ').filter(Boolean) : []);
    const facetRequests = new Map(names.map((name) => [name, fetchFragment(url, `facet:${name}`, signal)]));
    for (const name of names) {
      const el = facetIn(region, name);
      if (el && !el.hasAttribute('data-live-facet')) {
        markStale(el);
      }
    }

    let results;
    if (paged) {
      results = Promise.resolve(region);
    } else {
      busy(region, true);
      results = fetchFragment(url, 'search', signal).then((answer) => loadStyles(answer.styles).then(() => {
        if (signal.aborted) {
          return null;
        }
        const fresh = parse(answer.text, REGION);
        if (!fresh) {
          throw new Fallback('no search region in the answer');
        }
        const active = document.activeElement;
        const lostFocus = region.contains(active);
        // placeholders whose values are on their way already
        for (const el of fresh.querySelectorAll('[data-live-facet]')) {
          if (facetRequests.has(el.getAttribute('data-live-facet'))) {
            el.setAttribute('data-live-requested', '');
          }
        }
        busy(region, false);
        record(url, how);
        showResults(region, fresh, url, how !== 'pop'); // back/forward: the query of that address
        latestRegion = region;
        loadScripts(answer.scripts);
        const anchor = region.querySelector('[data-instant-anchor]');
        if (how === 'pop' && typeof options.scrollY === 'number') {
          window.scrollTo(0, options.scrollY);
        } else if (options.pagination && anchor) {
          const top = anchor.getBoundingClientRect().top;
          if (top < 0 || top > window.innerHeight) {
            anchor.scrollIntoView({ block: 'start' });
          }
        }
        if (options.pagination || (lostFocus && !region.contains(active))) {
          focusOn(anchor);
        }
        const summary = region.querySelector('[data-instant-announce]');
        const empty = region.querySelector('.empty');
        const text = (summary && summary.textContent.trim()) || (empty && empty.textContent.trim());
        if (text) {
          announce(text);
        }
        return region;
      }));
    }
    const facets = [...facetRequests.entries()].map(([name, request]) => loadFacet(region, url, name, signal, results, request));
    if (paged) {
      Promise.all(facets).then(() => { // loadFacet handles its own failures
        if (!signal.aborted) {
          record(url, how);
        }
      });
    }
    return Promise.all([results, ...facets]).catch((error) => {
      if ((error && error.name === 'AbortError') || signal.aborted) {
        return;
      }
      if (!(error instanceof Fallback)) {
        console.error('live search: loading the page instead', error);
      } else {
        console.info(`live search: loading the page instead (${error.message})`);
      }
      full(url, how);
    }).finally(() => {
      if (current === controller) {
        current = null;
        if (region.isConnected) {
          busy(region, false);
        }
      }
    });
  }

  // ---- events -------------------------------------------------------------------

  // on document: before instant navigation's listeners on window, which then see defaultPrevented
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    const link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    if (!link || !owns(link)) {
      return;
    }
    event.preventDefault();
    visit(regionOf(link), new URL(link.getAttribute('href'), location.href), {
      history: 'push', pagination: Boolean(link.closest('.pagination')),
    });
  });

  document.addEventListener('submit', (event) => {
    const form = event.target;
    const region = regionOf(form);
    if (event.defaultPrevented || !region) {
      return;
    }
    const url = formUrl(form, event.submitter);
    if (!url || !ownsUrl(region, url)) {
      return;
    }
    event.preventDefault();
    visit(region, url, { history: 'push' });
  });

  window.addEventListener('popstate', (event) => {
    if (!handlesPop(event)) {
      return;
    }
    const url = new URL(location.href);
    const was = new URL(shown);
    if (url.search === was.search) {
      shown = location.href; // only the #hash changed
      return;
    }
    visit(document.querySelector(REGION), url, { history: 'pop', scrollY: event.state.scrollY });
  });

  const onPage = plain.onPage || ((fn) => fn(document));
  onPage((root) => {
    const regions = [...(root.matches && root.matches(REGION) ? [root] : []), ...root.querySelectorAll(REGION)];
    if (!regions.length) {
      return null;
    }
    if (current === null || root === document) {
      shown = location.href;
    }
    // this history entry belongs to the search: back/forward to it is the live search's
    if (!history.state || history.state.plainSearch !== location.pathname) {
      history.replaceState(Object.assign({}, history.state, { plainSearch: location.pathname }), '');
    }
    const url = new URL(location.href);
    for (const region of regions) {
      const waiting = [...region.querySelectorAll('[data-live-facet]')].some((el) => !el.hasAttribute('data-live-requested'));
      if (!waiting) {
        continue;
      }
      latestRegion = region;
      if (current) {
        fillPlaceholders(region, url, current.signal); // part of the visit under way
        continue;
      }
      // the page's own filters: a click meanwhile aborts them (it loads them again)
      const controller = new AbortController();
      current = controller;
      fillPlaceholders(region, url, controller.signal).finally(() => {
        if (current === controller) {
          current = null;
        }
      });
    }
    return null;
  });

  plain.liveSearch = {
    owns, handlesPop, formUrl, pagedFacets, visit, fragmentUrl,
  };
})();
