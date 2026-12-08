// What instant navigation (plugins/instant) never loads ahead of a click and
// never swaps in place: one list, written as URL patterns (the syntax of the
// Speculation Rules API's href_matches: `*` matches anything, "/" included),
// turned into the speculation rules of prefetch mode and into the regular
// expressions the browser scripts test links with.
//
// A prefetch is a GET the visitor may never see. plain does no writes on GET
// for the pages it links to, but some GETs do something all the same: a
// download is counted by DSpace, the language switch and the external login
// set cookies, token links (registration, password, e-mail confirmation,
// request-a-copy) are meant to be opened once, ORCID comes back with ?code=.
// Those are excluded, as is everything that is not a page (files, feeds,
// sitemaps, health checks), and, to be safe, every address whose last part
// names an action (…/delete, …/create, …/withdraw: plain shows a confirmation
// for most of them, but a link there is not worth loading ahead).

/** Path patterns (URLPattern pathname syntax). */
export const EXCLUDED_PATHS = [
  // sessions and logins
  '/logout', '/logout/*', '/login', '/login/*', '/error',
  // plain's own endpoints (language switch, cookie consent, view events, assets)
  '/_plain/*', '/_subm/*', '/_iplweb/*',
  // files: downloads are counted by DSpace usage statistics
  '/bitstreams/*', '/bitstream/*', '/processes/files/*', '/iiif/*',
  '/opensearch/*', '/sitemap*', '/robots.txt', '/favicon.ico', '/healthz', '/readyz',
  // links from e-mails, meant to be opened once
  '/external-login/*', '/review-account/*', '/email-confirmation', '/register/*', '/forgot/*', '/request-a-copy/*',
  // addresses that name an action
  '/*/create', '/*/delete', '/*/withdraw', '/*/reinstate', '/*/private', '/*/public', '/*/register-doi',
  '/*/claim', '/*/grant', '/*/deny', '/*/action', '/*/upload',
  // files by extension (citation exports, feeds)
  '/*.txt', '/*.bib', '/*.ris', '/*.json', '/*.csv', '/*.xml', '/*.pdf', '/*.zip',
];

/** Query patterns (URLPattern search syntax, without "?"): returns from other sites, tokens, actions. */
export const EXCLUDED_QUERIES = [
  'code=*', '*&code=*', 'token=*', '*&token=*', 'action=*', '*&action=*',
];

/**
 * Links never loaded ahead (Speculation Rules selector_matches; the scripts
 * test the same). Page numbers, the filters and the sort controls of a search
 * (data-live-search) are loaded in place by the live search
 * (plugins/search/search.js; the scripts ask plain.liveSearch.owns).
 */
export const EXCLUDED_LINKS = '[download], [target]:not([target="_self"]), [rel~="external"], [rel~="nofollow"], '
  + '[data-no-instant], [data-no-instant] *, [data-live-search] .pagination a, [data-live-search] .facets a';

/** A URL pattern as a regular expression source: `*` is any text, the rest is literal. */
export function patternSource(pattern) {
  return `^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`;
}

/** One regular expression source for a list of patterns. */
export function patternsSource(patterns) {
  return patterns.map(patternSource).join('|');
}

/** The rule set of prefetch mode (a <script type="speculationrules"> body). */
export function speculationRules({ eagerness = 'moderate' } = {}) {
  return {
    prefetch: [{
      source: 'document',
      where: {
        and: [
          { href_matches: '/*', relative_to: 'document' },
          { not: { href_matches: EXCLUDED_PATHS, relative_to: 'document' } },
          { not: { href_matches: EXCLUDED_QUERIES.map((search) => ({ pathname: '/*', search })), relative_to: 'document' } },
          { not: { selector_matches: EXCLUDED_LINKS } },
        ],
      },
      eagerness,
    }],
  };
}

/**
 * Is this request a prefetch (or prerender) rather than a page the visitor
 * opens? Browsers send Sec-Purpose (Chrome, Speculation Rules and
 * <link rel=prefetch>) or Purpose/X-Moz (older ones); plain's swap script
 * sends X-Plain-Instant: prefetch for what it loads on hover.
 */
export function isPrefetch(req) {
  const h = req.headers;
  return /\bprefetch\b/i.test(h['sec-purpose'] ?? '')
    || /\bprefetch\b/i.test(h.purpose ?? '')
    || /\bprefetch\b/i.test(h['x-moz'] ?? '')
    || h['x-plain-instant'] === 'prefetch';
}
