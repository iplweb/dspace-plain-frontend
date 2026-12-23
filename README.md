# dspace-plain-frontend

[![CI](https://github.com/iplweb/dspace-plain-frontend/actions/workflows/ci.yml/badge.svg)](https://github.com/iplweb/dspace-plain-frontend/actions/workflows/ci.yml)

A fast web interface for DSpace 7+ (tested with DSpace 10.1), rendered on the
server from the standard DSpace REST API. It does what dspace-angular does:
for visitors the home page, search with facets, browsing, communities and
collections, item and entity pages and usage statistics; after login MyDSpace,
submission, workflow, editing and the administration pages.

- **Plain Node.js, no dependencies, no build step.** `node src/main.mjs`.
- **Server-side rendering only, no hydration.** Pages are finished HTML; an
  anonymous visitor's browser runs about 4 KB (compressed) of JavaScript
  (colour-scheme switch, auto-submitting selects, the view-statistics beacon,
  loading the next page ahead where Speculation Rules are missing;
  in the default theme the phone menu and search sidebar, hover menus,
  remembered filters; the live search). Everything works without JavaScript.
  Search results and filters change in place, without loading a page
  ([docs/live-search.md](docs/live-search.md)); they come as a list, as cards,
  a grid or as covers (`?view=list|cards|grid|covers`, Angular's switch plus
  horizontal cards with a small whole cover and a view of whole covers on A4
  sheets); the default
  theme copies Angular's animations in CSS (off with `prefers-reduced-motion`).
- **Talks only to the REST API.** No database access, nothing to install in
  DSpace. Login by password, Shibboleth, ORCID, OIDC or SAML (the external
  methods need plain and the REST API on one site and JavaScript for the last
  step: [docs/authentication.md](docs/authentication.md)); the few pages not
  done here link to dspace-angular (`ANGULAR_URL`), if you run it too.
- **Plugins and themes.** Every feature is a plugin built on the same small
  API you can use for your own; a theme is a plugin that sets colours and may
  replace any component.

## Documentation

- [docs/installation.md](docs/installation.md): from zero to a running site, without Docker (systemd + nginx) and with Docker
- [docs/deployment.md](docs/deployment.md): production settings: Docker image, cluster mode, health checks, security headers and CSP, error reporting
- [docs/writing-plugins.md](docs/writing-plugins.md): writing plugins and themes: pages, slots (incl. `item.actions`,
  `community.actions`, `collection.actions`), components (`headerSearch`, `titleRow`), hooks (`render.error`),
  static files (`app.asset`), page scripts, the HTML sanitizer, the HTML editor, cache invalidation
  (`app.invalidate`), retry after HTTP 429, translations
- [docs/live-search.md](docs/live-search.md): the search page's results and filters loaded in place (fragments rendered by the server, filters filled in after the results, no-JavaScript pages, caching, search statistics)
- [docs/benchmarks.md](docs/benchmarks.md): page loads in a browser against dspace-angular on the same DSpace and data (plain shows content 5–10 times sooner), the method and the script to repeat it
- [docs/instant-navigation.md](docs/instant-navigation.md): `INSTANT_NAV`: off by default; pages loaded ahead of the click or swapped in without a full reload; what is excluded, statistics, page scripts that survive a swap
- [docs/writing-authenticated-plugins.md](docs/writing-authenticated-plugins.md): pages for logged-in users: forms, writes, menus
- [docs/authentication.md](docs/authentication.md): login, sessions, tokens
- [docs/editors.md](docs/editors.md): which rich-text field gets the HTML editor, the Markdown editor or a textarea, and how pages render them (Markdown as dspace-angular, `MARKDOWN_ENABLED`)
- [docs/grobid.md](docs/grobid.md): `iplweb-grobid`, new submissions filled from a PDF by your own GROBID (setup, memory, settings, mapping)
- [docs/accessibility.md](docs/accessibility.md): the accessibility panel in the header: light/dark, high contrast (AAA), text size, spacing, an easy-to-read font, left-aligned text, underlined links, a clear focus ring, no animations; settings kept in the browser, applied before the first paint
- [docs/accessibility-audit.md](docs/accessibility-audit.md): how we audit WCAG 2.1 AA: `make a11y-demo` (a DSpace with the official demo data in Docker), `make a11y` (axe-core, keyboard, reflow, text spacing and the accessibility tree in every theme, light, dark, high contrast and 320 px), reading the report, the checks only a person can make, fixing or describing; known problems in [docs/status/a11y.md](docs/status/a11y.md)
- [docs/portal.md](docs/portal.md): `iplweb-portal`, a repository portal home page, edited in the UI (Admin → Home page: every part as a form, texts per language, live preview, publish with history; stored in the Site's `dspace.cms.portal`, no restart) or from the file `site/portal.json`: page width steps (e.g. 1280 → 1536 px, Tailwind-like) with a measure for reading text, utility bar (language, the accessibility panel, links; normal or large type), brand block, a phone header of one row with a menu button (nav.phone), banner with search and "Popular" chips (the most frequent keywords, from Discovery; never visitors' searches), counters (up to eleven, incl. downloads, views and "online now"), community (or collection) cards with icons and counts, recent items with type and open-access badges and generated covers, Browse and "For authors" boxes, footer columns
- [docs/name-suggest.md](docs/name-suggest.md): `iplweb-name-suggest`, names already in the repository suggested while typing an author, editor or advisor (sources, settings)
- [docs/parity-anonymous.md](docs/parity-anonymous.md), [docs/parity-authenticated.md](docs/parity-authenticated.md),
  [docs/parity-iplweb.md](docs/parity-iplweb.md): what is done compared to dspace-angular and dspace-iplweb

## Quick start

Node 20 or later and a DSpace 7+ backend.

```bash
git clone https://github.com/iplweb/dspace-plain-frontend.git
cd dspace-plain-frontend
make configure   # asks a few questions, writes local/plain.env
make deps        # dependencies of plugins that have them: Mirador (IIIF viewer), iplweb-citation
make run         # http://localhost:4400
```

Without `make`: `node tools/configure.mjs`, `tools/install-plugin-deps.sh`,
`node src/main.mjs`. Or just try it:
`REST=https://repo.example.org/server node src/main.mjs`.

For a production installation (systemd + nginx, or Docker) follow
[docs/installation.md](docs/installation.md). `make` alone lists the targets.

## Directory layout

| Directory | What |
|---|---|
| `src/` | the core: server, page cache, REST client, layout, forms kit |
| `plugins/` | core features, all enabled in the default configuration |
| `themes/` | the core themes (`dspace`, the default, and `plain`) |
| `contrib/plugins/`, `contrib/themes/` | optional extras that come with plain: the `iplweb-*` features (dspace-iplweb parity), the `iplweb` and `forest` themes, examples |
| `local/` | **this installation**: `plain.env` (settings), your own `plugins/` and `themes/`, site content, generated deploy files. Not in git ([local/README.md](local/README.md)) |
| `tools/` | `configure.mjs` (`make configure`), dependency installer, translation import |
| `docs/`, `test/`, `bench/` | documentation, tests, benchmarks (`bench/browser/compare.mjs`, [docs/benchmarks.md](docs/benchmarks.md); `bench/parity`: the first prototype's) |

## Configuration

Settings come from, in this order (the first one that sets a value wins):

1. environment variables;
2. `local/plain.env` (`KEY=value` lines; `make configure` writes it, or copy
   `local/plain.env.example`; `ENV_FILE=/path/to/file` reads another file);
3. the defaults in `plain.config.mjs`.

Do not edit `plain.config.mjs` for one installation (a `git pull` would
conflict). To change what the variables cannot, such as switching a core
feature off, make your own configuration file on top of it and name it in
`CONFIG=` (e.g. in `local/plain.env`):

```js
// local/config.mjs  (CONFIG=local/config.mjs)
import base from '../plain.config.mjs';

export default {
  ...base,
  plugins: base.plugins.filter((p) => p !== 'statistics'),
};
```

| Variable | Default | Meaning |
|---|---|---|
| `REST` | `http://localhost:8080/server` | REST API as this server reaches it |
| `PUBLIC_REST` | = `REST` | REST API as browsers reach it; must equal DSpace's `dspace.server.url` (authorization searches, download links) |
| `PUBLIC_URL` | — | public address of this site; DSpace's `dspace.ui.url` must be the same (e-mail links). Absolute links (ORCID return address, Scholar tags); without it they follow the request (`Host`, `X-Forwarded-Proto`/`-Host`) and pages that show them are not cached, so a forged `Host` cannot reach other visitors; set it in production (a warning at start otherwise). Used by `make configure` and error reporting |
| `SITE_NAME` | `DSpace` | shown in the header and titles |
| `LANGUAGES` | `en,pl` | offered languages (`en`, `pl`); the first is the default |
| `THEME` | `dspace` | theme: a name from `local/themes`, `contrib/themes` or `themes`, a path, or an npm package |
| `COLOR_SCHEME` | `auto` | `auto` (system + switch), `light` or `dark` |
| `ACCESSIBILITY_STATEMENT_URL` | empty | a statement published elsewhere (*deklaracja dostępności*): linked from the footer and the accessibility panel, a web address or a path on the site. The built-in statement (`<SITE_DIR>/accessibility-statement.json`, page `/info/accessibility-statement`) wins: [docs/accessibility.md](docs/accessibility.md#accessibility-statement) |
| `INSTANT_NAV` | `off` | instant navigation ([docs/instant-navigation.md](docs/instant-navigation.md)): `prefetch` loads the next page while the pointer rests on a link (Speculation Rules), `swap` also swaps pages in without a full reload (search results and filters update in place), `off` adds nothing |
| `PLUGINS` | empty | more plugins, comma-separated: names, paths or npm packages |
| `ANGULAR_URL` | empty | dspace-angular, for menu entries and pages not done here (marked ↗) |
| `LOGIN_URL` | empty | an external login page; used only for the "Log in" button on restricted files when `plugins/auth` is not loaded, and as a fallback for `ANGULAR_URL` |
| `HOST`, `PORT` | `127.0.0.1`, `4400` | where to listen |
| `PAGE_SIZE` | `10` | results per page of search and browse pages (1–100) |
| `HOME_RECENT` | `5` | recent submissions on the home page (0 hides them) |
| `HIDE_RESULT_ABSTRACTS` | `off` | abstracts in result lists: `off` = shown under title, authors, date and publisher (as in dspace-angular); `collections` = left out on community and collection pages (their search and browse tabs); `all` = left out of every result list (also `/search`, `/browse/…`, the home page's recent submissions, related-items tabs; list and grid view). Item pages keep their abstract; MyDSpace, the workflow and the admin search are not affected, nor the descriptions of communities and collections in a list. Works with every theme (the cards get the items without `dc.description.abstract`; `src/core/result-abstracts.mjs`) |
| `LOGIN_LABEL_OIDC` | empty | own text of the "Log in with OIDC" button (login page and header menu), e.g. `pl=Zaloguj przez Microsoft 365\|en=Log in with Microsoft 365`; one text without `lang=` is used for every language, languages left out keep the translation. Also `LOGIN_LABEL_SAML`, `LOGIN_LABEL_SHIBBOLETH`, `LOGIN_LABEL_ORCID` (`plugins/auth/external.mjs`) |
| `COLLECTION_SORT` | `dc.date.accessioned,DESC` | default order of the items on community and collection pages: `<field>,ASC` or `<field>,DESC`, one of the sort options of DSpace's discovery configuration, e.g. `dc.date.issued,DESC` = publication date, newest first (the default is the date added, newest first, as in dspace-angular). The page's sort select shows it as chosen and a `?sort=` in the URL still wins; a value DSpace does not offer as a sort option means the default (`plugins/communities/sort.mjs`) |
| `SEARCH_VIEWS` | `list,cards,grid,covers` | the views of search results (the view switch), in its order; the first is the default (a page without `?view=`, or with one switched off). `list`, `cards` (horizontal cards: a small whole cover, title, authors, year and publisher, the abstract faded out; two columns where there is room; not in Angular), `grid` (Angular's cards), `covers` (the whole covers on A4 sheets, not in Angular); one view alone: no switch (`plugins/search/views.mjs`) |
| `COVERS_COLUMNS` | `2-5` | how many covers a row of the covers view may have, the visitor's choice (*Covers in a row*, `?cols=`): a range `2-5` or a list `3,4,5`, from 2 to 6; one number: no choice. A narrow page shows fewer (a cover is at least 8 rem wide) |
| `COVERS_COLUMNS_DEFAULT` | `4` | covers in a row without `?cols=`: one of `COVERS_COLUMNS`, else the nearest |
| `SUBMISSION_AUTOSAVE_METADATA` | empty | submission autosave (dspace-angular's `submission.autosave.metadata`): metadata fields, comma-separated (e.g. `dc.title,dc.identifier.doi`), whose change saves the submission in the background |
| `SUBMISSION_AUTOSAVE_TIMER_MS` | `0` | submission autosave every this many milliseconds when something changed (`submission.autosave.timer`, e.g. `300000` = 5 min); `0` = off, as in dspace-angular |
| `CACHE_MAX` | `2000` | pages kept in memory (0 = no page cache) |
| `CACHE_TTL_MS` | `60000` | after this a cached page is refreshed in the background |
| `CACHE_STALE_MS` | `3600000` | after this a cached page is not served any more |
| `SHARED_TTL_MS` | `300000` | REST data that is the same for everybody (site, browse indexes, discovery configuration, top communities) |
| `RATE_LIMIT_RETRY` | `1` | retry REST reads answered with HTTP 429 (`0` = off); limits `RATE_LIMIT_MAX_RETRIES` (2), `RATE_LIMIT_MAX_WAIT_MS` (2000), `RATE_LIMIT_TOTAL_WAIT_MS` (3000) |
| `INLINE_CSS` | `1` | put the stylesheet in each page (saves a round trip) |
| `SESSION_IDLE_MS` | `28800000` | logged-in sessions end after this long without requests (8 h) |
| `SECURE_COOKIES` | `0` | `1`: mark the session cookie `Secure` (also automatic when the proxy sends `X-Forwarded-Proto: https`) |
| `END_USER_AGREEMENT` | `1` | logged-in users must accept the end user agreement first (as in dspace-angular) |
| `MARKDOWN_ENABLED` | `0` | `1`: home header and news, footer text, end user agreement and item abstracts are Markdown (rendered with markdown-it, as dspace-angular's `markdown.enabled`) and edited with the Markdown editor; `0` (Angular's default): those texts are HTML, edited with the HTML editor. See [docs/editors.md](docs/editors.md) |
| `COOKIE_CONSENT` | `1` | "Cookie settings" (`/info/cookies`) and the consent notice (dspace-angular's `info.enableCookieConsentPopup`); `0` also turns analytics off, as nobody can consent |
| `CREDIT_DSPACE_IPLWEB` | `0` | the footer's copyright line ("DSpace software copyright © 2002-… LYRASIS") always goes on with this frontend's credit, "with the [dspace-plain](https://github.com/iplweb/dspace-plain-frontend) front end"; `1`: "with [dspace-iplweb](https://dspace.iplweb.pl) improvements and the dspace-plain front end", for a site on the dspace-iplweb stack (its `docker-compose.yml` sets it). Texts `footer.credit.plain` and `footer.credit.iplweb-plain`, overridable in the site's `i18n/<lang>.json` as `plain:footer.credit.…` (keep `{plain}` and `{iplweb}`, where the links go). A custom bottom bar (Site text `dspace.cms.footer-bottom`) replaces the whole line; "Insert the standard bar" includes the credit |
| `CREDIT_VERSIONS` | `0` | `1`: the footer's credit names the versions, "dspace-plain 0.1.10" (this frontend's own) and, with `CREDIT_DSPACE_IPLWEB=1` and `DSPACE_IPLWEB_VERSION` set, "dspace-iplweb 0.4.3"; with `DSPACE_VERSION` set, the DSpace link of the copyright line too, "DSpace software 10.2" |
| `DSPACE_IPLWEB_VERSION` | (empty) | the dspace-iplweb release the site runs on, for `CREDIT_VERSIONS` (dspace-iplweb's `docker-compose.yml` sets it) |
| `DSPACE_VERSION` | (empty) | the DSpace release the site runs, e.g. `10.2`, for `CREDIT_VERSIONS` (dspace-iplweb's `docker-compose.yml` sets it) |
| `MATOMO_TRACKER_URL` | — | Matomo tracker URL instead of the backend's `matomo.tracker.url` (dspace-angular's `matomo.trackerUrl`) |
| `FORM_LIMIT_BYTES` | `1048576` | largest posted form, and largest field of an upload |
| `UPLOAD_LIMIT_BYTES` | `536870912` | largest uploaded file (streamed to DSpace) |
| `BPP_URL` | empty | the BPP bibliography (Bibliografia Publikacji Pracowników) the repository is fed from, e.g. `https://bpp.example.edu.pl`: an author whose authority key is `bpp:<id>` gets a small "in BPP" link to `<BPP_URL>/bpp/autor/<id>/` after the name on the item page (see *Pages*). Empty: no BPP links; not an http(s) address: a warning at start and no links. The ORCID iD icon of an `orcid:` key does not need it |
| `HANDLE_INTERNAL_ONLY` | `0` | `1`: handles are internal only, for a repository cited by DOI (dspace-iplweb's setting of the same name). No page shows or cites a handle: the item's "URI" field and full record leave out its handle addresses (`…/handle/<prefix>/<n>`, `hdl.handle.net`, `hdl:`), citation export (all styles, BibTeX, RIS, CSL-JSON), the share button, the Signposting `cite-as` link (`Link` header and `<link>`) and the "Request a copy" reply give `https://doi.org/<dc.identifier.doi>`, else the item's own address `/items/<uuid>`; community and collection pages have no handle URI; editor screens (item status tab, withdraw/move/delete headers, metadata overview, the items report, quality assurance) show the UUID or title instead. DSpace keeps its handles (REST API, OAI-PMH), old `/handle/…` and `/id/…` addresses keep redirecting, and the "not found" page does not repeat the handle. Left as they are: the raw metadata editor (it edits the stored values) and the curation form (DSpace's curate script takes a handle). See `src/core/handles.mjs` |
| `STATISTICS_SOLR` | empty | DSpace's Solr as this server reaches it (`http://solr:8983/solr`): `/statistics` then also shows the countries (with the world map) and cities of the whole repository, which DSpace's usage reports do not give for the Site. One facet query of the statistics core (views of items, collections and communities, without bots), kept for every visitor for `STATISTICS_SOLR_TTL_MS` (`900000`, 15 min); core `STATISTICS_SOLR_CORE` (`statistics`). Also the city coordinates of the map's Poland view, on every statistics page (the object's own views, as DSpace counts them). Empty, or Solr not answering: those two reports are left out and Poland is drawn without cities (see *Pages*) |
| `STATISTICS_MAP_VIEWS` | `pl,eu,world` | the views of the statistics map, in this order (Poland, Europe, World); one view: no switch |
| `STATISTICS_MAP_DEFAULT` | `auto` | the view shown first: `auto` = Poland when all views with a known country are from Poland, else Europe when all are from Europe, else World; or `pl`, `eu`, `world` |
| `STATISTICS_MAP_TOOLTIPS` | `true` | on the statistics maps, the name and views of the place under the pointer (voivodeship, country, city) in a label, and the place outlined (a small script); `false`: off, the browser's own tooltip stays |
| `STATISTICS_MAP_ZOOM` | `true` | zoom and pan on the statistics maps (+ − buttons, ctrl/⌘ + wheel, double click, two fingers; a small script); zoomed in, Poland's view shows the county borders and the names of places of 30 000 people or more, from OpenStreetMap (© OpenStreetMap contributors, ODbL, credited under the map; built by `tools/poland-osm.mjs`, served by the site itself) |
| `IIIF_VIEWER` | `mirador` | IIIF viewer of item pages with `dspace.iiif.enabled` (when the backend has `iiif.enabled`): `mirador` (as dspace-angular; needs `make deps`, until then a link to the IIIF manifest and the images), `links` (only the links) or `off` |
| `LICENSES_FILE` | empty | the licences editors choose from (see *Licence list* below); empty: the built-in list |
| `SITE_DIR` | `site` | installation content for the `iplweb` theme and `iplweb-site` (logo, favicon, translations, texts), relative to the project root; e.g. `local/site` |
| `ENV_FILE`, `CONFIG` | `local/plain.env`, `plain.config.mjs` | the settings file and the configuration module (see above) |

Yes/no settings (here and in the plugins) take `1`, `true`, `yes`, `on` and
`0`, `false`, `no`, `off`, in any case; an empty or unknown value means the
default, so a variable passed on empty (as `docker compose` does) changes
nothing. `MARKDOWN_ENABLED`, `COOKIE_CONSENT`, `END_USER_AGREEMENT` and
`RATE_LIMIT_RETRY` also read dspace-angular's names when plain's own is unset
or empty: `DSPACE_MARKDOWN_ENABLED`, `DSPACE_INFO_ENABLECOOKIECONSENTPOPUP`,
`DSPACE_INFO_ENABLEENDUSERAGREEMENT`, `DSPACE_RATELIMITRETRY_ENABLED`.

### Maps

dspace-angular 10.1's geospatial maps (`geospatialMapViewer`), in the core
`geospatial` plugin. As in Angular they are off until switched on, and need
WKT points (`POINT(<longitude> <latitude>)`) in `dcterms.spatial`; the browse
map also needs DSpace's `geospatial` discovery configuration (stock DSpace 10
has it, with the `point` facet). Every map is a list of places first and
works without JavaScript; with it, a Leaflet map is drawn above the list and
fitted to the places as Angular does (a single point at zoom 18).

| Variable | Default | Meaning (Angular setting) |
|---|---|---|
| `GEO_BROWSE_MAP` | `0` | `1`: "By Geolocation (Map)" in the Browse menu (`enableBrowseMap`); `/browse/map` itself always answers, as in Angular |
| `GEO_ITEM_PAGE` | `0` | `1`: "Related places" map on untyped, Publication and Dataset item pages (`enableItemPageFields`); shown for any value of the fields, as in Angular |
| `GEO_SEARCH_VIEW` | `0` | `1`: "Show as map", a third button of the search's list / grid switch, `?view=geospatialMap` (`enableSearchViewMode`) |
| `GEO_FIELDS` | `dcterms.spatial` | fields read as points (and bounding boxes on item pages), comma-separated (`spatialMetadataFields`) |
| `GEO_DISCOVERY_CONFIGURATION` | `geospatial` | discovery configuration whose first facet the browse map shows (`spatialFacetDiscoveryConfiguration`) |
| `GEO_POINT_FILTER` | `point` | filter a browse map marker searches with, `/search?f.point=<value>,equals` (`spatialPointFilterName`) |
| `GEO_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | map tiles, a Leaflet URL template (Angular's `tileProviders: OpenStreetMap.Mapnik`) |
| `GEO_TILE_ATTRIBUTION` | `&copy; OpenStreetMap contributors` (with link) | attribution shown on the map (HTML) |
| `GEO_CENTRE` | `41.015137,28.979530` | `latitude,longitude` of an empty map (`defaultCentrePoint`, Istanbul) |

Tiles are images: any `https:` tile server works with the default
Content-Security-Policy; an `http:` one needs `CSP_EXTRA="img-src http://tiles.example"`
([deployment](docs/deployment.md#security-headers-and-content-security-policy)).
Check the tile provider's usage policy (openstreetmap.org's tiles are for
light use; a busy repository should use its own or a commercial tile server).

Leaflet 1.9.4 and Leaflet.markercluster 1.5.3 (the versions dspace-angular
10.1 uses) are vendored in `plugins/geospatial/vendor/` with their licences
(BSD-2-Clause, MIT) rather than installed from npm: they are ready-made
browser files that the server only hands out, so the core keeps no
dependencies and needs no `make deps` step. They are page scripts, loaded
only by pages that show a map (about 180 KB, cached by browsers for a year).
Angular's other two map libraries are not needed: points are parsed on the
server (`plugins/geospatial/wkt.mjs`, instead of `@terraformer/wkt`) and the
tile provider is a URL template (instead of `leaflet-providers`).

Production settings (`WORKERS`, `TRUST_PROXY`, `ACCESS_LOG`, `CSP`, shutdown,
health checks) and error reporting (`SENTRY_DSN`…): [docs/deployment.md](docs/deployment.md).

## Enabling plugins and themes

A plugin or theme is named by its directory. Names are looked up in
`local/`, then `contrib/`, then the core `plugins/` and `themes/`, so a copy
in `local/plugins/<name>` replaces the one that comes with plain. A name found
nowhere is imported as an npm package; a path (`./…`, `/…`) is used as it is.

```bash
# local/plain.env (or the environment)
THEME=iplweb
PLUGINS=iplweb-quick-search,iplweb-share,iplweb-citation,iplweb-follow
```

`make configure` offers every theme and optional plugin it finds, with a short
description. After a change, restart the server. Plugins that have their own
npm dependencies (the core `iiif` plugin's Mirador, `iplweb-citation`) need
`make deps` once.

The core plugins (`plugins/`) are all on. To switch one off, see the
`CONFIG=` example in [Configuration](#configuration).

### Themes

| Theme | Where | What |
|---|---|---|
| `dspace` (default) | `themes/` | the look of stock dspace-angular 10.1 (its `dspace` theme): Nunito (self-hosted), the white header with the DSpace logo and the green line, the grey breadcrumb bar, the home banner, Bootstrap 5 sizes, colours and grid; a dark scheme of its own |
| `plain` | `themes/` | plain's own look: light and dark colours as CSS custom properties only. Was the default (named `default`) until 2026-12; `THEME=default` still selects it |
| `forest` | `contrib/themes/` | example: other colours, a band under the header, coloured item cards |
| `iplweb` | `contrib/themes/` | the look published by dspace-iplweb's appearance designer (Site field `dspace.cms.theme`): ready-made sets, layouts, palettes, fonts, logo, banner. Adds the designer for administrators at `/admin/appearance` (`APPEARANCE_DESIGNER=0` turns it off). Logo, favicon and banner from `SITE_DIR` (`branding/`); `APPEARANCE_SEED_FILE` is the look used until one is published (default `<SITE_DIR>/appearance/theme.json`) |

Your own theme: `local/themes/<name>/index.mjs`, then `THEME=<name>`. Start
from a copy (`cp -r themes/plain local/themes/my-look`, change `name` in
its `index.mjs`); see [Writing themes](#writing-themes).

### Optional plugins (`contrib/plugins/`)

The `iplweb-*` plugins bring dspace-iplweb's features, on the same data and
with the same settings names, so one DSpace can run both interfaces. Those
that keep content in the Site object (`dspace.cms.*` fields) need dspace-iplweb's
metadata schema (`iplweb-cms-types.xml`) in DSpace; without it they show
nothing, and saving reports the missing field.

| Plugin | What | Settings |
|---|---|---|
| `iplweb-quick-search` | results grouped by kind (items, authors, communities…) under every search field while typing: the header field (the dspace theme's magnifier), the home page box, the search page and community / collection search tabs (scoped to the form's scope); `/` focuses the search page's field, elsewhere the header one | `QUICK_SEARCH=0` off, `QUICK_SEARCH_PER_GROUP` (10, at most 50), `QUICK_SEARCH_CACHE_MS` (30000), `QUICK_SEARCH_CACHE_MAX` (500) |
| `iplweb-share` | "Share" next to the title of items, communities and collections (e-mail, copy link, system share sheet) | `DSPACE_SHAREBUTTON_ENABLED` |
| `iplweb-citation` | "Cite": APA, MLA, Chicago, Harvard, IEEE, Vancouver, ISO 690; BibTeX, RIS (editors as `ED`), CSL-JSON downloads. **Needs `make deps`** | `DSPACE_CITATIONEXPORT_ENABLED`, `…_STYLES`, `…_DEFAULTSTYLE` |
| `iplweb-follow` | "Follow" on communities and collections: e-mail subscriptions and the RSS feed | `DSPACE_FOLLOW_ENABLED`, `DSPACE_FOLLOW_RSSICON` |
| `iplweb-news` | news on the home page and `/news`, edited by administrators (`dspace.cms.news`; hidden items in `dspace.cms.news-hidden`, which dspace-iplweb 0.5.4+ gives to site administrators only); an item marked "Not listed" (`"unlisted": true`) stays reachable at `/news/<slug>` as an info page for the menu or the footer, but is left out of the home block and the archive; an item can have versions in the other UI languages (`"translations"`) at the same address, shown in the reader's language, and a version can have its own address (e.g. `/news/about`) | `HOME_NEWS` (5, 0 hides the block; also `DSPACE_HOMEPAGE_NEWS_PAGESIZE`) |
| `iplweb-site` | installation content from `SITE_DIR`: logo, favicon, translation overrides, privacy and end user agreement texts | `SITE_DIR`, `SITE_LOGO_NAME=1`, `UI_LANGUAGES`, `UI_DEFAULT_LANGUAGE` (override `LANGUAGES`) |
| `iplweb-site-texts` | footer, information texts and robots.txt from the Site object, edited by administrators | — |
| `iplweb-portal` | a repository portal home page: utility bar (language menu, the accessibility panel — or A+ and light/dark without `plugins/accessibility` — links), logo + two-line site name, on a phone optionally one header row with a ☰ menu (search, menu, login, utility bar), banner with eyebrow, title, lead, scoped search and "Popular" chips (the most frequent keywords in the page's language, never visitors' search queries; the configured list as fallback), counters (items, authors, items with full text, collections, new items, downloads and item views, people online now counted in memory without cookies), community cards with icons and item counts (or the collections of a single top community), recent items with type and open-access badges and generated covers, "Browse" and "For authors" boxes, footer columns; a home page editor for administrators (`/admin/home-page`, every part as a form with a live preview, published to the Site's `dspace.cms.portal`, history). Each part off until configured; colours from the iplweb theme's palette, contrast-checked in light and dark ([docs/portal.md](docs/portal.md)) | `<SITE_DIR>/portal.json`, `PORTAL_FILE`, `PORTAL_EDITOR`, `PORTAL_SOLR` |
| `iplweb-grobid` | "New submission from a PDF" (MyDSpace) and "Fill from PDF" (submission form): your own GROBID reads title, authors, DOI, journal, abstract, keywords… from the file into the form. An iplweb extra; needs a GROBID container (~4 GB RAM) | `GROBID_URL`, `GROBID_TIMEOUT_MS`, `GROBID_CONSOLIDATE`, `GROBID_MAX_BYTES`, `GROBID_FIELDS` ([docs/grobid.md](docs/grobid.md)) |
| `iplweb-name-suggest` | submission form and item metadata editor: while an author, editor or advisor is typed, the names already in the repository (with item counts) under the field, and "Add new"; without JavaScript a "Find" button and a page. An iplweb extra for plain name fields (no authority) | `NAME_SUGGEST_FIELDS`, `NAME_SUGGEST_SOURCES`, `NAME_SUGGEST_LIMIT` (10), `NAME_SUGGEST_CACHE_MS` (60000), `NAME_SUGGEST_RATE` (120 a minute) ([docs/name-suggest.md](docs/name-suggest.md)) |
| `iplweb-session-info` | `GET /_iplweb/session-info`: who is logged in and whether DSpace grants them `administratorOf` on the Site, as JSON, for another service of the same site (dspace-iplweb's login bridge of the Cronicle panel). The DSpace token stays here; requests that came through a proxy get 404. With `SESSION_TOKEN_HANDOVER=1` also `GET /_iplweb/session-info/token`: the session's DSpace token, for a server of the same site that acts as the user (dspace-iplweb's MCP server recognises users logged in here, also through OIDC or with the two-factor login); refused to browsers and through a proxy, so turn it on only where visitors reach this server through a proxy that sets `X-Forwarded-For` | `SESSION_TOKEN_HANDOVER` (off) |
| `iplweb-error-reporting` | **on by default**; reports errors to Sentry/GlitchTip once `SENTRY_DSN` is set | [docs/deployment.md](docs/deployment.md#error-reporting) |
| `iplweb-appearance-designer` | loaded by the `iplweb` theme, not on its own | — |
| `example-banner` | example: an announcement banner and a page | `BANNER_TEXT` |
| `example-admin-page` | example: an administrator page with a table and a form ([docs/writing-authenticated-plugins.md](docs/writing-authenticated-plugins.md)) | — |

## Pages

Everything an anonymous visitor can see and do in dspace-angular 10.1, with the
same URLs (checklist: [docs/parity-anonymous.md](docs/parity-anonymous.md)).
Labels come from dspace-angular's own translations (`ng:` keys, generated by
`tools/angular-i18n.py` into `plugins/common/angular-messages.mjs`).
The submission form's labels, hints and "required" messages from the REST
form configuration are translated as in Angular, with the text itself as the
key: `"Journal or book": "Czasopismo lub książka"` in a catalogue or in the
site's `i18n/pl.json` (`iplweb-site`) gives the Polish label; without one the
REST text stays ([docs/status/subm.md](docs/status/subm.md)). With
dspace-iplweb's overrides in the catalogue the whole stock form is in Polish,
including the type and language lists.

| URL | |
|---|---|
| `/` (`/home`) | header and news texts (Site metadata `dspace.cms.home-header`, `dspace.cms.home-news`), search box, top communities with descriptions (5 per page, `tl.page`), recent submissions (`HOME_RECENT`) |
| `/search`, `/search/<configuration>` | `query`, `scope`, `sort`, `rpp` (1–100), `page`, `f.<filter>=<value>,<operator>`, `f.dateIssued.min/max`; Angular's `spc.*` parameters accepted; facets (open as configured, show more/collapse, value search), date range (Start/End lists of the years that have items in the scope), applied filters, reset, sort and page size, scope selector, RSS; for administrators Angular's "Export search results as CSV" (`metadata-export-search`) |
| `/browse/<index>` | value lists (author, subject) with `startsWith` and `value`; flat lists: title with `startsWith` and `sortDirection`, date with `from`/`to` (years: only the items of those years, from discovery's date filter; the year links with counts and the "from–to" lists offer only years that have items, see `plugins/common/years.mjs`; an old `startsWith=<year>` redirects to that year) and `sortDirection`; hierarchical (Angular's vocabulary tree view: checkboxes, nodes expanded in place, tree search; state in `f.<facet>`, `expand`, `more`, `q`, `qpage`, `qexpand`, see `plugins/browse/taxonomy.mjs`; unlike Angular only the nodes used by items and their ancestors, with item counts, and no menu entry while no node is used, see `plugins/browse/used.mjs`); all take `scope` |
| `/browse/map` | "Browse by Geolocation": the points of the geospatial facet on a map, each linking to a search for that point; `scope` ([Maps](#maps)) |
| `/community-list` | top communities with descriptions, sub-communities and collections |
| `/communities/<uuid>[/search]`, `/collections/<uuid>[/search]` | logo, permanent URI, texts; tabs: scoped search (default), `/subcoms-cols`, `/browse/<index>` |
| `/items/<uuid>`, `/entities/<type>/<uuid>` (+ `/full`) | the fields of Angular's item page for each entity type (plus, unlike Angular, the editors `dc.contributor.editor` of an edited volume as "Editors" / "Redakcja" under the authors, linking to the author index; result cards and related lists name them with "(ed.)" / "(red.)" when there are no authors), files, relations, versions, related-items search (`?tab=`); `citation_*` tags, Signposting, the COAR Notify inbox link (when on) |
| `/items/version/<id>` | the item of a version |
| `/iiif/mirador/index.html?manifest=…` | the Mirador IIIF viewer that item pages with `dspace.iiif.enabled` frame (Angular's address and parameters; after `make deps`) |
| `/handle/…`, `/id/handle/…`, `/id/uuid/<uuid>`, `/id/<prefix>/<suffix>` | redirect to the object, or "No item found for the identifier" (also with `HANDLE_INTERNAL_ONLY`, which hides handles everywhere else) |
| `/bitstreams/<uuid>/download`, `/bitstreams/<uuid>/content` | the file, streamed through this server (ranges, caching headers); a restricted file shows a page with "Request a copy" |
| `/bitstream/handle/<p>/<s>/<name>?sequence=N`, `/bitstream/<p>/<s>/<seq>/<name>` | DSpace 6 file URLs, redirected |
| `/items/<uuid>/request-a-copy` | request a copy of a restricted file (POST `/api/tools/itemrequests`) |
| `/statistics`, `/statistics/{items,communities,collections}/<uuid>`, `/statistics/entities/<type>/<uuid>` | usage reports, when the visitor may see them (`canViewUsageStatistics` on the Site, asked with the user's session); "Statistics" in the menu when allowed for the object on the page. Months, country names and numbers in the page's language (DSpace sends months in English and countries in its own locale, often without their code); countries also as a map drawn on the server in three views switched by tabs that need no script (Poland / Europe / World; the first chosen from the data, `STATISTICS_MAP_DEFAULT`): countries coloured by views, small ones as dots; Poland with its voivodeships coloured by the views of their cities and a dot per city, from the city coordinates of the statistics core (`STATISTICS_SOLR`; IP geolocation, approximate, said under the map). Shapes from Natural Earth (public domain) in two SVG files served by the site itself (93 KB and 14 KB); colours from the theme's primary colour, checked in light and dark mode; the tables stay as the accessible version. `/statistics`: the most viewed items linked, and only those an anonymous visitor can find (one Discovery search for their ids: no withdrawn, non-discoverable, private or deleted items); with `STATISTICS_SOLR` the map comes first, over the whole width, with the lists of the view shown below it, side by side (Poland: voivodeships and Polish cities; Europe: European countries and cities; World: all) and next to them the most viewed items with views from that view's countries (one more facet query); lists of 10, 25, 50 or all, Poland only or some countries left out (`?rows=`, `?only=PL`, `?without=CN`, `?view=pl`) |
| `/statistics/downloads`, `/statistics/downloads/items/<uuid>`, `/_plain/statistics-downloads?format=xlsx\|csv` | site administrators only (`administratorOf`; anonymous visitors to the login page): the downloads of each file in a period (dates from–to, by default this year), for the whole repository or one community or collection, optionally also files without downloads; a table (item, collection, file, format, downloads, total) in pages of 25, 50 or 100 rows ("1–50 of 155"; the backend gives every row, this server shows one page), columns of fixed width with long titles and names cut with an ellipsis (the whole text kept for screen readers and as a tooltip; on a phone the table scrolls sideways), and the same list, complete, as an XLSX or CSV file. An item links to its downloads over time: presets (last month, 3 months, half a year, a year, since the start, i.e. its first counted download, else its `dc.date.accessioned`) or dates of its own, a bar chart drawn on the server as SVG (by day up to 45 days, by week up to 200, by month up to 3 years, else by year; a summary for screen readers and the data as a table), its files in the period and its XLSX/CSV (the XLSX with a second sheet of the series); a small ↗ beside the title opens the item itself. DSpace's own reports give an item's downloads only since the start; these pages need the dspace-iplweb backend endpoint `GET /api/iplweb/statistics/downloads` (downloads of ORIGINAL files in the statistics core, without bots; `scope` a community, collection or item, `interval` for the series; it also writes the files, which this server streams with the user's token and never caches). Linked from the statistics pages for site administrators (with the community or collection preselected on theirs; an item's statistics link to its downloads over time) and from the admin sidebar (*Statistics → Repository statistics, File downloads*) |
| `/info/end-user-agreement`, `/info/privacy`, `/info/accessibility`, `/info/feedback`, `/info/coar-notify-support` | texts from Site metadata; `/info/accessibility` has the settings of the accessibility panel; feedback form when the site allows it; COAR Notify page with the LDN inbox when `coarNotifyEnabled` |
| `/info/cookies` | cookie settings (dspace-angular's Orejime dialog, footer "Cookie settings"): what the site stores, Google Analytics / Matomo on or off |
| `/sitemap*`, `/opensearch/*` | passed to the backend (sitemaps, RSS/Atom feeds) |
| `/robots.txt` | the standard rules (search, plain's own pages and statistics closed) with the backend sitemaps; the `robotsTxt` component, which `iplweb-site-texts` replaces by the administrators' text (`dspace.cms.robots`) |

### Metadata in two languages

A repository may keep a field in several languages, each value tagged
(`dc.title` "Monografie" `pl` and "Monographs" `en`). DSpace's REST API,
asked without `Accept-Language`, sends only the values in its default locale,
and an object's `name` is always its first `dc.title`. plain reads every
value instead (`projection=allLanguages` on items, communities,
collections, relationships, search results and browse lists) and chooses by
the interface language (`src/core/languages.mjs`):

- **communities and collections** are named by their `dc.title` in that
  language, else the untagged one, else the first: in the community list,
  breadcrumbs, headings and `<title>`, an item's "Collections", search
  results and the scope selector, the home page and portal blocks; their
  texts (description, news, copyright, short description) likewise. The
  community list is sorted by the names shown;
- an **item** keeps its original title (`dc.title`, also in `citation_title`)
  in both languages. `dc.title.alternative` is shown on the simple page as a
  field labelled by its language: "English title" / "Tytuł w języku
  angielskim" for a value tagged `en`, "Alternative title" when untagged;
- **other fields** of the simple item page (abstract, keywords, description,
  rights…) and the abstracts of result lists show the values in the
  interface language when the item has any, plus the untagged ones and
  vocabulary terms (values with `::`, e.g. a discipline
  "Dziedzina nauk społecznych::nauki o bezpieczeństwie" tagged `pl` stays on
  the English page); a field without values in that language shows them all;
- the **full record** ("Show full item record") and every edit, submission
  and workflow page show every value with its language.

The REST API and DSpace are not changed; the page cache already keeps the
languages apart. `test/metadata-languages.test.mjs`,
`test/e2e/metadata_languages.py` (against `test/e2e/languages-demo.mjs`).

Around every page (plugins/chrome): the system-wide alert, the Angular footer
(with the COAR Notify link when the backend has `ldn.enabled`).

Analytics (plugins/cookies): Google Analytics when the backend has
`google.analytics.key`, Matomo when it has `matomo.enabled = true`, both
loaded only after the visitor accepts them in the consent notice or in the
cookie settings (a dialog, or `/info/cookies` without JavaScript). As in
Angular, the notice asks on the first visit even when only the required
cookies exist.
Also as in Angular, the notice offers "Correlation ID": accepted, the
visitor's REST requests carry `X-CORRELATION-ID` (a random id kept in the
`CORRELATION-ID` session cookie) for the backend logs.
The choice is dspace-angular's (cookie `orejime-anonymous`, or
`orejime-<uuid>` plus the EPerson field `dspace.agreements.cookies` for
logged-in users). Download statistics are sent by the backend itself
(`google.analytics.api-secret`, Matomo's listener). The CSP sources they need
are added automatically ([docs/deployment.md](docs/deployment.md)).

### Licence list

Item editing has a **Licence** tab next to *Metadata*: one choice from a
list (radio buttons) sets `dc.rights` (the licence's name, e.g. `CC BY 4.0`)
and `dc.rights.uri` (its address) together, adding them when the item has
none and removing other values of the two; "no licence" removes both. The
same field replaces the two in a submission form that has both `dc.rights`
and `dc.rights.uri` (DSpace saves only fields of the form, so a form with one
of them keeps it as it is). The stored licence is recognised by its address
(`http`/`https`, `www.`, a trailing slash and the Creative Commons
`legalcode` and `deed.<lang>` pages count as the same address), else by its
name; anything else is shown as *Other: …* and left as it is while it stays
chosen. The raw values stay editable in the *Metadata* tab. The tab is not
shown when the list is empty. The built-in list:
CC BY, BY-SA, BY-NC, BY-NC-SA, BY-ND and BY-NC-ND 4.0, CC BY-NC-ND 3.0 PL,
CC0 1.0, "All rights reserved" (`http://rightsstatements.org/vocab/InC/1.0/`)
and "no licence". `LICENSES_FILE` names a JSON file with another list:

```json
[
  { "id": "cc-by-4.0", "name": "CC BY 4.0", "uri": "https://creativecommons.org/licenses/by/4.0/",
    "label": { "pl": "Uznanie autorstwa", "en": "Attribution" } },
  { "id": "in-copyright", "name": { "pl": "Wszelkie prawa zastrzeżone", "en": "All rights reserved" },
    "uri": "http://rightsstatements.org/vocab/InC/1.0/" }
]
```

`name` is what goes into `dc.rights`: one text, or one per language (then the
first of `LANGUAGES` is stored, and any of them is recognised); `uri` (an
http(s) address, may be left out) goes into `dc.rights.uri`; `label` (optional)
follows the name in the list, in the page's language; `id` (optional, from
the name) must be unique. A file that cannot be read or is not such a list
stops the start with the reason (`plugins/common/licenses.mjs`).

### Logged-in users

- `plugins/auth`: password login (header menu and `/login`), logout, the
  "forgotten password" and "register" requests; with dspace-iplweb's backend
  the two-factor login, which users turn on in the profile: authenticator app,
  security keys, recovery codes ([docs/authentication.md](docs/authentication.md#two-factor-login)).
- `plugins/account`: the profile with the researcher profile card, the pages
  behind the e-mail links (`/forgot/<token>`, `/register/<token>`), the end
  user agreement, impersonation, subscriptions.
- `plugins/mydspace`, `plugins/submission`, `plugins/workflow`: MyDSpace,
  the submission form, workflow tasks.
- `plugins/edit-item`, `edit-bitstream`, `edit-community`, `edit-collection`,
  `resource-policies`: every edit tab of dspace-angular; on a researcher
  profile item also "Claim" and the ORCID page (`/items/<uuid>/orcid`).
- `plugins/admin-all`: the whole admin sidebar (registries, access control,
  processes, batch import/export, curation, reports, notifications, LDN,
  site texts); `plugins/admin-menu` is the sidebar itself, `src/ui` the forms kit.

Logged-in pages are never cached, and their CSS/JS is a separate bundle that
anonymous pages never load. Details: [docs/authentication.md](docs/authentication.md);
compared with dspace-angular: [docs/parity-authenticated.md](docs/parity-authenticated.md);
writing such plugins: [docs/writing-authenticated-plugins.md](docs/writing-authenticated-plugins.md)
(example: `contrib/plugins/example-admin-page`).

## Writing plugins

A plugin is a module whose default export has a `setup(app)` function:

```js
// local/plugins/my-plugin/index.mjs   (PLUGINS=my-plugin)
import { html } from '../../../src/core/html.mjs';

export default {
  name: 'my-plugin',
  setup(app) {
    // a page: return { title, body } (or { redirect }, { status }, head, headers…)
    app.route('/hello/:name', async (ctx) => {
      const site = await ctx.api.get('/api/core/sites', ctx.shared); // REST, shared cache
      return { title: 'Hello', body: html`<h1>${ctx.t('hello')} ${ctx.params.name}</h1>` };
    });
    // content in a named place of the templates
    app.slot('item.sidebar', (ctx, data) => html`<p>Item ${data.item.uuid}</p>`);
    // replace or wrap a component (the previous definition is passed as `next`)
    app.component('itemCard', (ctx, item, next) => html`<div class="mine">${next(ctx, item)}</div>`);
    // texts, styles, browser scripts
    app.messages({ en: { hello: 'Hello' }, pl: { hello: 'Cześć' } });
    app.style(new URL('./my.css', import.meta.url));
    app.script(new URL('./my.js', import.meta.url));
    // a non-page endpoint
    app.endpoint('POST', '/_my/ping', (req, res, ctx) => res.writeHead(204).end());
    // entity types (from plugins/item): change what an item page shows
    app.entityType('Person', { side: [{ label: 'ng:person.page.orcid', fields: ['person.identifier.orcid'] }] });
  },
};
```

Put it in `local/plugins/<name>/` and add `<name>` to `PLUGINS`.
`contrib/plugins/example-banner` is a complete small example. Everything in
`plugins/` and `contrib/plugins/` is built the same way.

**`ctx`** (handlers, slots, components): `api` (REST client of the visitor; `get(path, { shared: ms })`,
writes: `post`/`put`/`patch`/`del`/`uriList`/`upload`), `shared` (options for the shared cache), `publicApi`, `user`, `readForm()`, `readMultipart()`,
`requireLogin()`, `requireFeature(…)`, `can(feature)`, `flash()`, `redirect()`,
`params`, `query` (URLSearchParams), `url`, `lang`, `t(key, vars)`, `c.<component>(…)`,
`slot(name, …)`, `fail(status)`, `config`, `app`, `req`.

**`html`** escapes interpolated values; nest `html` templates freely, use `raw()`
only for trusted HTML; HTML typed by people goes through `safeHtml()` (`plugins/common/sanitize.mjs`).

**Components** (core layout): `document`, `header`, `footer`, `errorPage`,
`breadcrumbs`, `pagination`, `thumbnail`, `itemCard`, `dsoCard`, `resultList`,
`metadataValue`, `field`, `searchForm`, `headerSearch`, `titleRow`; item plugin: `itemPage`, `itemFullPage`; search plugin: `typeBadge`.

**Shared helpers** for plugins: `plugins/common/rest.mjs` (anonymous POST with
CSRF, streaming proxy, `localContent`, `findByUuid`, `sendPage`),
`plugins/common/i18n.mjs` (`useAngularMessages(app)`), and the renderers
`searchView` (plugins/search, also `app.searchView`, `app.relatedSearch`) and
`browseView` (plugins/browse).

**Slots**: `head`, `body.start`, `header.nav`, `header.tools`, `page.top`, `user.menu`, `info.<slug>`, `footer`, `home.top`, `home.bottom`,
`item.actions`, `item.sidebar`, `item.main`, `item.after`, `item.full`, `community.actions`, `community.sidebar`,
`community.after`, `collection.actions`, `collection.sidebar`, `collection.after`; `news.actions` (iplweb-news);
`mydspace.new-submission`, `submission.header` (logged-in pages, see docs/writing-plugins.md).

**Hooks**: `item.loaded` (ctx, data) — after an item page's data is loaded;
`render.error` ({ error, status, ctx, req, url }) — unexpected page errors (500/503).

More (static files, page scripts, sanitizer, HTML editor, cache invalidation):
[docs/writing-plugins.md](docs/writing-plugins.md).

## Writing themes

A theme is a plugin loaded last. The simplest one only sets CSS custom
properties (`--bg`, `--surface`, `--text`, `--muted`, `--link`, `--primary`,
`--header-bg`, …, see `themes/plain/theme.css`) for light and dark.
`contrib/themes/forest` also wraps two components (a band under the header,
coloured item cards); `themes/dspace` replaces the logo, the language switch,
the list elements and the pagination and restyles the rest in CSS.

The footer stays at the bottom of the window on short pages: `<body>` is a
flex column at least as tall as the window (`100dvh`, `100vh` in older
browsers) and `<main>` takes the space left (`src/layout/layout.css`). A
theme that lays out `<body>` itself (a grid with a side header, say) should
keep that: let the row of `<main>` grow and keep the `min-height`.
The gap above the footer is `<main>`'s bottom padding (2.5rem, set on
`main.container` so that `.container`'s own padding cannot zero it); a theme
may change it but should leave at least 1rem, and must not pull the footer up
with a negative margin. `test/footer-gap.test.mjs` checks the stylesheets of
every theme and iplweb layout, `test/e2e/footer_gap.py` measures it in a browser.

The full item page (`/items/<id>/full`) is a table of field name, value and
language (`table.full-meta`, `plugins/item/item.css`): the field name stays on
one line and its column is as wide as the longest name, the value wraps
anywhere (long URLs), the language column is as narrow as its code; below
600px each row is stacked, the name above the value. A theme may widen the name
column (`themes/dspace` keeps DSpace's 37%) but must not let the name wrap on
a wide screen (`white-space`, `overflow-wrap`, `max-width`) or fix the table
layout. `test/full-record.test.mjs` checks the stylesheets of every theme and
iplweb layout, `test/e2e/full_record.py` measures it in a browser.

The simple item page shows the DOI, the URI and the publication's record in
BPP (`dc.identifier.bpp`, "Record in BPP", a link when it is an http(s)
address) in the wide column; long identifier links break only after "/" and
".". The cover in the narrow column is as wide as the column (never wider than
the image itself). `test/hierarchy.test.mjs`.

Authors on the item page link to the repository's author index. An author
whose value has an authority key from BPP (`bpp:<BPP author id>`, optionally
`|orcid:<ORCID iD>`; or only `orcid:<ORCID iD>`), as a repository fed from BPP
stores it, also gets a small "in BPP" link to the author's page in BPP
(`<BPP_URL>/bpp/autor/<id>/`, only when `BPP_URL` is set) and the ORCID iD
icon linking to `https://orcid.org/<iD>`. Both are ordinary links (no new
window) with labels for screen readers ("Kowalski, Jan in BPP", "ORCID iD:
…"). Any other key (a Person entity, another authority) adds nothing. The
icon keeps ORCID's green; a dark green ring gives it 3:1 on light pages.
`test/author-links.test.mjs`.

Values a hierarchical vocabulary stored with their path (DSpace's
`hierarchy.store`, e.g. a discipline in `dc.subject`:
`Dziedzina nauk inżynieryjno-technicznych::inżynieria bezpieczeństwa`) are
shown as their last segment with the whole path as the tooltip: on the item
page, in the full record, in search filters and their chips, in value browse
lists, in the quick search, in `citation_keywords` and in exported citations.
Links and filters keep the stored value, so searching finds the items. Any
value with `::` between non-empty segments of text counts, of any field
(`src/core/hierarchy.mjs`). `test/hierarchy.test.mjs`.

Every state of the header's controls must read: the iplweb theme's hover
colours of header links are in `:where()`, so a site's own CSS for a header
control (the login menu painted as a button) keeps its colours under the
mouse; focus rings are solid colours checked for 3:1 against the header, its
menus, the page and the portal's bars; the contrast pairs include them and
the button states. `test/header-states.test.mjs` checks the stylesheets of
every iplweb layout, `test/e2e/header_states.py` hovers, focuses and presses
every control of the header and the utility bar in a browser, light and dark.

Dark mode follows the system; the switch in the header stores the choice in
`localStorage` and a tiny head script (`app.headScript`) applies it before the first paint, so
the same cached HTML serves every visitor. More: [docs/writing-plugins.md](docs/writing-plugins.md#themes).

## Performance notes

- Each page asks REST only for what it shows (item page: 4 requests, search:
  1 + one per facet, all in parallel; for browsers running JavaScript the
  search page needs only the results request, its filters come right after
  as small fragments, one request each: [docs/live-search.md](docs/live-search.md)).
  Data that is the same for everybody is kept in memory for `SHARED_TTL_MS`.
- Related entities (relation lists on Person, OrgUnit, … pages) come from the
  item's `relation.*` metadata and are fetched with **one** search request
  (`search.resourceid:(…)`), not one request per related item.
- Rendered pages are cached per language and URL (LRU, stale-while-revalidate,
  concurrent misses render once); compressed bodies (brotli, gzip) are kept
  with them; ETags give 304 answers.
- CSS (~10 KB) is inlined; JavaScript is one small deferred file and a few
  lines in the head (`app.headScript`), both with immutable hashed URLs; no
  inline scripts. No web fonts.
- For several CPU cores use `WORKERS` (cluster mode of `plugins/ops/serve.mjs`,
  [docs/deployment.md](docs/deployment.md#cluster-mode)): logged-in sessions
  and cache invalidation work across the workers.

## bench/parity

The first prototype: the item and home pages built with **exactly** the REST
requests dspace-angular 10.1 makes when it renders them (41 and 28), to
measure the cost of the frontend separately from the cost of the API.
`node bench/parity/server.mjs` (see the file header). Kept unchanged so the
measurements can be repeated.

## Tests

```bash
make deps                                  # once: dependencies of plugins that have them
make test                                  # unit tests
REST=http://localhost:8080/server make test # plus smoke tests of every page type and
                                           # the anonymous features (test/anonymous.test.mjs)
```

## License

BSD 3-Clause, the same as dspace-angular. See [LICENSE](LICENSE).
