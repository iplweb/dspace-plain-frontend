# Parity with dspace-angular 10.1: anonymous visitors

What a visitor who is not logged in can see and do in dspace-angular 10.1,
checked against the Angular UI on the demo backend (DSpace 10), and the state
in dspace-ungular-frontend. Logged-in features: [parity-authenticated.md](parity-authenticated.md).

Legend: ✅ done · ≈ done, differs on purpose (see note) · ❌ missing · — not
active on the demo backend (built only when it is configured).

## Around every page

| Angular | Ungular | Where |
|---|---|---|
| System-wide alert above the page, with countdown | ✅ | plugins/chrome |
| Menu: Communities & Collections | ✅ | layout |
| Menu: All of DSpace → browse indexes | ✅ | layout |
| Menu: Statistics (of the object on the page, else the site) when allowed | ✅ | plugins/statistics |
| Search box in the header | ✅ | layout |
| Language switch | ✅ | layout |
| Log in, register, forgot password | → | auth plugins (other owner) |
| Footer: copyright line, Accessibility settings, Privacy policy, End User Agreement, Send Feedback (when `canSendFeedback`) | ✅ | plugins/chrome |
| Footer: Cookie settings (Klaro consent) | ≈ | ungular sets no tracking cookies, so there is nothing to consent to; returns with an analytics plugin |
| Footer: COAR Notify link (`ldn.enabled`) | — | off on the demo |
| Page title "DSpace Repository :: Home" | ≈ | ungular: "Home \| <site name>" (layout) |

## Home

| Angular | Ungular |
|---|---|
| Header text `dspace.cms.home-header` | ✅ |
| News `dspace.cms.home-news` | ✅ |
| Search box | ✅ |
| Communities in DSpace: descriptions, 5 per page, "Now showing x - y of n", pages | ✅ (`?tl.page=`) |
| Recent submissions (5) with type badge, "Load more" | ✅ |

## Search

| Angular | Ungular |
|---|---|
| `/search`, `/search/<configuration>` | ✅ |
| Angular URL parameters `spc.page`, `spc.rpp`, `spc.sf`, `spc.sd` | ✅ (read; ungular writes `page`, `rpp`, `sort`) |
| Scope selector "All of DSpace" | ≈ select with the top communities instead of the tree dialog |
| Facets from the discovery configuration, open as `openByDefault` | ✅ |
| Facet values with counts (19K), selected values | ✅ |
| Show more / Collapse | ✅ |
| Facet value search ("Search author name") → `f.<facet>=<text>,query` | ✅ (no live suggestions; submit with Enter) |
| Date facet: ranges and Start/End inputs (`f.dateIssued.min/max`) | ✅ (inputs instead of the slider) |
| Applied filters, remove one, Reset filters | ✅ |
| Settings: sort options of the configuration, results per page 1…100 | ✅ |
| "Now showing 1 - 10 of n", pagination | ✅ |
| Type badge on every result | ✅ |
| Result card: "(publisher, date) authors", abstract | ≈ same data, layout's card arrangement |
| RSS button (OpenSearch, when `websvc.opensearch.enable`) | ✅ (`/opensearch/*` passed to the backend) |
| Hierarchical facet "Browse subject tree" | ≈ values listed flat; tree via `/browse/srsc` |

## Browse

| Angular | Ungular |
|---|---|
| `/browse/<index>` value lists with `startsWith`, items of a value | ✅ |
| Flat lists (title, date issued) with `startsWith`, sort direction | ✅ |
| Hierarchical browse (srsc) | ✅ |
| `scope` | ✅ |
| `/browse/map` (geospatial) | — not enabled on the demo |

## Communities and collections

| Angular | Ungular |
|---|---|
| `/community-list` with descriptions, expandable tree | ≈ two levels expandable without JS; deeper levels on the community page |
| Name, logo, Permanent URI, introductory text, news, copyright text | ✅ |
| Tabs: Search (default, sorted by date accessioned), Subcommunities and Collections, By … browse indexes | ✅ `/search`, `/subcoms-cols`, `/browse/<index>` |
| Statistics link | ✅ via the Statistics menu |

