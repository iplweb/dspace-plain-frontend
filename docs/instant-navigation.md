# Instant navigation

The core plugin `instant` makes moving between pages feel immediate. One
setting, `INSTANT_NAV` (`config.instantNav`; `make configure` asks for it):

| Value | What it does |
|---|---|
| `off` (default) | nothing is added to pages: plain links and forms |
| `prefetch` | the next page loads while the pointer rests on a link (or the link is pressed or touched), so the click finds it ready |
| `swap` | prefetch, and pages are swapped in without a full reload ("HTML over the wire", like Hotwire Turbo Drive) |

Every page works exactly as before without JavaScript, in every mode.

## prefetch

Each page has a `<script type="speculationrules">` (the Speculation Rules
API, Chrome and Edge): `prefetch` of same-origin document links, eagerness
`moderate` (about 200 ms of hover, or pointer down), minus the exclusions
below. Chrome runs these prefetches only in a secure context (https, or
localhost) and refuses them on plain http (`PrefetchNotEligibleSchemeIsNotHttps`
in DevTools). Browsers without the API, and every browser on plain http, get a small script in the bundle
(`plugins/instant/prefetch.js`) that adds `<link rel=prefetch>` after 65 ms of
hover, on touch or mouse down: at most 30 per page, each address once.
Safari has neither; it simply navigates.

A prefetch is a normal `GET` with `Sec-Purpose: prefetch`. Nothing runs in a
prefetched page: no scripts, no view event (see *Statistics*).

## swap

