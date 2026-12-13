# WP3 — quick search (status)

Package WP3 of [../parity-iplweb.md](../parity-iplweb.md): S1 (quick search),
S2/S3 (page size and home page counts). Reference: dspace-iplweb
`docs/quick-search.md` and `images/frontend/overlay/src/app/iplweb-quick-search/`.
Tests: `test/qs.test.mjs` (unit, fake DSpace), `test/e2e/qs_quick_search.py`
(Playwright against the demo backend).

Enable: `PLUGINS=./plugins/iplweb-quick-search/index.mjs` (or a line in
`plugins` of `plain.config.mjs`). Without it nothing changes.

## Done

| Item | What |
|---|---|
| S1 header field | `headerSearch` replaced: still a plain `<form action="/search">` (no JS: Enter opens the search page); placeholder and title texts of dspace-iplweb, a `/` key hint in the field |
| S1 results | from 2 characters, 200 ms after the last key: groups *Items*, *Authors* (Person entities with job title / affiliation, then author names from the facet, no duplicates, ranked like dspace-iplweb), *Communities and collections* (named in the visitor's language, dc.title tagged with it), *Subjects* (with counts; in the visitor's language: values tagged with another language left out, untagged ones and vocabulary terms stay, a term indexed by its last part shown with its field and linked by its whole value; the facet has no language, so each value shown is looked up once, one `size=1` search filtered by it, remembered for an hour — `plugins/common/value-language.mjs`, shared with the portal's "Popular:" chips); empty groups left out; matched words bold and underlined (case and diacritics ignored, stems); up to three authors and the year; entity type badge when not a publication; *Show all results for "…"* → `/search?query=…`; *Nothing found for "…"* |
| S1 REST | the five requests of dspace-iplweb, byte for byte (`model.mjs` is a port of `quick-search.model.ts`: Solr syntax removed, last word also as prefix, `f.entityType=Person,notequals/equals`, facets `author`/`subject` by prefix, `size` = results per group); fallback without `entityType` on 400/422; a failed request leaves its group empty |
| S1 endpoint | `GET /_iplweb/quick-search?q=…` (HTML fragment; `&format=json` gives groups with labels, segments and links); runs the five requests **in parallel on the server**; logged-in visitors with their own token (they find what only they can see; never cached, `private, no-store`); anonymous answers in a bounded LRU per language (`QUICK_SEARCH_CACHE_MS` 30 s, `QUICK_SEARCH_CACHE_MAX` 500 queries; only answers without failed requests); identical concurrent queries run once; br/gzip; `X-Robots-Tag: noindex`; query cut at 200 characters |
| S1 keyboard / ARIA | `/` outside text fields, editors and dialogs; ↑ ↓ (wrapping), Tab / Shift+Tab to the next / previous group, Enter opens (or goes to the search page), Esc closes (a second Esc returns the focus where `/` was pressed); combobox + listbox + `aria-activedescendant`, groups labelled, result count announced (`role=status`); results are ordinary links (middle click works) |
| S1 recent searches | last 5 in `localStorage` under dspace-iplweb's key `dsIplwebQuickSearchRecent`, same format; shown on an empty field; *Clear* |
| S1 settings | `QUICK_SEARCH=0` (or `quickSearch.enabled: false`): the core header form only, no endpoint, no script; `QUICK_SEARCH_PER_GROUP` (10, 1–50) = dspace-iplweb's `resultsPerGroup` |
| S1 texts | dspace-iplweb's `iplweb.quick-search.*` en + pl, kept in the plugin (`messages.mjs`, keys `qs.*`) |
| S2 | `PAGE_SIZE` (1–100, default 10) → `pageSize` in `plain.config.mjs` (search and browse) |
| S3 | `HOME_RECENT` (0–100, default 5; 0 hides the section and its REST request) → `homeRecent`, read by `plugins/home` |

JavaScript: the shared bundle gets only `qs-loader.js` (1.0 KB, 0.5 KB
gzipped: the `/` shortcut and a loader); `qs.js` (8 KB, 2.9 KB gzipped) is
a page script (hashed, immutable) loaded when the field is first focused.
CSS ~3 KB in the inline stylesheet, theme variables only (light and dark).

Latency (bequiet, demo backend 8089, 487 items):

| | |
|---|---|
| cached query, `ab -n 2000 -c 20` (br) | 4300 req/s, p50 5 ms, p99 7 ms |
| cached query, sequential | p50 0.7 ms |
| uncached query (5 REST requests in parallel), sequential | p50 48 ms, p95 97 ms |
| 20 different uncached queries at once | p50 118 ms, p95 188 ms |

## Differences from dspace-iplweb

- **A dropdown under the header field, not a modal dialog.** Plain's header
  already has a text field (dspace-iplweb replaced Angular's sliding field,
  which broke its layouts); results open below it, full width on narrow
  screens, as tall as the window allows. Without JavaScript the field is the
  plain search form. Hence: no separate magnifier button, no dialog title /
  close button (Esc and a click outside close it).
- **Tab** jumps between groups only while search results are shown; with the
  recent-searches list or the hint, Tab leaves the field as usual (a header
  field must not trap the keyboard; dspace-iplweb's dialog does).
- Item links use plain's URLs (`/entities/<type>/<uuid>`, `/items/<uuid>`);
  `dspace.customurl` is not used (plain has no custom URLs).
- The browser never calls REST; the five requests run on this server. Typing
  on aborts the previous browser request (`AbortController`); the server
  finishes the REST requests of an aborted query (they fill the cache).
- PAGE_SIZE / HOME_RECENT are environment variables, not Site metadata —
  dspace-iplweb keeps them in the UI configuration (`search.pageSize`,
  `homePage.recentSubmissions.pageSize`), not in `dspace.cms.*`.
  `homePage.news.pageSize` belongs to C1 (news).

## Notes for the integrator

- Shared files touched: `plain.config.mjs` (`pageSize` from `PAGE_SIZE`, new
  `homeRecent`), `plugins/home/index.mjs` (reads `config.homeRecent`, 0 hides
  the section). Nothing in `src/`.
- The plugin is not in the default `plugins` list (optional iplweb feature).
- e2e: needs the dev server with the plugin and `END_USER_AGREEMENT=0` (or an
  account that accepted it); it creates a collection without anonymous READ in
  the community "plain tests: qs", reindexes it with
  `docker exec plain-demo-backend-1 /dspace/bin/dspace index-discovery -i <uuid>`
  (discovery stores read rights at index time), checks that only the
  logged-in visitor finds it, and deletes it. It does not log out (DSpace
  would end every token of the account).
- `test/anonymous.test.mjs` fails twice on this backend on master as well
  (data-dependent, `PUBLIC_REST`), not caused by this package.