## Item pages

| Angular | Ungular |
|---|---|
| Untyped item: thumbnail, files (name, size), date (→ browse by date), authors (→ browse by author / Person page), journal title, ISSN, volume, publisher, DOI | ✅ |
| Abstract, description, keywords (→ search facet), citation, URI, collections, endorsement, review, supplemented by, referenced by, licence (CC or rights), "Full item page" | ✅ |
| Publication: related projects, org units, journal issue | ✅ |
| Person: email, birth date, projects, org units, job title, last/first name, name, ORCID; publications search tab | ✅ — fixes the ORCID shown as "Description" (ungular showed `dc.description`, which Angular does not show for Person; on the demo the ORCID is stored there) |
| OrgUnit: founding date, city, country, ID, ROR, publications, description; tabs people / projects | ✅ (ROR as link, Angular shows the ROR image) |
| Project: status, contributors, funder, ID, expected completion, authors, publications, org units, description, keywords | ✅ |
| Journal, JournalVolume, JournalIssue: Angular's fields and relations; journal publications tab | ✅ |
| Related items with type badge and second line | ✅ |
| Title prefix ("Person: ") in the heading | ✅ (not in the browser title, as in Angular) |
| Full item page: metadata table, bundles with name/size/format/description, Download | ✅ |
| Withdrawn / private notices | ✅ |
| Version history, "not the latest version" notice, `/items/version/<id>` | ✅ |
| Geospatial places field | — not enabled |
| IIIF viewer | — `iiif.enabled=false` |
| Google Scholar `citation_*` tags, Signposting | ✅ |

## Files

| Angular | Ungular |
|---|---|
| `/bitstreams/<id>/download` | ✅ streamed through ungular (works from any machine; ranges, ETag) |
| Thumbnails and logos | ✅ `/bitstreams/<id>/content` through ungular |
| Restricted file: page with "Request a copy" (`canRequestACopy`) | ✅ (no restricted file on the demo to check by hand) |
| `/items/<id>/request-a-copy` form | ✅ (POST `/api/tools/itemrequests`) |
| DSpace 6 URLs `/bitstream/handle/…`, `/bitstream/<p>/<s>/<seq>/<name>` | ✅ |

## Other pages

| Angular | Ungular |
|---|---|
| `/handle/…`, `/id/handle/…`, `/id/uuid/…`, legacy `/id/<p>/<s>`; "No item found for the identifier" | ✅ |
| `/statistics`, `/statistics/items|communities|collections/<id>`, `/statistics/entities/<type>/<id>` | ✅ |
| `/info/end-user-agreement`, `/info/privacy` | ✅ |
| `/info/feedback` form | ✅ (POST `/api/tools/feedbacks`) |
| `/info/accessibility` | ≈ Angular's two time-out settings have nothing to act on (ungular shows no timed pop-ups); the page offers the colour scheme |
| `/info/coar-notify-support` | — `ldn.enabled=false` |
| Sitemaps `/sitemap*` | ✅ passed to the backend (the demo backend has none generated: 404) |
| 404 / 403 pages | ✅ |
| Analytics (Google Analytics, Matomo) | — not configured on the demo |

## Summary

Done 53, done with a deliberate difference 7, not active on the demo 6,
other owner (login, register, forgot password) 1. Nothing anonymous is missing.

## Found along the way (DSpace / Angular)

- Angular shows the fixed filter of a related-items search as a raw key and
  UUID ("Search.Filters.Applied.F.IsAuthorOfPublication: 1ec1e181-…").
- `/api/core/bitstreams/search/byItemHandle` answers, but the demo backend has
  no sitemaps generated (`/sitemaps/sitemap_index.xml` 404), while robots.txt
  of both UIs points at them.

## How it was checked

Playwright script comparing Angular (port 4100) with ungular: for each URL the
browser title, the visible lines of `<main>` that exist only on one side, and
the file links. Ungular screenshots were taken of every compared page and looked
at. `test/anonymous.test.mjs` covers files, lookups, the person page, search
parameters, home, community tabs and info pages against a live backend.
