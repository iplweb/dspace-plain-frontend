// Instant navigation, prefetch mode (plugins/instant): for browsers without
// the Speculation Rules API, and for pages served over plain http (the page's
// <script type="speculationrules"> does the work in the others: Chrome runs
// speculation-rules prefetches only in a secure context, https or localhost,
// and refuses the rest with PrefetchNotEligibleSchemeIsNotHttps). A link of this site the pointer rests on
// (65 ms) or that is touched or pressed gets a <link rel=prefetch>, so the
// click finds the page in the browser's cache. Same exclusions as the rules
// (<meta name="plain-instant">); at most 30 pages per page view.
(function () {
  var meta = document.querySelector('meta[name="plain-instant"]');
  var script = window.HTMLScriptElement;
  var rules = script && script.supports && script.supports('speculationrules');
  if (!meta || (rules && window.isSecureContext)) {
    return;
  }
  var probe = document.createElement('link');
  if (!probe.relList || !probe.relList.supports || !probe.relList.supports('prefetch')) {
    return; // Safari: no prefetch hint to give
  }
  var excludePath = new RegExp(meta.getAttribute('data-exclude-path') || '^$');
  var excludeQuery = new RegExp(meta.getAttribute('data-exclude-query') || '^$');
  var SKIP = '[download], [target]:not([target="_self"]), [rel~="external"], [rel~="nofollow"], [data-no-instant], [data-no-instant] *';
  var done = {};
  var count = 0;
  var timer = null;

  function wanted(link) {
    if (!link || !link.href || link.matches(SKIP)) {
      return null;
    }
    if (window.plain && window.plain.liveSearch && window.plain.liveSearch.owns(link)) {
      return null; // the live search loads these results in place (plugins/search/search.js)
    }
    var url = new URL(link.href, location.href);
    if (url.origin !== location.origin || excludePath.test(url.pathname) || excludeQuery.test(url.search.slice(1))) {
      return null;
    }
    url.hash = '';
    if (url.href === location.href.split('#')[0] || done[url.href] || count >= 30) {
      return null;
    }
    return url.href;
  }

  function prefetch(link) {
    var href = wanted(link);
    if (!href) {
      return;
    }
    done[href] = true;
    count += 1;
    var hint = document.createElement('link');
    hint.rel = 'prefetch';
    hint.as = 'document';
    hint.href = href;
    document.head.appendChild(hint);
  }

  function linkOf(event) {
    return event.target.closest ? event.target.closest('a[href]') : null;
  }

  document.addEventListener('mouseover', function (event) {
    var link = linkOf(event);
    clearTimeout(timer);
    if (link) {
      timer = setTimeout(function () { prefetch(link); }, 65);
    }
  }, { passive: true });
  document.addEventListener('mouseout', function () { clearTimeout(timer); }, { passive: true });
  document.addEventListener('touchstart', function (event) { prefetch(linkOf(event)); }, { passive: true });
  document.addEventListener('mousedown', function (event) { prefetch(linkOf(event)); }, { passive: true });
}());