The bundle gets `plugins/instant/swap.js` (about 7 KB gzipped, with comments;
prefetch mode's fallback is 1 KB) instead of the speculation rules. It intercepts:

- clicks on links of this site (left button, no modifier keys, no `target`,
  no `download`, not `rel=external`, not inside `data-no-instant`, not a
  jump to `#hash` on the same page, not an excluded address or a file);
- submissions of `GET` forms (search, facet search, sort and page-size
  selects: `select[data-autosubmit]` uses `requestSubmit()`, so it counts).

`POST` forms are always posted as without JavaScript (login, logout, the
language switch, cookie consent, uploads, every edit form): the
POST-redirect-GET answer is a full page load, so flash messages show as they
always did. Swapping POST answers was left out on purpose: the gain is small
and the failure cases (uploads, CSRF tokens, Set-Cookie on the redirect,
`beforeunload`) are many.

It fetches the page with `X-Plain-Instant: 1` (`prefetch` for what it loads on
hover: same 65 ms / touch / press rules as above, 30 pages, 15 seconds;
`rel=nofollow` links such as facet values are swapped but not loaded ahead),
parses it with `DOMParser` and:

1. adds the new page's stylesheets to the head and waits for them, then
   dispatches `plain:unload`;
2. `history.pushState` (back/forward: `popstate` swaps too; the scroll
   position of each entry is kept in `history.state` and restored);
3. replaces `<title>`, `<html lang dir>`, the page's own head elements
   (meta tags, `link`s, styles; head scripts are not run again), and
   `<body>`; with the View Transitions API when available and
   `prefers-reduced-motion` is not set;
4. dispatches `plain:load` (detail: `{ url, partial, roots }`), then loads the
   `<script src>` of the new page that this document has not run yet, in order;
5. scrolls to `#hash` or to the top, moves focus to the `<main>` `<h1>`
   (`tabindex=-1`) and reads the new title in a polite live region.

**Same page, other results.** When the new address has the same path and
both pages mark the same parts of `<main>` with `data-instant-region="name"`,
only those parts are replaced (plus regions with the same name outside
`<main>`): the search view (`/search`, community and collection pages,
related items of entity pages, MyDSpace, admin search) is one. Facet values,
"Show more", sort, page size, pagination and the list/grid switch then
update only the results and the filters, as in dspace-angular: the scroll
position stays unless the results heading (`data-instant-anchor`) is off
screen (then it is scrolled to), focus goes to that heading, and the
"Showing x - y of z" text (`data-instant-announce`) is read. The dspace theme
keeps the filters open or closed as the visitor left them
(`themes/dspace/theme.js`, on `plain:load`); `<details data-instant-key="…">`
carry their open state across a partial swap in any theme.

**Search pages: the live search.** On a search (`data-live-search`) the
clicks and forms that only change the results (filter values, chips, Reset,
pages, sort, page size, the view switch, Show more, the filters' and the
search box's forms) are taken by the live search before instant navigation
sees them (`plugins/search/search.js`, [live-search.md](live-search.md)): it
loads only the results and the filters, as fragments, also when `INSTANT_NAV`
is `off` or `prefetch`. swap.js leaves those clicks (`defaultPrevented`),
does not load their links ahead (`plain.liveSearch.owns`), and leaves
back/forward between two addresses of the same search to it
(`plain.liveSearch.handlesPop`); prefetch mode excludes page numbers and
filter links in the speculation rules. A partial swap of the search region
(a link to the same search from outside it) still works as above.

**Full page load instead** (the URL is simply opened):

- the answer is not a 2xx `text/html` page, is a download
  (`Content-Disposition`), comes from another site, or the network fails;
- the new page has another asset version (`data-version` of
  `<meta name="plain-instant">`: a new release or another configuration), or
  other inline scripts in its head;
- the new page's head scripts (`app.headScript`, run before the first paint)
  are told otherwise: other `data-head-*` attributes on `<html>` (e.g.
  `?appearance=safe` of the iplweb theme);
- the new page has inline executable scripts in `<body>` (plain's pages have
  none: the Content-Security-Policy allows none);
- the current or the new page has an element with `data-instant="reload"`:
  submission forms, the HTML editor, the appearance designer, the news
  editor, the external login page (entered and left with a full load, so
  their `beforeunload` and timers behave as always);
- a listener cancels the `plain:before-visit` event.

## What is never loaded ahead or swapped

One list, `plugins/instant/rules.mjs`, written as URL patterns and used by
the speculation rules and by both scripts (`<meta name="plain-instant"
data-exclude-path data-exclude-query>`):

- logins and sessions: `/logout`, `/login`, `/login/*` (external login start
  and return set cookies), `/error` (ends a pending external login);
- plain's endpoints `/_plain/*` (language switch sets a cookie, cookie
  consent, view events), `/_subm/*`, `/_iplweb/*`;
- files: `/bitstreams/*`, `/bitstream/*` (downloads are counted by DSpace),
  `/processes/files/*`, `/iiif/*`, feeds, sitemaps, `robots.txt`, health
  checks, and any path ending in `.txt .bib .ris .json .csv .xml .pdf .zip`
  (citation exports);
- links from e-mails meant to be opened once: `/external-login/*`,
  `/review-account/*`, `/email-confirmation`, `/register/*`, `/forgot/*`,
  `/request-a-copy/*`;
- addresses whose last part names an action: `…/create`, `…/delete`,
  `…/withdraw`, `…/reinstate`, `…/private`, `…/public`, `…/register-doi`,
  `…/claim`, `…/grant`, `…/deny`, `…/action`, `…/upload`;
- queries with `code=` (ORCID's return to `/items/<id>/orcid`), `token=`,
  `action=`;
- links with `download`, a `target` other than `_self`, `rel=external` or
  `rel=nofollow` (not loaded ahead; nofollow links are swapped), or inside
  `data-no-instant`.

plain does no writes on `GET` for the pages it links to; the list is for the
`GET`s that do something all the same (cookies, counters, one-time tokens).
Mark anything else with `data-no-instant`.

Prefetches that still reach the server are made harmless:

- a pending flash message (after a form post, logged-in users): a prefetch
  (`Sec-Purpose: prefetch`, `Purpose: prefetch` or `X-Plain-Instant:
  prefetch`) is answered with 503 and does not take it; the page the visitor
  opens shows it. Browsers drop failed prefetches; the swap script asks again;
- a file download asked for as a prefetch is answered with 503 without asking
  DSpace (which would count the download).

## Statistics

plain never counts a view on the server: pages of items, communities and
collections carry `<meta name="plain-view">`, and `plugins/statistics/beacon.js`
posts it to `/_plain/view`, which forwards it to DSpace
`/api/statistics/viewevents` (as dspace-angular posts a view event when it
shows the page). REST `GET`s of the objects are not counted by DSpace. So:

- a prefetched page runs no script: no view event; it is counted when it is
  shown (a full load runs the beacon, a swap dispatches `plain:load`);
- a page prerendered by the browser waits for `prerenderingchange`;
- a partial swap (other results on the same page) is not a new view;
- back/forward to a swapped page is a new view, as a route change in Angular;
- the referrer sent is the page the visitor came from (`plain.referrer`;
  `document.referrer` stays that of the first page after a swap).

Google Analytics (Universal) and Matomo, when the visitor consented, get a
page view for every swapped-in page (GA4 counts history changes itself).

## Page scripts that survive a swap

A swap replaces the body but keeps the JavaScript world: scripts that already
ran are not run again, `DOMContentLoaded` does not fire again, listeners on
`document` and `window` stay. `src/layout/client.js` (always in the bundle)
gives scripts the page life cycle:

```js
(() => {
  // once: delegated listeners on document/window
  document.addEventListener('keydown', onKey);

  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    // per page: root is the document now and after a full swap, a replaced
    // element after a partial one. Query inside root only.
    const box = root.querySelector('[data-my-widget]');
    if (!box) return null;
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer); // called on plain:unload when root goes
  });
})();
```

- Bind per-element listeners inside `init(root)`, document/window listeners
  outside it (else they pile up), or make `init` idempotent (mark the element:
  `if (el.dataset.ready) return; el.dataset.ready = ''`).
- Return a cleanup for timers, maps, observers.
- Listening to `plain:load` yourself works too (`themes/dspace/theme.js`,
  `plugins/browse/taxonomy.js`); `plain:unload` and the cancellable
  `plain:before-visit` (`detail.url`; `preventDefault()` gives a full load,
  e.g. with unsaved changes) are dispatched on `document`.
- Page scripts the new page needs are loaded after the swap and initialise
  themselves (their first `onPage` call runs at once).
- No inline `<script>` in page bodies: use a page script (`app.pageScript`),
  or the page is loaded in full.
- Mark a page whose scripts cannot be made swap-safe with
  `data-instant="reload"` on any element.
- Use `plain.referrer` instead of `document.referrer`, and keep
  `history.state` when you call `history.replaceState` (it holds the scroll
  position).

The core and contrib scripts follow this: cookie consent and analytics, the
view beacon, maps (Leaflet maps are removed on unload), the IIIF viewer, quick
search, citation, share and follow menus, admin refresh and sidebar, the edit
forms.

## Content-Security-Policy

Nothing to configure. Pages have no inline scripts and `script-src` has no
hashes ([deployment.md](deployment.md#security-headers-and-content-security-policy)).
The speculation rules are an inline `<script type="speculationrules">`: in
prefetch mode the `instant` plugin adds `'inline-speculation-rules'` to
`script-src`, which allows speculation rules and no other inline script.
The swap script fetches same-origin pages (`connect-src 'self'`) and loads
page scripts from `'self'`; pages with inline body scripts are not swapped
(above).

## Known limits

- Swapped `POST` forms: not done (above).
- A partial swap leaves page-script state bound to `document` (a map whose
  cleanup was registered with the document root) until the next full swap.
- A Speculation Rules prefetch is used only for the navigation the browser
  makes itself; in swap mode the script makes its own prefetch instead (the
  rules are not emitted).
- Safari: no prefetch hint at all (no Speculation Rules, no `<link
  rel=prefetch>`); swap mode still swaps, with its own hover prefetch.

## Later: send only the changing part of the page

(Done for the search: the live search asks for `?_fragment=search` and one
`?_fragment=facet:<name>` per filter, [live-search.md](live-search.md); the
notes below are about doing it for every page.)


Today a swap still downloads the whole page and the browser throws the header
and footer away. A request with `X-Plain-Instant: 1` could instead get only
what changes: the server renders the page as usual but answers with `<main>`
(or the `data-instant-region` parts), the title, the page's own head elements
and the asset fingerprint, and swap.js keeps the header and footer it already
has. Things to settle first:

- the header and footer must not depend on the page: the active menu entry,
  the language switch links (they carry the current URL), the login state and
  breadcrumbs would have to come with the fragment or be updated by script;
- cache keys: the page cache must keep fragments and full pages apart (the
  request header becomes part of the key, with `Vary: X-Plain-Instant`);
- a fragment must never be shown as a page: when the fingerprint differs or
  anything is missing, swap.js falls back to a full load, as it does now.
