# Live search

On a search page a click on a filter value does not load a new page: the
results and the filters change in place, as in dspace-angular (a single-page
app). Everything still works without JavaScript, one page per click.

Where: `/search`, `/search/<configuration>`, the search tab of communities and
collections, the related-items tabs of entity pages, the admin search
(`plugins/search`, `searchView`), MyDSpace and the workflow administration
(`plugins/mydspace/search.mjs`). Nothing to configure.

## What the browser does

`plugins/search/search.js` (a page script of these pages, about 7 KB gzipped
with its comments) takes, inside the element marked
`data-live-search="<path>"`:

- links to the same path: filter values, applied-filter chips, Reset filters,
  page numbers, the list / grid / map switch, Show more / Show less;
- `GET` forms to the same path: the search box (also when the quick-search
  plugin submits it), the sort and page-size selects (`requestSubmit`), a
  filter's search box (`fq.<name>=text` becomes `f.<name>=text,query`, as the
  server's redirect would) and a date range.

Links elsewhere (a result, RSS, the CSV export form, which is a `POST`) are
left to the browser or to instant navigation. Modifier keys, `target`,
`download`, `data-no-instant` too.

For a click it asks, **all in parallel**, with the header
`X-Plain-Fragment`:

| Request | Rendered by | DSpace requests |
|---|---|---|
| `<address>&_fragment=search` | the page's own code (`searchView` / `renderDiscover`) | `/api/discover/search/objects` (plus the shared, cached discovery configuration, top communities, OpenSearch flag) |
| `<address>&_fragment=facet:<name>`, one per filter (`data-live-facets`) | `facetBlock`, the same as on the page | `/api/discover/facets/<name>`, exactly one |

and then:

1. puts the results in place as soon as they come: every child of the region
   is replaced except the search form, which stays (its query input keeps
   focus and anything bound to it, such as the quick-search dropdown; only
   its hidden fields, the scope and, unless the visitor is in it, the query
   change). The region's attributes are the new ones;
