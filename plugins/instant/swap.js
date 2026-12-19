// Instant navigation, swap mode (plugins/instant; docs/instant-navigation.md).
// Links and GET forms of this site load the next page with fetch and put it
// in place of the current one, without a full reload (HTML over the wire, as
// Hotwire Turbo Drive):
//   - the new <body> replaces the old one (head: title, lang, the page's own
//     stylesheets and meta tags); on the same route a page that marks parts
//     of <main> with data-instant-region (search: results and filters) gets
//     only those parts replaced, the scroll position and the open/closed
//     state of <details data-instant-key> kept;
//   - history: pushState, back/forward swap too, scroll positions restored;
//   - focus moves to the new page's heading and its title is announced;
//   - page scripts: "plain:unload" before the swap, "plain:load" after it
//     (plain.onPage in src/layout/client.js), scripts the new page needs and
//     this one did not have are loaded;
//   - links are loaded ahead on hover (65 ms), touch or press, and the
//     click uses that answer (X-Plain-Instant: prefetch; view statistics are
//     posted only by pages that are shown).
// A full page load instead: modifier keys, other buttons, target, download,
// data-no-instant, other sites, excluded addresses (meta plain-instant),
// files, POST forms, an answer that is not a 2xx HTML page or is a download,
// a page of another release (data-version), a page marked
// data-instant="reload" (entering or leaving it), a page with inline
// scripts in <body> or other inline scripts in <head> (plain's pages have
// none: the Content-Security-Policy allows none), a page whose head scripts
// (app.headScript) are told otherwise (other data-head-* attributes on
// <html>: they run before the first paint, only on a full load), a
// cancelled "plain:before-visit", a network error.
(function () {
  'use strict';

  var plain = window.plain = window.plain || {};
  var meta = document.querySelector('meta[name="plain-instant"]');
  if (!meta || meta.getAttribute('content') !== 'swap' || typeof fetch !== 'function' || typeof DOMParser !== 'function'
    || typeof history === 'undefined' || !history.pushState) {
    return;
  }

  var version = meta.getAttribute('data-version');
  var excludePath = new RegExp(meta.getAttribute('data-exclude-path') || '^$');
  var excludeQuery = new RegExp(meta.getAttribute('data-exclude-query') || '^$');
  var SKIP = '[download], [target]:not([target="_self"]), [rel~="external"], [data-no-instant], [data-no-instant] *';
  // rel=nofollow (facet and sort links, the language switch) is swapped, but not loaded ahead
  var SKIP_PREFETCH = SKIP + ', [rel~="nofollow"]';
  var FILE = /\.(pdf|zip|gz|tgz|txt|bib|ris|json|csv|tsv|xml|xlsx?|docx?|pptx?|od[tsp]|png|jpe?g|gif|svg|webp|tiff?|mp3|mp4|m4a|webm|ogg|wav)$/i;
  var EXECUTABLE = /^(|text\/javascript|application\/javascript|module)$/i;
  var PREFETCH_TTL = 15000;
  var PREFETCH_MAX = 30;
  var HOVER_MS = 65;

  var prefetched = new Map(); // url -> { at, promise }
  var loaded = {}; // src of every script this document has run
  var current = null; // AbortController of the navigation in progress
  var here = location.href; // the address of the page shown
  var progressTimer = null;

  Array.prototype.forEach.call(document.querySelectorAll('script[src]'), function (script) {
    loaded[script.src] = true;
  });

  // ---- which links and forms -----------------------------------------------

  /**
   * Links of a search the live search (plugins/search/search.js) loads in
   * place: their clicks it takes itself (defaultPrevented), and they are not
   * loaded ahead as whole pages.
   */
  function liveOwns(link) {
    return Boolean(plain.liveSearch && plain.liveSearch.owns(link));
  }

  /** Is this address one to swap (and load ahead)? */
  function allowed(url) {
    return url.origin === location.origin && /^https?:$/.test(url.protocol)
      && !excludePath.test(url.pathname) && !excludeQuery.test(url.search.slice(1)) && !FILE.test(url.pathname);
  }

  function samePage(a, b) {
    return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
  }

  /** The URL a click on this link should swap to, or null for a normal navigation. */
  function linkTarget(link, event) {
    if (!link || typeof link.href !== 'string' || !link.getAttribute('href')) {
      return null; // no link, or an SVG link
    }
    if (event && (event.defaultPrevented || event.button !== 0
      || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) {
      return null;
    }
    if (link.matches(SKIP)) {
      return null;
    }
    var url = new URL(link.href, location.href);
    if (!allowed(url)) {
      return null;
    }
    if (url.hash && samePage(url, new URL(location.href))) {
      return null; // a jump within the page: the browser's own
    }
    return url;
  }

  /** The URL a submission of this form should swap to (GET forms only), or null. */
  function formTarget(form, submitter) {
    if (!form || form.tagName !== 'FORM' || form.closest('[data-no-instant]')
      || (submitter && submitter.hasAttribute('data-no-instant'))) {
      return null;
    }
    var attr = function (name, formName) {
      return (submitter && submitter.getAttribute(formName)) || form.getAttribute(name) || '';
    };
    if ((attr('method', 'formmethod') || 'get').toLowerCase() !== 'get') {
      return null; // POST forms are posted as without JavaScript
    }
    var target = attr('target', 'formtarget');
    if (target && target !== '_self') {
      return null;
    }
    if (form.querySelector('input[type="file"]')) {
      return null;
    }
    var url = new URL(attr('action', 'formaction') || location.href, location.href);
    var data = new FormData(form);
    if (submitter && submitter.name) {
      data.append(submitter.name, submitter.value);
    }
    url.search = new URLSearchParams(data).toString();
    url.hash = '';
    return allowed(url) ? url : null;
  }

  // ---- loading ---------------------------------------------------------------

  function request(href, signal, ahead) {
    return fetch(href, {
      credentials: 'same-origin',
      redirect: 'follow',
      signal: signal,
      priority: ahead ? 'low' : 'high',
      headers: { Accept: 'text/html', 'X-Plain-Instant': ahead ? 'prefetch' : '1' },
    }).then(function (response) {
      var result = {
        url: response.url || href,
        status: response.status,
        ok: response.ok,
        type: response.headers.get('Content-Type') || '',
        disposition: response.headers.get('Content-Disposition'),
        text: null,
      };
      if (!/^text\/html\b/i.test(result.type) || result.disposition) {
        if (response.body) {
          response.body.cancel(); // a file: the full navigation downloads it
        }
        return result;
      }
      return response.text().then(function (text) {
        result.text = text;
        return result;
      });
    });
  }

  function withoutHash(href) {
    return href.split('#')[0];
  }

  /** Loads a link ahead (hover, touch, press). */
  function prefetch(link) {
    if (!link || typeof link.href !== 'string' || link.matches(SKIP_PREFETCH) || liveOwns(link)) {
      return;
    }
    var url = linkTarget(link, null);
    if (!url) {
      return;
    }
    var href = withoutHash(url.href);
    var hit = prefetched.get(href);
    if (href === withoutHash(location.href) || (hit && Date.now() - hit.at < PREFETCH_TTL)) {
      return;
    }
    if (prefetched.size >= PREFETCH_MAX) {
      prefetched.delete(prefetched.keys().next().value);
    }
    var promise = request(href, undefined, true);
    promise.catch(function (error) {
      console.debug('instant navigation: prefetch of ' + href + ' failed; the click loads it again', error);
    });
    prefetched.set(href, { at: Date.now(), promise: promise });
  }

  /** The answer for a navigation: a fresh prefetch when there is one, else a request. */
  function load(href, signal) {
    var key = withoutHash(href);
    var hit = prefetched.get(key);
    prefetched.delete(key);
    if (!hit || Date.now() - hit.at >= PREFETCH_TTL) {
      return request(href, signal, false);
    }
    return hit.promise.then(function (result) {
      // a prefetch the server refused (a flash message pending) or that failed: ask again
      return result.ok ? result : request(href, signal, false);
    }, function () {
      return request(href, signal, false);
    });
  }

  // ---- decisions ------------------------------------------------------------

  /** Can this answer be swapped in? { reload: reason } when not. */
  function decideResponse(result) {
    if (!result.ok) {
      return { reload: 'status ' + result.status };
    }
    if (!/^text\/html\b/i.test(result.type)) {
      return { reload: 'not HTML: ' + result.type };
    }
    if (result.disposition) {
      return { reload: 'a download' };
    }
    if (new URL(result.url, location.href).origin !== location.origin) {
      return { reload: 'another site' };
    }
    return { reload: null };
  }

  function executable(script) {
    return EXECUTABLE.test((script.getAttribute('type') || '').trim());
  }

  function headScripts(doc) {
    return Array.prototype.filter.call(doc.head ? doc.head.querySelectorAll('script:not([src])') : [], executable)
      .map(function (s) { return s.textContent; }).join('\n');
  }

  /** The data-head-* attributes of <html>: what the head scripts (app.headScript) of a page are told. */
  function headFlags(doc) {
    var root = doc.documentElement;
    return root.getAttributeNames().filter(function (name) { return name.indexOf('data-head-') === 0; }).sort()
      .map(function (name) { return name + '=' + root.getAttribute(name); }).join(' ');
  }

  /** Can this parsed page be swapped in? { reload: reason } when not. */
  function decideDocument(doc) {
    var tag = doc.querySelector('meta[name="plain-instant"]');
    if (!tag || tag.getAttribute('content') !== 'swap' || tag.getAttribute('data-version') !== version) {
      return { reload: 'another release or configuration' };
    }
    if (doc.querySelector('[data-instant="reload"]')) {
      return { reload: 'the page asks for a full load' };
    }
    if (!doc.body || Array.prototype.some.call(doc.body.querySelectorAll('script:not([src])'), executable)) {
      return { reload: 'inline scripts in the page' };
    }
    if (headScripts(doc) !== headScripts(document)) {
      return { reload: 'other scripts in the head' };
    }
    if (headFlags(doc) !== headFlags(document)) {
      return { reload: 'other settings for the head scripts' };
    }
    return { reload: null };
  }

  // ---- swapping ---------------------------------------------------------------

  /** Outermost data-instant-region elements inside <main>, or outside it. */
  function regions(doc, inMain) {
    return Array.prototype.filter.call(doc.querySelectorAll('[data-instant-region]'), function (el) {
      var parent = el.parentElement && el.parentElement.closest('[data-instant-region]');
      return !parent && Boolean(el.closest('main')) === inMain;
    });
  }

  /**
   * [[old, new], …] when only regions change: the same path, the same
   * regions in <main> (by name, in order). Regions outside <main> (the
   * language switch) are replaced along with them. Null: swap the body.
   */
  function regionPairs(doc, url) {
    if (url.pathname !== location.pathname) {
      return null;
    }
    var name = function (el) { return el.getAttribute('data-instant-region'); };
    var olds = regions(document, true);
    var news = regions(doc, true);
    if (!olds.length || olds.length !== news.length || olds.some(function (el, i) { return name(el) !== name(news[i]); })) {
      return null;
    }
    var pairs = olds.map(function (el, i) { return [el, news[i]]; });
    regions(document, false).forEach(function (el) {
      var match = regions(doc, false).filter(function (n) { return name(n) === name(el); })[0];
      if (match) {
        pairs.push([el, match]);
      }
    });
    return pairs;
  }

  /** The visitor's open/closed <details data-instant-key> carry over to the new region. */
  function keepDetails(from, to) {
    Array.prototype.forEach.call(from.querySelectorAll('details[data-instant-key]'), function (old) {
      var key = old.getAttribute('data-instant-key');
      Array.prototype.forEach.call(to.querySelectorAll('details[data-instant-key]'), function (next) {
        if (next.getAttribute('data-instant-key') === key) {
          next.open = old.open;
        }
      });
    });
  }

  function headItems(head) {
    return Array.prototype.filter.call(head.children, function (el) {
      return el.tagName !== 'TITLE' && !(el.tagName === 'SCRIPT' && executable(el));
    });
  }

  /** New stylesheets of the next page, added (and loaded) before it is shown. */
  function addStyles(doc) {
    var have = {};
    headItems(document.head).forEach(function (el) { have[el.outerHTML] = true; });
    var waits = headItems(doc.head).filter(function (el) {
      return !have[el.outerHTML] && (el.tagName === 'STYLE' || (el.tagName === 'LINK' && /\bstylesheet\b/i.test(el.rel)));
    }).map(function (el) {
      var copy = document.importNode(el, true);
      document.head.appendChild(copy);
      if (copy.tagName !== 'LINK') {
        return Promise.resolve();
      }
      return new Promise(function (resolve) {
        copy.addEventListener('load', resolve);
        copy.addEventListener('error', resolve); // the page shows without it, as it would after a full load
        setTimeout(resolve, 3000);
      });
    });
    return Promise.all(waits);
  }

  /** Head: what the next page does not have goes, what it has more comes. */
  function syncHead(doc) {
    var next = {};
    headItems(doc.head).forEach(function (el) { next[el.outerHTML] = el; });
    headItems(document.head).forEach(function (el) {
      if (next[el.outerHTML]) {
        delete next[el.outerHTML];
      } else {
        el.remove();
      }
    });
    Object.keys(next).forEach(function (key) {
      document.head.appendChild(document.importNode(next[key], true));
    });
  }

  function syncRoot(doc) {
    ['lang', 'dir'].forEach(function (name) {
      var value = doc.documentElement.getAttribute(name);
      if (value === null) {
        document.documentElement.removeAttribute(name);
      } else {
        document.documentElement.setAttribute(name, value);
      }
    });
  }

  function scriptsOf(doc, base) {
    return Array.prototype.map.call(doc.querySelectorAll('body script[src]'), function (script) {
      return new URL(script.getAttribute('src'), base).href;
    });
  }

  /** "plain:load" for the scripts already here, then the scripts the page has more (in order). */
  function runScripts(sources, detail) {
    document.dispatchEvent(new CustomEvent('plain:load', { detail: detail }));
    sources.forEach(function (src) {
      if (loaded[src]) {
        return;
      }
      loaded[src] = true;
      var script = document.createElement('script');
      script.src = src;
      script.async = false; // in document order, as deferred scripts run
      document.body.appendChild(script);
    });
  }

  function announce(text) {
    var region = document.querySelector('.plain-instant-announcer');
    if (!region) {
      region = document.createElement('div');
      region.className = 'plain-instant-announcer';
      region.setAttribute('aria-live', 'polite');
      region.setAttribute('role', 'status');
      document.body.appendChild(region);
    }
    region.textContent = '';
    // a moment later: a live region that has just been added is not read otherwise
    setTimeout(function () { region.textContent = text; }, 100);
  }

  function focusOn(el) {
    if (!el) {
      return;
    }
    if (!el.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      el.setAttribute('tabindex', '-1');
    }
    el.focus({ preventScroll: true });
  }

  function hashTarget(hash) {
    if (!hash || hash.length < 2) {
      return null;
    }
    var id;
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch (error) {
      if (!(error instanceof URIError)) {
        throw error;
      }
      id = hash.slice(1); // not percent-encoded text
    }
    return document.getElementById(id);
  }

  function transition(render, quiet) {
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (quiet || reduce || !document.startViewTransition) {
      render();
      return Promise.resolve();
    }
    return document.startViewTransition(render).updateCallbackDone;
  }

  function rememberScroll() {
    var state = Object.assign({}, history.state, { plainInstant: true, scrollY: window.scrollY });
    history.replaceState(state, '');
  }

  /** Puts a parsed page in place of this one. */
  function show(doc, url, options) {
    var pairs = regionPairs(doc, url);
    var sources = scriptsOf(doc, url.href);
    var from = location.href;
    return addStyles(doc).then(function () {
      // roots: the parts of the page that go (null: all of it)
      document.dispatchEvent(new CustomEvent('plain:unload', {
        detail: { url: url.href, roots: pairs ? pairs.map(function (pair) { return pair[0]; }) : null },
      }));
      if (options.history === 'push') {
        rememberScroll();
        history.pushState({ plainInstant: true, scrollY: 0 }, '', url.href);
      } else if (options.history === 'replace') {
        history.replaceState({ plainInstant: true, scrollY: 0 }, '', url.href);
      }
      here = location.href;
      plain.referrer = from;
      return transition(function () {
        syncRoot(doc);
        document.title = doc.title;
        syncHead(doc);
        if (pairs) {
          pairs.forEach(function (pair) {
            keepDetails(pair[0], pair[1]);
            pair[0].replaceWith(document.adoptNode(pair[1]));
          });
        } else {
          document.body.replaceWith(document.adoptNode(doc.body));
        }
      }, Boolean(pairs));
    }).then(function () {
      // roots: the parts of the page that are new (the whole document after a full swap)
      runScripts(sources, {
        url: url.href, partial: Boolean(pairs), roots: pairs ? pairs.map(function (pair) { return pair[1]; }) : [document],
      });
      var target = hashTarget(url.hash);
      if (options.history === 'pop') {
        window.scrollTo(0, options.scrollY || 0);
      } else if (target) {
        target.scrollIntoView();
      } else if (pairs) {
        // the same page with other results: stay, unless the results start off screen
        var anchor = document.querySelector('main [data-instant-anchor]');
        var top = anchor ? anchor.getBoundingClientRect().top : 0;
        if (anchor && (top < 0 || top > window.innerHeight)) {
          anchor.scrollIntoView({ block: 'start' });
        }
        target = anchor;
      } else {
        window.scrollTo(0, 0);
      }
      focusOn(target || document.querySelector('main h1') || document.querySelector('main'));
      var summary = pairs && document.querySelector('main [data-instant-announce]');
      announce(summary && summary.textContent.trim() ? summary.textContent.trim() : document.title);
    });
  }

  /** The normal navigation (also the fallback whenever something does not fit). */
  function full(href, options) {
    if (options.history === 'pop') {
      location.replace(href);
    } else {
      location.assign(href);
    }
  }

  function progress(on) {
    clearTimeout(progressTimer);
    if (on) {
      progressTimer = setTimeout(function () {
        document.documentElement.classList.add('plain-instant-loading');
      }, 120);
    } else {
      document.documentElement.classList.remove('plain-instant-loading');
    }
  }

  /** Goes to url: { history: 'push' | 'replace' | 'pop', scrollY }. */
  function navigate(url, options) {
    options = options || {};
    var href = url.href;
    var before = new CustomEvent('plain:before-visit', { cancelable: true, detail: { url: href } });
    if (!document.dispatchEvent(before) || document.querySelector('[data-instant="reload"]')) {
      full(href, options);
      return Promise.resolve();
    }
    if (current) {
      current.abort();
    }
    var controller = new AbortController();
    current = controller;
    progress(true);
    return load(href, controller.signal).then(function (result) {
      if (controller !== current) {
        return null; // a newer navigation took over
      }
      var answer = decideResponse(result);
      var doc = answer.reload ? null : new DOMParser().parseFromString(result.text, 'text/html');
      if (doc) {
        answer = decideDocument(doc);
      }
      var finalUrl = new URL(result.url, location.href);
      if (!finalUrl.hash) {
        finalUrl.hash = url.hash;
      }
      if (answer.reload) {
        console.info('instant navigation: full load of ' + finalUrl.href + ' (' + answer.reload + ')');
        full(finalUrl.href, options);
        return null;
      }
      return show(doc, finalUrl, options);
    }).catch(function (error) {
      if (error && error.name === 'AbortError') {
        return;
      }
      console.error('instant navigation: could not swap to ' + href + ', loading it in full', error);
      full(href, options);
    }).finally(function () {
      if (controller === current) {
        current = null;
        progress(false);
      }
    });
  }

  // ---- events -----------------------------------------------------------------

  // on window: runs after the page's own click handlers (which may call preventDefault)
  window.addEventListener('click', function (event) {
    var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    var url = linkTarget(link, event);
    if (url) {
      event.preventDefault();
      navigate(url, { history: 'push' });
    }
  });

  window.addEventListener('submit', function (event) {
    if (event.defaultPrevented) {
      return;
    }
    var url = formTarget(event.target, event.submitter);
    if (url) {
      event.preventDefault();
      navigate(url, { history: 'push' });
    }
  });

  window.addEventListener('popstate', function (event) {
    var url = new URL(location.href);
    var was = new URL(here);
    here = location.href;
    if (samePage(url, was)) {
      return; // only the #hash changed
    }
    if (plain.liveSearch && plain.liveSearch.handlesPop(event)) {
      return; // other results of the search on screen: the live search loads them
    }
    if (!allowed(url)) {
      location.reload();
      return;
    }
    navigate(url, { history: 'pop', scrollY: event.state && event.state.scrollY });
  });

  var hoverTimer = null;
  var linkOf = function (event) {
    return event.target && event.target.closest ? event.target.closest('a[href]') : null;
  };
  document.addEventListener('mouseover', function (event) {
    var link = linkOf(event);
    clearTimeout(hoverTimer);
    if (link) {
      hoverTimer = setTimeout(function () { prefetch(link); }, HOVER_MS);
    }
  }, { passive: true });
  document.addEventListener('mouseout', function () { clearTimeout(hoverTimer); }, { passive: true });
  document.addEventListener('touchstart', function (event) { prefetch(linkOf(event)); }, { passive: true });
  document.addEventListener('mousedown', function (event) { prefetch(linkOf(event)); }, { passive: true });

  // scroll positions: kept in the history entry, restored by the swap on back/forward
  var scrollTimer = null;
  window.addEventListener('scroll', function () {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(rememberScroll, 150);
  }, { passive: true });
  // the browser restores the scroll position of full page loads (reload,
  // back to a page that was not swapped), the swap that of swapped pages
  history.scrollRestoration = 'manual';
  window.addEventListener('pagehide', function () { history.scrollRestoration = 'auto'; });
  window.addEventListener('pageshow', function () { history.scrollRestoration = 'manual'; });
  if (history.state && history.state.plainInstant) {
    window.scrollTo(0, history.state.scrollY || 0); // back to this entry after a full load
  } else {
    rememberScroll();
  }

  plain.instant = {
    linkTarget: linkTarget,
    formTarget: formTarget,
    decideResponse: decideResponse,
    decideDocument: decideDocument,
    regionPairs: regionPairs,
    keepDetails: keepDetails,
    navigate: navigate,
    prefetch: prefetch,
    prefetched: prefetched,
  };
}());
