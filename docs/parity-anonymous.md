# Parity with dspace-angular 10.1: anonymous visitors

What a visitor who is not logged in can see and do in dspace-angular 10.1,
checked against the Angular UI on the demo backend (DSpace 10), and the state
in dspace-plain-frontend. Logged-in features: [parity-authenticated.md](parity-authenticated.md).

Legend: ✅ done · ≈ done, differs on purpose (see note) · ❌ missing · — not
implemented here; the feature is also off on the demo backend, so Angular
does not show it there either.

## Around every page

| Angular | Plain | Where |
|---|---|---|
| System-wide alert above the page, with countdown | ✅ | plugins/chrome (the message as sanitized HTML, as Angular's `[innerHTML]`; it was escaped text before) |
| Markdown (`markdown.enabled`, off by default as in Angular): home header and news, footer text, end user agreement and item abstracts rendered with markdown-it (`html`, `linkify`, no fuzzy links) and sanitized; off, the CMS texts and the agreement are sanitized HTML | ✅ | `MARKDOWN_ENABLED=1`; plugins/common/markdown.mjs (markdown-it 14.3.1 vendored, the version Angular locks), [editors.md](editors.md). `markdown.mathjax` is not supported |
| Menu: Communities & Collections | ✅ | layout |
| Menu: All of DSpace → browse indexes | ✅ | layout |
| Menu: Statistics (of the object on the page, else the site) when allowed for that object (`canViewUsageStatistics`) | ✅ | plugins/statistics |
| Search box in the header | ✅ | layout |
| Language switch | ✅ | layout |
| Log in, register, forgot password | ✅ | plugins/auth, plugins/account |
| Footer: copyright line, Accessibility settings, Privacy policy, End User Agreement, Send Feedback (when `canSendFeedback`) | ✅ | plugins/chrome |
| Footer: Cookie settings (Orejime consent dialog) | ≈ | plugins/cookies: with JavaScript a dialog over the page as Angular's (the settings of `/info/cookies` loaded with fetch; "Accept all" / "Decline all" switch the optional apps, Save stores them in place, no reload); without JavaScript the page `/info/cookies`, where those two buttons save at once. The same apps, texts (`cookies.consent.*`, with Orejime's "(always required)" / "(opt-out)" labels and "purpose: …" lines) and storage: the `orejime-anonymous` / `orejime-<uuid>` cookie (JSON, 365 days) and, logged in, the EPerson field `dspace.agreements.cookies` (PATCH as Angular). Correlation ID is listed as in Angular (always, "Statistical"): accepted, the browser keeps a random id in the `CORRELATION-ID` session cookie and the visitor's REST requests carry it as `X-CORRELATION-ID` (Angular's LogInterceptor); declined, the cookie is removed. With the dspace theme the dialog looks like Orejime's (dark, 640 px, switches, green Save). Differences: apps plain does not have (reCAPTCHA, accessibility cookie) are not listed; "Accept all" / "Decline all" are not greyed out when there is nothing left to switch; required apps are stored as `true` (Orejime keeps its default `false` after "Decline"; only the presence of each app is read, by both); no "Powered by Orejime" link |
| Consent notice on the first visit | ✅ | plugins/cookies: as Orejime, on every page until the visitor has stored a choice for every app, also when only required cookies exist; again with "There were changes since your last visit" when an app is new since (e.g. analytics configured later). "That's ok" / "Decline" save in place (fetch, no reload; the cookie as above), "Customize" opens the settings dialog. Anonymous pages stay identical for everybody (cached): a page script reads the cookie and shows the notice. Like Orejime it needs JavaScript (without it nothing is tracked, so nothing is asked). The purposes listed are those of the offered apps, as Orejime's: "Functional, Statistical" everywhere (correlation id), as Angular. The texts are Orejime's in Angular: no privacy-policy sentence in the notice (Angular gives it none). With the dspace theme it looks like Orejime's: a dark box 300 px wide 20 px from the bottom right corner (the width of the window below 990 px), .8em text, green "That's ok", grey "Decline", blue "Customize" |
| Footer: COAR Notify link (feature `coarNotifyEnabled`, i.e. `ldn.enabled`) | ✅ | plugins/chrome (off on the demo; unit-tested) |
| Page title "DSpace Repository :: Home" | ≈ | plain: "Home \| <site name>" (layout) |
| Browse menu label `menu.section.browse_global` ("All of DSpace"; in Polish dspace-iplweb's fix "Przeglądaj wg" of upstream's "Wszystko na DSpace", as angular-messages.mjs carries dspace-iplweb's overrides) | ✅ | themes/dspace (the core layout keeps its own "Browse") |
| Desktop: the "All of DSpace" dropdown opens while the pointer is over it (mouseenter / mouseleave) | ✅ | themes/dspace (theme.js; without JavaScript a click opens it) |
| Animations (src/app/shared/animations, durations as Angular's, linear as Angular's default): dropdown `slide` 200 ms, phone menu `slideMobileNav` 300 ms (over the page, to the bottom of the window), header search `expandSearchInput` 300 ms, search filters `slide` 250 ms, phone search sidebar `pushInOut` 250 ms, `fadeIn` / `fadeInOut` 300 ms of the item, community and collection pages, search and browse results, the grid and recent items | ≈ | themes/dspace, CSS only (`::details-content`, `interpolate-size`); browsers without them open and close at once; all off with `prefers-reduced-motion`. Not copied: `facetLoad` (100 ms fade of facet values loaded in place; plain's live search puts them in place without it), `focusShadow` of a grid card whose text is expanded (no "Show more" in plain's cards) |

## Home

| Angular | Plain |
|---|---|
| Header text `dspace.cms.home-header` | ✅ |
| News `dspace.cms.home-news` | ✅ |
| Search box (ds-search-form right under the news: "Search the repository ..." also as the field's label, the button "Search" (`search.form.search`) with the magnifier) | ✅ |
| Communities in DSpace: descriptions, 5 per page, "Now showing x - y of n", pages | ✅ (`?tl.page=`) |
| Recent submissions (5) with type badge, "Load more" | ✅ |

## Search

| Angular | Plain |
|---|---|
| `/search`, `/search/<configuration>` | ✅ |
| Angular URL parameters `spc.page`, `spc.rpp`, `spc.sf`, `spc.sd` | ✅ (read; plain writes `page`, `rpp`, `sort`) |
| Scope selector "All of DSpace" | ≈ select with the top communities instead of the tree dialog |
| Facets from the discovery configuration, open as `openByDefault`, or when a value is applied; opened / closed by the visitor stays so for the visit | ✅ (the visit's state in `sessionStorage`, themes/dspace) |
| Facet values with counts (19K), selected values | ✅ |
| Show more / Collapse | ✅ |
| Facet value search ("Search author name") → `f.<facet>=<text>,query` | ✅ (no live suggestions; submit with Enter) |
| Date facet: ranges and Start/End inputs (`f.dateIssued.min/max`) | ✅ (lists of the years that have items instead of the slider) |
| Applied filters, remove one, Reset filters | ✅ |
| Settings: sort options of the configuration, results per page 1…100 | ✅ |
| "Now showing 1 - 10 of n", pagination | ✅ |
| Type badge on every result | ✅ |
| Result card: "(publisher, date) authors", abstract | ≈ same data, layout's card arrangement |
| RSS button (OpenSearch, when `websvc.opensearch.enable`) | ✅ (`/opensearch/*` passed to the backend) |
| Hierarchical facet "Browse subject tree" | ≈ values listed flat; tree via `/browse/srsc` |
| View switch "Show as list" / "Show as grid" (`?view=list\|grid`, `ds-view-mode-switch`); plain adds "Show as cards" (`?view=cards`) and "Show as covers" (`?view=covers`, below): at the top of the sidebar, on phones above the results; a switch keeps query, filters and sorting, goes to page 1 (page size 1 becomes 10); also on community / collection search tabs, related-items tabs and the admin search | ✅ plugins/search |
| Grid view: cards with the thumbnail (logo for communities and collections), type badge, title, date and authors, abstract (entities: their own lines), "View" button; 1, 2 or 3 columns | ≈ src/layout (`gridCard`, `resultGrid`), styled as Angular's cards by themes/dspace; Angular's columns are stacked independently (masonry), plain's cards sit in rows of equal height; the thumbnail is shown whole (scaled to fit, Angular crops it); no "View" button: the whole card is the link (the title's link stretched over it); no "Show more" in the cards |
| Cards view, not in Angular ("Show as cards", `?view=cards`): horizontal cards, a small sheet of A4 proportions with the whole thumbnail (or the generated title page, the sheet of a community or collection without a logo) on the left; type badge (not on publications), title, up to three authors, year · publisher and the abstract on the right, a long abstract faded out after five lines; two columns where there is room, the cards of a row equally high; the whole card one link | ≈ | src/layout (`rowCard`, `resultCards`), plugins/search (the mode); an addition of plain's |
| Covers view, not in Angular ("Show as covers", `?view=covers`): every result a sheet of A4 proportions with its whole thumbnail scaled to fit, or a generated title page (authors, title, year) when there is none or it does not load; a community or collection without a logo a sheet in the primary colour with its icon (contrib iplweb-portal: the home page cards' icons), name and item count, two sheets of a pile behind it; title and "year · first author" (the item count under a logo) under it; the whole card one link; as many columns as fit | ≈ | src/layout (`coverCard`, `resultCovers`), plugins/search (the mode); an addition of plain's |
| Phones: "Search Tools" slides the sidebar in, "Back to results" out | ✅ themes/dspace (without JavaScript a link to the filters below the results) |
| View mode "Show as map" (`enableSearchViewMode`): the results of the page that have `dcterms.spatial` points on a map above the list, a marker opens the item | ✅ plugins/geospatial (`GEO_SEARCH_VIEW=1`): a third button of the switch, `?view=geospatialMap` as Angular (`?view=geospatial-map` too) |
| Results and filters change in place (a single-page app): a filter value, an applied filter, Reset, a page, sort, page size, the view switch, Show more / Collapse, a filter's search or range and the search box update the address and re-run the search without loading a page; each filter's values are one request of their own (`/api/discover/facets/<name>`), the results another; back / forward restore the earlier results | ✅ plugins/search (live search, [live-search.md](live-search.md)): the server renders the parts (`?_fragment=search`, `?_fragment=facet:<name>`) with the page's own code; the first page shows the results at once and fills the filters in; also on community / collection search tabs, related-items tabs, the admin search and MyDSpace. Without JavaScript a page per click, as before |
| Search statistics (`trackStatistics` on `/search`): one search event per search shown (`/api/statistics/searchevents`: query, page, sort, configuration, scope, applied filters), one more with `clickedObject` when a result is opened | ✅ plugins/statistics (`beacon.js` posts the `data-search-event` of the results to `/_plain/search-event`): page loads, live updates and back / forward each post once; prefetched pages none. Not on `/search/<configuration>` or scoped searches, as Angular |

## Browse

| Angular | Plain |
|---|---|
| `/browse/<index>` value lists with `startsWith`, items of a value | ✅ |
| Flat lists (title, date issued) with `startsWith`, sort direction | ✅ (date issued: unlike Angular a year filters instead of jumping, `from`/`to`) |
| Hierarchical browse (srsc): heading `browse.title` with `browse.metadata.<vocabulary>`, the info alert `browse.metadata.<vocabulary>.tree.description`, the vocabulary tree view (filter field with Search / Reset and the always-disabled Add button, as an anonymous visitor sees it with `showAdd=false` and a closed vocabulary), nodes expanded in place with chevrons, "Load more..." per page of children (and of the top level), a checkbox on every node (checked ones green), the "Browse" button to `/search?f.<facetType>=<value>,equals&…` (plus `scope`); tree search (`vocabularies/<name>/entries?filter=…&exact=false`, 20 hits a page, "Show previous / next results") showing the hits with their ancestors; Reset clears the search and the selections; in a community / collection tab without the heading, searching in it | ≈ plugins/browse/taxonomy.mjs; same REST calls (except Angular's extra entry-detail request before the first children page) and the same `/search` URL. Works without JavaScript: the state is in the URL (`f.<facet>`, `expand`, `more`, `q`, `qpage`, `qexpand`), every button submits one GET form and is answered with a redirect, so a click reloads the page (back button works). Note tooltips are `title` attributes. The Search button looks disabled while the field is empty (with JavaScript; without it, it submits). Angular's search tree is assembled asynchronously and sometimes collapses or drops branches; plain shows every hit under its ancestors in hit order |
| Hierarchical browse shows the whole vocabulary, also nodes no item uses; on an empty repository "All of DSpace → By Subject Category" leads to a full tree of unused categories | ≈ plain shows only the nodes used by items (the browse's `facetType`, e.g. `subject`) and their ancestors, with the number of items next to a node that has no used node below it; when no node is used the page says so ("Nothing to browse yet…") and the Browse menu leaves the index out. Matched on the stored value (`entry.value`: `A::B::C` with `vocabulary.plugin.<name>.hierarchy.store = true`, the node's own value otherwise). REST: `facets/<facet>?size=1` (empty repository: the only call), then the top nodes, one children list (are values hierarchical?) and one `facets/<facet>?prefix=<top value>` per top node (DSpace's hierarchical facet lists only the top level of every value; a prefix query reads the whole values); plain values: the whole facet and a walk of the vocabulary. Kept for `SHARED_TTL_MS` per browse and scope, as anonymous (items only a logged-in visitor can see do not count); when REST fails or a limit is reached the whole tree is shown and the menu keeps the index. Filtered lists of children are read whole (no "Load more"); a page of tree search hits shows only the used ones. Community / collection browse tabs count the items of that scope; their tab is not hidden. plugins/browse/used.mjs |
| `scope` | ✅ |
| `/browse/map` (geospatial): the `point` facet of the `geospatial` discovery configuration on a Leaflet map, clustered markers with "label (n items)" tooltips, a click opens `/search?f.point=<value>,equals` (with `scope`); "By Geolocation (Map)" in the browse menu when `enableBrowseMap` | ✅ plugins/geospatial (`GEO_BROWSE_MAP=1`); same REST calls; without JavaScript a list of the points with counts and the same links. Off on the demo (no points), checked with a fake backend and in a browser |

## Communities and collections

| Angular | Plain |
|---|---|
| `/community-list` with descriptions, expandable tree | ≈ two levels expandable without JS; deeper levels on the community page |
| Name, logo, Permanent URI, introductory text, news, copyright text | ✅ |
| Tabs: Search (default, sorted by date accessioned), Subcommunities and Collections, By … browse indexes | ✅ `/search`, `/subcoms-cols`, `/browse/<index>` |
| Statistics link | ✅ via the Statistics menu |

## Item pages

| Angular | Plain |
|---|---|
| Untyped item: thumbnail, files (name, size), date (→ browse by date), authors (→ browse by author / Person page), journal title, ISSN, volume, publisher, DOI | ✅ |
| Abstract, description, keywords (→ search facet), citation, URI, collections, endorsement, review, supplemented by, referenced by, licence (CC or rights), "Full item page" | ✅ |
| Publication: related projects, org units, journal issue | ✅ |
| Person: email, birth date, projects, org units, job title, last/first name, name, ORCID; publications search tab | ✅ — fixes the ORCID shown as "Description" (plain showed `dc.description`, which Angular does not show for Person; on the demo the ORCID is stored there) |
| OrgUnit: founding date, city, country, ID, ROR, publications, description; tabs people / projects | ✅ (ROR as link, Angular shows the ROR image) |
| Project: status, contributors, funder, ID, expected completion, authors, publications, org units, description, keywords | ✅ |
| Journal, JournalVolume, JournalIssue: Angular's fields and relations; journal publications tab | ✅ |
| Dataset: "Dataset" title prefix, thumbnail, date, authors (Person entities via `isAuthorOfDataset`); projects, org units, publications; abstract, description, keywords, citation, URI, collections, endorsement, supplemented by, referenced by, related places, "Full item page"; under both columns the "Bitstreams" table (document, type, size, download), 5 per page (`efs.page`, `GET /api/core/bundles/<uuid>/bitstreams?page=…&size=5&embed=format&embed=accessStatus`) | ✅ plugins/entities, plugins/item. The description's label is the untranslated key `dataset.page.description`, as in Angular (it has no translation for it). The demo backend has no Dataset entity type: checked against a fake backend |
| Related items with type badge and second line | ✅ |
| Title prefix ("Person: ") in the heading | ✅ (not in the browser title, as in Angular) |
| Full item page: metadata table, bundles with name/size/format/description, Download | ✅ |
| Withdrawn / private notices | ✅ |
| Version history, "not the latest version" notice, `/items/version/<id>` | ✅ |
| Geospatial "Related places" field (`dcterms.spatial` points and bounding boxes on a map; untyped item after the citation, Publication after the licence, Dataset after "Referenced by") when `enableItemPageFields`; shown for any value of the field (values that are neither a point nor a box are left off the map); the view fitted as Angular's `fitBounds` without options (a single point at zoom 18; the one box when it is the only value; nothing to fit: the default centre at zoom 11) | ✅ plugins/geospatial (`GEO_ITEM_PAGE=1`); the coordinates are also listed under the map (works without JavaScript) |
| IIIF viewer: Mirador in an iframe above the title of untyped / Publication / Dataset item pages when the item's `dspace.iiif.enabled` and the backend's `iiif.enabled` are `true`; `/iiif/mirador/index.html?manifest=<REST>/iiif/<uuid>/manifest` with `searchable` (`iiif.search.enabled`), `query` (the search the visitor came from), `multi` (searchable or more than one image among the first 5 files of each IIIF bundle), `notMobile` | ≈ `plugins/iiif`; Mirador 3.4.3's prebuilt bundle comes with `make deps`. Differences: no share and download plugins in the viewer (they need a webpack build); only manifests of this repository's REST API are opened; the image count uses the bundles the item page already has (Angular asks `/bundles` and `/bundles/<id>/bitstreams?size=5&embed=format` again); without Mirador (or JavaScript, or with `IIIF_VIEWER=links`) a link to the manifest and the images instead of nothing. `iiif.enabled=false` on the demo (and `/server/iiif/…` answers 404): checked against a fake backend and a manifest server in Chrome |
| Google Scholar `citation_*` tags, Signposting | ✅ |
| COAR Notify LDN inbox (`ldn.notify.inbox`) as `<link rel="http://www.w3.org/ns/ldp#inbox">` and `Link` header on item and home pages, when `coarNotifyEnabled` | ✅ (off on the demo; unit-tested) |

## Files

| Angular | Plain |
|---|---|
| `/bitstreams/<id>/download` | ✅ streamed through plain (works from any machine; ranges, ETag) |
| Thumbnails and logos | ✅ `/bitstreams/<id>/content` through plain |
| Restricted file: page with "Request a copy" (`canRequestACopy`) | ✅ (no restricted file on the demo to check by hand) |
| `/items/<id>/request-a-copy` form | ✅ (POST `/api/tools/itemrequests`) |
| DSpace 6 URLs `/bitstream/handle/…`, `/bitstream/<p>/<s>/<seq>/<name>` | ✅ |

## Other pages

| Angular | Plain |
|---|---|
| `/handle/…`, `/id/handle/…`, `/id/uuid/…`, legacy `/id/<p>/<s>`; "No item found for the identifier" | ✅ |
| `/statistics`, `/statistics/items|communities|collections/<id>`, `/statistics/entities/<type>/<id>` | ✅ (guard as Angular: `canViewUsageStatistics` on the Site, else the login page); more than Angular: months and countries in the page's language, a map of the countries (Poland with voivodeships and cities / Europe / World), the repository's top items limited to discoverable ones, the repository's countries and cities with `STATISTICS_SOLR` |
| `/info/end-user-agreement`, `/info/privacy` | ✅ |
| `/info/feedback` form | ✅ (POST `/api/tools/feedbacks`) |
| `/info/accessibility` | ≈ Angular's two time-out settings have nothing to act on (plain shows no timed pop-ups); the page offers the colour scheme |
| `/info/coar-notify-support` | ✅ (404 unless `coarNotifyEnabled`, as Angular's guard; `ldn.enabled=false` on the demo, unit-tested) |
| Sitemaps `/sitemap*` | ✅ passed to the backend (the demo backend has none generated: 404) |
| 404 / 403 pages | ✅ |
| Google Analytics (`google.analytics.key`: GA4 `G-…` with gtag.js, else analytics.js) | ✅ plugins/cookies: loaded after consent only, as Angular (not configured on the demo; tested against a fake backend) |
| Matomo (`matomo.enabled`, `matomo.request.siteid`, `matomo.tracker.url`; `MATOMO_TRACKER_URL` as Angular's `matomo.trackerUrl`) | ≈ plugins/cookies: page view and link tracking, visitor id on downloads (`?trackerId=`, passed to REST for DSpace's Matomo listener). Angular loads matomo.js before consent and only withholds tracking (`forgetConsentGiven`); plain loads nothing before consent (off on the demo; tested against a fake backend) |
| Download statistics sent by the backend to Google Analytics (`google.analytics.api-secret`) or Matomo (`matomo.enabled`) | ✅ nothing to do in a frontend: DSpace sends the events itself; plain's download proxy passes `User-Agent`, `Referer`, `X-Forwarded-For` |

## Summary

Done 70, done with a deliberate difference 12, not implemented 0. Several
features are off on the demo backend, as they are by default in Angular, and
were checked against a fake backend: the Dataset item page (no such entity
type on the demo), the geospatial maps (browse map, places field, search map
view; also in a browser and against the demo for the empty map), the IIIF viewer (also with a manifest server in Chrome), analytics with
the cookie consent (plugins/cookies), and COAR Notify (footer link,
`/info/coar-notify-support`, inbox links).

## Found along the way (DSpace / Angular)

- Angular's Dataset page labels its description with `dataset.page.description`,
  a key missing from its translations, so the key itself is shown.
- Angular shows the fixed filter of a related-items search as a raw key and
  UUID ("Search.Filters.Applied.F.IsAuthorOfPublication: 1ec1e181-…").
- `/api/core/bitstreams/search/byItemHandle` answers, but the demo backend has
  no sitemaps generated (`/sitemaps/sitemap_index.xml` 404), while robots.txt
  of both UIs points at them.

- Angular's hierarchical browse labels every node toggle "toggle undefined" (it reads `node.name`,
  which tree nodes do not have); Reset clears the selections (the Browse button
  goes to plain `/search`) but leaves their checkboxes ticked; the tree of a
  search is assembled from asynchronous answers, so a hit with children
  (e.g. "Biology" for "bio") sometimes shows collapsed without its matching children.

## How it was checked

Playwright script comparing Angular (port 4100) with plain: for each URL the
browser title, the visible lines of `<main>` that exist only on one side, and
the file links. Plain screenshots were taken of every compared page and looked
at. `test/anonymous.test.mjs` covers files, lookups, the person page, search
parameters, home, community tabs and info pages against a live backend.