2. keeps each filter that was shown (dimmed, `data-live-stale`) until its new
   values come, then replaces it; the visitor's open / closed state stays,
   a filter with a value applied or being paged is open (Angular's rules); a
   filter without values goes (Angular hides it);
3. `history.pushState` (back / forward ask for the fragments of that address
   again and restore its scroll position), updates the language switch links;
4. reads "Now showing x - y of z" (or "No results") in a polite live region;
   focus moves only where the element the visitor used went away: after a
   page number to the results heading (scrolled to when off screen), after a
   filter value to that filter's heading;
5. dispatches `plain:unload` / `plain:load` with the replaced and the new
   elements as roots, so page scripts (`plain.onPage`: the map view, the
   dspace theme's remembered filters) work on them; page scripts and styles
   a fragment needs and the page does not have yet (switching to the map
   view) come in `X-Plain-Scripts` / `X-Plain-Styles` and are loaded.

While loading: `aria-busy` on the region, the results dimmed (after 100 ms)
and, after 150 ms, dspace-angular's `ds-loading` where the results go: the
message "Loading search results..." and its ten sliding dots
(`plugins/common/loading.mjs`, the CSS in `plugins/search/search.css`; black as
in Angular, the text colour in a dark scheme). A filter waiting for its new
values is dimmed and gets the dots without a message after 150 ms; a
placeholder filter shows `ds-loading` with "Loading..." until filled. A newer
click aborts the requests of the older one (`AbortController`); nothing is
debounced.

Angular 10.1 itself shows grey skeleton bars (`ngx-skeleton-loader`) in these
two places; plain uses Angular's `ds-loading` instead, the indicator Angular
shows everywhere else something loads in the browser (community tree, browse
pages, item sections).

"Show more" / "Show less" (only the `more` parameters differ) ask for that
filter alone.

Anything unexpected (an error status, an answer without the
`X-Plain-Fragment` header, a network error) loads the address as a normal
page, which shows the error as before.

## The first page

The page itself renders the results at once; its filters come as
placeholders (heading, open as they will be, Angular's `ds-loading` "Loading..."), from
the discovery configuration the page reads anyway (shared cache), so the
order and the layout do not move when they are filled in. The script asks
for every filter's fragment right away. The first answer needs one DSpace
request (the results) instead of one plus one per filter.

Without JavaScript the page must have its filters: placeholders are only
for browsers known to run scripts. `src/layout/client.js` (in every page's
bundle) sets the cookie `plain_js=1` (a year, `SameSite=Lax`, no personal
data: a functional cookie). Routes with the option `varyClient: true` (the
search pages, community and collection pages, the admin search) see it as
`ctx.clientJs`; their anonymous pages are cached apart for the two kinds of
visitors (`<lang>+js|<url>`), `Vary: Cookie` as every page. A visitor's very
first search page (no cookie yet) and crawlers get the filters filled in by
the server; `robots.txt` disallows `/search` anyway. The related-items tabs
of entity pages always render their filters (no second cached copy of every
item page); the live search works there all the same.

## Fragments on the server

`src/core/server.mjs`:

- `?_fragment=<name>` needs the request header `X-Plain-Fragment`; without
  it the address answers `303` to itself without the parameter (a fragment
  is never shown as a page);
- `ctx.fragment` is the name; the parameter is removed from `ctx.url`, so
  links rendered from it (pagination, the view switch) do not carry it;
- `ctx.sendFragment(html)` answers with that HTML alone: `X-Plain-Fragment`,
  `X-Robots-Tag: noindex, nofollow`, `Vary: Accept-Encoding, Accept-Language,
  Cookie, X-Plain-Fragment`, an ETag; anonymous: `Cache-Control: no-cache`
  and the page cache (the parameter is part of the key); logged in:
  `private, no-store`, never cached, as their pages.

Unknown fragment names render the page (the script then loads it in full);
an unknown filter is 404.

## Statistics

As Angular's `trackStatistics` (only `/search`, not `/search/<configuration>`
or the scoped searches): the results of `/search` carry
`data-search-event` (query, page, sort, configuration, scope, applied
filters from DSpace's answer, Angular's `trackSearchEvent` body);
`plugins/statistics/beacon.js` posts it to `/_plain/search-event`, which
forwards only those fields to `/api/statistics/searchevents`. One event per
search shown: the page load, every live update, back / forward (a new
search in Angular too); a filter filled in later is the same search (no
event); prefetched pages run no script. A click on a result (an item,
entity, community or collection page) posts one more with `clickedObject`,
as Angular does on leaving the search for an object page.

## Instant navigation

The live search does not depend on `INSTANT_NAV`. With `swap`, swap.js
leaves the live search's clicks (`defaultPrevented`), does not load its links
ahead (`plain.liveSearch.owns`) and leaves back / forward between addresses
of the same search to it (`plain.liveSearch.handlesPop`; the history entries
of a search carry `plainSearch: <path>`). With `prefetch`, the speculation
rules exclude page numbers and filter links of a search
([instant-navigation.md](instant-navigation.md)).

## Measured

Local DSpace 10 demo data (48 729 items, six filters), anonymous, headless
Chromium, medians:

| | before (whole page, instant swap) | live search |
|---|---|---|
| DSpace requests for the first answer of `/search` | 7 | 1 (filters: 6 fragments after it, 1 each) |
| time to first byte of `/search` | 37 ms | 38 ms; all filters filled 72 ms after navigation start |
| a filter click until the new results show | 94 ms | 94 ms |
| bytes per click (brotli) | 20.2 KB (whole page) | 3.2 KB results + 1.6 KB six filters |
| documents loaded per click | 1 (swap: a fetch of the whole page) | 0 |

On this backend the filters cost almost nothing next to the results (DSpace
answers them in parallel in a few milliseconds), so the times are the same;
the first answer no longer waits for the slowest filter, which pays off when
DSpace is loaded or its index large.

## Limits

- The `<link rel="alternate">` feed in the head keeps the first search's
  query after a live update (the RSS button in the results is current).
- The "Show more" links of a filter do not keep `sort` and `rpp` (as before
  the live search), so such a click reloads all parts, not one filter.
- A browser that ran scripts once and has them off later gets placeholders;
  a `<noscript>` link "Show the filters" above them goes through
  `/_plain/nojs`, which deletes the cookie and comes back to the page.
