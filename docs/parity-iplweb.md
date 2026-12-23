# Parity with dspace-iplweb: what it adds to the Angular UI

[dspace-iplweb](https://github.com/iplweb/dspace-iplweb) is a DSpace 10.1
distribution: the upstream `dspace-angular` tag plus overlay files, build-time
text patches and a few backend additions. This page lists **every** addition
that a visitor, a logged-in user or an administrator sees in the UI, where it
lives in dspace-iplweb, what data it reads and writes, and how it maps onto
dspace-plain-frontend's plugin and theme API. It ends with a split into work
packages for parallel agents.

**Status (written as a plan, now implemented).** The work packages WP0–WP5
below are done: the features live in `contrib/plugins/iplweb-*` and
`contrib/themes/iplweb`, the shared prerequisites in `src/core`,
`src/layout` and `plugins/common`. What was built and how it differs from
dspace-iplweb is in [status/](status/): [wp0.md](status/wp0.md) (WP0),
[look.md](status/look.md) (WP1), [acts.md](status/acts.md) (WP2),
[qs.md](status/qs.md) (WP3), [cms.md](status/cms.md) (WP4),
[ops.md](status/ops.md) (WP5). The plan text is kept; where a "not yet"
statement no longer holds, a note says what exists. Not done: X1 (stack
integration) and X2 (session hand-over), which are not plugin work. Plugins
are enabled by directory name: `PLUGINS=iplweb-quick-search,iplweb-share,…`,
`THEME=iplweb`.

Inventory taken from dspace-iplweb `main` at `22148c0` (stack 0.1.0,
DSpace 10.1). Effort: **S** a day or less, **M** a few days, **L** a week or
more. "Write foundation" means the logged-in, CSRF-safe write path in
`src/core` (sessions, `ctx.user`, DSpace PATCH/POST with the user's token;
documented in [writing-authenticated-plugins.md](writing-authenticated-plugins.md)).

Paths below are relative to the dspace-iplweb repository; `FE` =
`images/frontend`, `OV` = `images/frontend/overlay/src/app`, `BE` =
`images/backend`.

## How dspace-iplweb is put together (frontend)

`FE/Dockerfile` builds dspace-angular `dspace-10.1` in this order — each step
is one feature or a group of them:

| Step | Files | What it does |
|---|---|---|
| upstream patches | `FE/patches/6365-retry-on-429.patch` | retry REST reads after HTTP 429 (feature O3) |
| overlay | `FE/overlay/` → `/app/` | all new Angular code (`OV/appearance`, `OV/iplweb-*`, `OV/admin/admin-edit-*`, `OV/footer`, `OV/info/*`, `OV/shared/iplweb-html-editor`, `src/appearance-server/`) |
| extra npm packages | — | TipTap 3.35.1 (HTML editor), citation-js 0.9.0 (+ csl, bibtex, ris plugins), `@sentry/angular` 10.78.0 |
| translations | `FE/i18n/{pl,en}.overrides.json5`, `merge-i18n.js` | ~640 Polish and ~60 English fixes of upstream strings (O4) |
| site content | `FE/site/patch-templates.js`, `extract-defaults.js`, runtime `apply-site.js` | privacy / end-user-agreement texts from `site/`, branding, CSS, languages (C4) |
| settings | `FE/settings/patch-settings.js` | `search.pageSize` (S2) |
| appearance | `FE/appearance/build.js`, `post-build.js`, `package.json` (fonts, CodeMirror 6) | designer, theme renderer, light/dark switch, menu/sidebar fixes (A1–A6) |
| news | `FE/news/build.js` | routes `/news`, `/admin/news`, home block, `homePage.news.pageSize` (C1, C2) |
| share | `FE/share/build.js` | Share button before `ds-dso-edit-menu` (I1) |
| quick search | `FE/quick-search/build.js` | header magnifier + `/` dialog (S1) |
| follow | `FE/follow/build.js` | Follow button, RSS icon switch, feed `<link>`s in SSR (I3) |
| citation | `FE/citation/build.js`, `FE/citation/assets/` (8 CSL styles, `locales-pl-PL.xml`) | Cite button and dialog (I2) |
| error reporting | `FE/error-reporting/` (`build.js`, `settings.js`, `ssr/instrument.ts`, `ssr/send-test.ts`) | Sentry/GlitchTip for browser and SSR (O1) |
| entrypoint | `FE/entrypoint.sh` | derives `DSPACE_REST_*` from `DSPACE_PUBLIC_URL`, runs `apply-site.js`, PM2 with `UI_INSTANCES` and the Sentry preload |

Every feature directory under `FE/` (appearance, citation, error-reporting,
follow, news, quick-search, share) has its own `i18n/{en,pl}.json5` and a
`test/*.test.ts` unit-test suite of the framework-free model file
(`*.model.ts`) — those model files are the most reusable part for porting.

Backend parts the UI depends on (`BE/`, already in the dspace-iplweb backend
image; nothing to build for plain):

- `BE/overlay/dspace/config/registries/iplweb-cms-types.xml`: Site metadata
  fields `dspace.cms.privacy-statement`, `deposit-license`, `footer-bottom`,
  `seeded`, `theme`, `theme-history`, `news` (upstream already has
  `dspace.cms.home-header`, `home-news`, `footer` and `dc.rights`).
- `SeedSiteTexts.java` + `BE/seed-site-texts.sh`: copies initial privacy / EUA
  / licence texts from `site/` into Site metadata once per language.
- `SiteLicenseServiceImpl.java`: the deposit licence is read from
  `dspace.cms.deposit-license`.
- Sentry appender, request filter and scrubber (backend error reporting).
- Patches: `12987-oai-bitstream-url-type`, `13130-doi-lookup-memory-leak`,
  `13469-authn-login-auth-cookie` (`rest.authn.login.allow-auth-cookie`: a
  login with `setCookie=true` also returns the token in `Authorization-cookie`
  — written precisely so that **a separate front end on another host can hand
  its session over to the Angular UI**; see X2).

No custom REST endpoint and no Solr change exists: every UI feature uses the
standard DSpace REST API plus Site / group metadata.

## Branches not on `main`

| Branch | State | Angular features |
|---|---|---|
| `demo-combo` (worktree `dspace-iplweb-demo-combo`) | fully merged into `main` (last: error reporting) | none beyond `main` |
| `authn-login-cookie` (worktree `dspace-iplweb-authn-login-cookie`) | fully merged into `main` | none (backend patch 13469 only) |
| `cris-prototyp` | 2 commits ahead, separate `cris-prototyp/` directory | none in the Angular UI: a DSpace-CRIS 9.2 prototype (PBN disciplines vocabulary `dyscypliny2022.xml`, `pbn-types.xml` registry, CRIS layout spreadsheet, `submission-forms.xml`, import scripts from BPP). Not a port target; would only matter if plain ever renders CRIS layouts. |
| `origin/docs-site` | 3 doc commits | none (MCP docs, README wording) |

Both worktrees are clean.

## Feature inventory

### A. Appearance, themes, presets

#### A1. Published theme renderer (runtime appearance) — L

- **Sees:** everyone. The site in the published look (colours, fonts, header
  variant, home layout, results layout, item layout, footer variant, width,
  radius, density, shadows), server-rendered, no flash. `?appearance=safe`
  switches the theme off for that tab, `?appearance=on` back.
- **Where:** `OV/appearance/appearance.service.ts`, `appearance.providers.ts`,
  `css-variables.ts`; engine (pure TypeScript, no Angular):
  `OV/appearance/engine/theme.model.ts` (schema), `validate.ts`,
  `color.ts` (WCAG contrast, shades), `palette.ts` (derived opposite mode),
  `render.ts` (CSS variables + `contrastPairs()`), `layouts.ts` (variant CSS
  fragments), `fonts.ts`, `sanitize.ts` (custom CSS), `schemes.ts` (13
  layouts, 16 palettes, 16 font sets, `QUICK_PICKS`), `presets.ts`, `admin.ts`.
  Seed: `src/appearance-server/register.ts` reads `site/appearance/theme.json`
  (`APPEARANCE_SEED_FILE`). Fonts: `FE/appearance/build.js` copies Latin +
  Latin-Ext OFL fonts to `assets/appearance/fonts/<id>.css`. Docs:
  `docs/appearance.md`.
- **Data:** `dspace.cms.theme` on the Site (one JSON value, `version: 1`),
  read from `/api/core/sites` (already loaded on every page). Seed file while
  empty.
- **Plain mapping:** a theme module **`contrib/themes/iplweb/`** (a theme is a plugin
  loaded last) that reads `dspace.cms.theme` from the shared Site object,
  validates and renders it. Port `validate`, `color`, `palette`, `fonts`,
  `sanitize`, `schemes` (palettes and font sets only) by stripping types —
  they have no Angular imports. **`render.ts` and `layouts.ts` cannot be
  reused as is**: they target Bootstrap 5 / dspace-angular markup
  (`--bs-*`, `--ds-*`, `#main-site-header`, `ds-object-list`); plain needs its
  own mapping onto its variables (`--bg`, `--surface`, `--text`, `--muted`,
  `--link`, `--primary`, `--header-bg`, … in `themes/plain/theme.css`) and
  its own variant CSS for its markup, scoped by `data-ap-*` attributes on
  `<html>` (the `document` component can be wrapped to add them). Keep the
  unit-test idea: every layout × palette validates and passes contrast in both
  modes. Fonts need static file serving (see prerequisites). Light/dark: keep
  plain's cache-friendly approach (head script + `localStorage`, one cached
  HTML for all) rather than iplweb's `dsColorScheme` cookie; map
  `scheme.default`/`scheme.toggle` onto the `colorScheme` behaviour. The Site
  object is in the shared REST cache (`SHARED_TTL_MS`) and pages in the page
  cache, so a publish must purge both (A2).
- **Depends on:** prerequisites P2 (assets), P4 (cache purge, for A2).
  Anonymous only — no write foundation.
- **Done:** `THEME=iplweb`. Seed file `APPEARANCE_SEED_FILE` (default
  `<SITE_DIR>/appearance/theme.json`), used while nothing is published.

#### A2. Appearance designer (admin) — L

- **Sees:** site administrators: *Administration → Appearance*
  (`/admin/appearance`), full-screen wizard with an iframe live preview
  (desktop / 820 px / 390 px, light/dark), steps: ready-made sets, page layout
  (13 layouts with SVG wireframes), colour scheme (16 palettes, single colours
  with "derive", light/dark defaults, contrast warnings), fonts, admin panel,
  custom CSS (CodeMirror 6 editor, live), imitate a site, history / import /
  export; draft in `localStorage` with undo/redo; Publish (with note) /
  Discard.
- **Where:** `OV/appearance/designer/appearance-designer.component.*`
  (1000+ lines), `appearance-store.service.ts`, `css-editor.component.ts`,
  `OV/appearance/appearance.menu.ts`; route and menu patched by
  `FE/appearance/build.js`; CodeMirror bundle `FE/appearance/codemirror-entry.js`.
- **Data:** writes `dspace.cms.theme` (PATCH `/api/core/sites/<uuid>`,
  JSON Patch remove + add) and `dspace.cms.theme-history` (up to 20 entries)
  on the **Administrator group** (found via
  `GET /api/eperson/groups/search/byMetadata?query=Administrator`, PATCH
  `/api/eperson/groups/<uuid>`), because group metadata is admin-only while
  Site metadata is public. Preview: draft posted to a same-origin iframe
  (`postMessage`).
- **Plain mapping:** plugin **`contrib/plugins/iplweb-appearance-designer/`**:
  admin route `/admin/appearance`, preview by rendering any plain page with a
  draft theme (e.g. `?_ap_draft=<id>` resolved from a server-side draft store
  in the admin's session, so no `postMessage` engine in the browser is
  needed), Publish = Site PATCH + group PATCH + purge of the page cache and
  the shared Site entry. The wizard is inherently interactive: either a
  progressive form (works without JS, each step a POST that re-renders the
  preview) or a small dedicated script — the one place where more than the
  ~1 KB of JS is justified, loaded only on that admin page. CodeMirror can be
  replaced by a `<textarea>` at first.
- **Depends on:** A1 (engine, renderer), A4, **write foundation**,
  admin detection (`administratorOf` feature on the Site), P4.
- **Done:** the `iplweb` theme sets the designer up itself (code in
  `contrib/plugins/iplweb-appearance-designer/`); `APPEARANCE_DESIGNER=0`
  turns it off.

#### A3. Imitate another site — M

- **Sees:** admins, a step in the designer: enter a URL, get a proposed theme
  (colours by role, fonts mapped to bundled ones, radius, header alignment,
  dark/light).
- **Where:** `src/appearance-server/register.ts` (`POST /appearance-api/imitate`),
  `ssrf.ts` (SSRF-safe fetch: DNS check against private ranges with
  `net.BlockList`, connect to checked IP, manual redirects ×3, 8 s, size
  limits), `extract.ts` (CSS/HTML colour and font extraction). Already **plain
  Node**, no Angular.
- **Data:** checks admin via `/api/authz/authorizations/search/object`
  feature `administratorOf` with the caller's token; custom header + per-IP
  rate limit.
- **Plain mapping:** endpoint inside `contrib/plugins/iplweb-appearance-designer/`
  (`app.endpoint('POST', '/_iplweb/appearance/imitate', …)`); port `ssrf.ts`
  and `extract.ts` almost verbatim; admin check from the plain session instead
  of the Angular cookie.
- **Depends on:** A2, write foundation (session/admin check).

#### A4. Light and dark mode — S (mostly done)

- **Sees:** everyone: sun/moon switch in the header, choice remembered,
  system setting followed until chosen; theme decides default and whether the
  switch is shown.
- **Where:** `OV/appearance/mode-toggle.component.ts`, palette derivation in
  `engine/palette.ts`, inline `<script id="ap-scheme">`.
- **Plain mapping:** plain already has it (`COLOR_SCHEME`, `data-scheme`,
  `src/layout/client.js`). Remaining: in `contrib/themes/iplweb`, emit both palettes
  (derived opposite + `scheme.alternate`) and honour `scheme.toggle`
  (hide the button) / `scheme.default` (forced mode). Part of A1.

#### A5. Ready-made sets, 13 layouts, 16 palettes, self-hosted fonts — part of A1/A2

- 16 presets (`dspace`, `university`, `gallery`, `minimal`, `archive`,
  `modern`, `library`, `night`, `journal`, `heritage`, `brutalist`, `nordic`,
  `accessible` (AAA), `lab`, `avantgarde`, `editorial`), 13 layouts
  (`classic` … `clear`), 16 font sets; all WCAG AA in both modes (tested).
- **Plain mapping:** palettes and font sets port 1:1 (data in `schemes.ts`);
  each layout must be re-expressed for plain's markup (header variants
  classic/centered/compact/side/bottom/overlay, home banner variants and
  section order, results list/compact/cards/gallery with columns and filter
  position, item classic/hero/wide/reading/reversed, footer variants). The
  `banner` variants need C4 branding (now `iplweb-site`: `branding/banner.*`
  in `SITE_DIR`). Count it inside A1 (renderer) and A2 (designer UI).

#### A6. Angular-specific look fixes — n/a

Admin sidebar colours (`engine/admin.ts`, `admin.sidebar` in the theme),
`routerLinkActive="ap-current"` on menu links, header drop-down placements,
browse value-index layout, narrow-screen fixes (`css-variables.ts`),
statistics tables readable in dark mode, the dspace theme's Google Fonts
import replaced (`post-build.js`). These patch Angular/Bootstrap behaviour;
plain has its own markup. Carry over only the **rules** as acceptance checks
for A1: no layout wider than the window at 375/768 px, current page marked in
the menu (`aria-current="page"`), statistics and browse lists readable in
dark mode, no third-party font requests. The theme's `admin` group applies to
plain's admin sidebar (`plugins/admin-menu`).

### S. Search

#### S1. Quick search dialog — M

- **Sees:** everyone. `/` (outside text fields) or the header magnifier
  opens a dialog; from 2 characters (200 ms debounce) grouped results: Items,
  Authors (Person entities, then author-name facet values), Communities &
  collections, Subjects; "Show all results for …" → `/search?query=…`;
  last 5 searches in `localStorage`; full keyboard (↑↓, Tab between groups,
  Enter, Esc), combobox ARIA; full-screen on phones. Replaces the upstream
  sliding header search.
- **Where:** `OV/iplweb-quick-search/quick-search.model.ts` (framework-free:
  query building, parsing, highlighting, keyboard, recent searches),
  `quick-search.service.ts`, `quick-search-trigger.component.ts`,
  `quick-search-dialog.component.*`; wiring `FE/quick-search/build.js`; docs
  `docs/quick-search.md`.
- **Data:** five parallel REST calls per query:
  `discover/search/objects?query=Q&dsoType=ITEM&f.entityType=Person,notequals`,
  same with `Person,equals`, `discover/facets/author?prefix=`,
  `discover/search/objects?dsoType=COMMUNITY&dsoType=COLLECTION`,
  `discover/facets/subject?prefix=`. `Q` = typed text without Solr syntax,
  last word also as prefix. Falls back without `entityType` on 400/422.
  Settings `search.quickSearch.enabled` (`DSPACE_SEARCH_QUICKSEARCH_ENABLED`,
  default true), `search.quickSearch.resultsPerGroup`
  (`DSPACE_SEARCH_QUICKSEARCH_RESULTSPERGROUP`, 10, 1–50).
- **Plain mapping:** plugin **`contrib/plugins/iplweb-quick-search/`**: a JSON or
  HTML-fragment endpoint `GET /_iplweb/quick-search?q=…` that runs the five
  calls server-side (with the visitor's token when logged in, else shared
  cache), so the browser script stays small and never talks to REST
  directly; a browser script (dialog, keyboard, debounce, `AbortController`)
  added with `app.script`. Without JS the header form keeps submitting to
  `/search` — already the case. Port `quick-search.model.ts` (query building,
  grouping, highlighting) to the server side.
- **Settings (plain):** `QUICK_SEARCH` (`0` = off: the plain header form
  only), `QUICK_SEARCH_PER_GROUP` (10, 1–50), `QUICK_SEARCH_CACHE_MS`
  (30000, answers for anonymous visitors), `QUICK_SEARCH_CACHE_MAX` (500
  queries); or `quickSearch` in the config
  (`contrib/plugins/iplweb-quick-search/model.mjs`).
- **Done (plain), beyond dspace-iplweb:** not a dialog but a dropdown under
  every site search field, each with its own list: the header field (in the
  dspace theme the magnifier, which opens into a field on focus), the home
  page box, the search page and community / collection search tabs. The
  server marks the fields with `data-quick-search` (`="page"` for the search
  page's own field, `data-quick-search-scope` for a fixed scope); `qs.js`
  attaches to them by delegated `focusin`. A scoped form (hidden `scope`,
  the search page's scope selector, a community tab) sends
  `&scope=<uuid>` to the endpoint, which adds `scope=` to all five discovery
  requests (search/objects and the facets both take it) and to the "Show all
  results" and author / subject links. "Show all results" (and Enter with
  nothing selected) sends the field's own form, so its scope, filters and
  target stay and its `submit` event bubbles to page scripts. `/` focuses the
  search page's field when there is one, else the header field (hidden by
  iplweb-portal `nav.search` false: `search-toggle.js` opens it in a panel
  under the header, or the phone menu below 768 px); Esc closes
  the list, a second Esc goes back where `/` came from or leaves the field.
  The search page's query (the value the page came with) does not open the
  list by itself.
- **Depends on:** P1 (a `headerSearch` component or slot to put the
  magnifier/trigger into the header). Anonymous; no write foundation.

#### S2. Search page size setting — done

`search.pageSize` (`DSPACE_SEARCH_PAGESIZE`, `FE/settings/patch-settings.js`):
plain has `PAGE_SIZE` (`pageSize` in `plain.config.mjs`, default 10, 1–100;
search and browse pages).

#### S3. Home page counts — S

`homePage.recentSubmissions.pageSize` (upstream) and
`homePage.news.pageSize` (C1) in the configurator. Plain has `HOME_RECENT`
(`homeRecent` in `plain.config.mjs`, default 5, 0–100, 0 hides the section).
News count belongs to C1 (`HOME_NEWS`).

#### S4. Abstracts in result lists — plain only

Not in dspace-iplweb's Angular frontend. `HIDE_RESULT_ABSTRACTS`
(`results.hideAbstracts` in `plain.config.mjs`; passed by dspace-iplweb's
docker-compose.yml): `off` (default), `collections` (no abstract in the result
cards of community and collection pages) or `all` (none in any result list).
Item pages keep the abstract (`src/core/result-abstracts.mjs`).

#### S5. Default order of community and collection pages — plain only

Not in dspace-iplweb's Angular frontend (dspace-angular 10.1 always lists
them by date added, `dc.date.accessioned,DESC`). `COLLECTION_SORT`
(`results.collectionSort` in `plain.config.mjs`; passed by dspace-iplweb's
docker-compose.yml): one of the discovery configuration's sort options, e.g.
`dc.date.issued,DESC` (publication date, newest first). An explicit `?sort=`
wins; a value that is not a sort option of the configuration falls back to
the date added (`plugins/communities/sort.mjs`).

### I. Item, community and collection actions

All three sit in the title row of the object page, in front of DSpace's edit
menu. Plain has the slots `item.actions`, `community.actions` and
`collection.actions` there (P1, component `titleRow`).

#### I1. Share button — S

- **Sees:** everyone, on item (simple and full), collection, community and
  news pages. Web Share API (`navigator.share`) where available; otherwise a
  menu: Copy link ("Link copied", live region) and Send by e-mail (`mailto:`
  with title as subject); if copying is impossible, the address preselected in
  a field. No third-party script (replaces AddToAny).
- **Where:** `OV/iplweb-share/share.model.ts` (address choice, fallbacks),
  `share-button.component.*`; `FE/share/build.js`; `docs/share.md`.
- **Data:** shared address = `dc.identifier.uri` value that ends with the
  object's handle and is on `hdl.handle.net` or this site's host, else the
  page URL without query/fragment. Setting `shareButton.enabled`
  (`DSPACE_SHAREBUTTON_ENABLED`, default true). Plain only: with
  `HANDLE_INTERNAL_ONLY=1` the DOI address (`https://doi.org/…`), else the
  page URL (no handle; README, "Configuration").
- **Plain mapping:** plugin **`contrib/plugins/iplweb-share/`**: server renders a
  `<details>` menu with a `mailto:` link and a read-only input with the URL
  (works without JS); a tiny script upgrades it to `navigator.share` / Clipboard
  API. Port the address rule from `share.model.ts`.
- **Settings (plain):** `DSPACE_SHAREBUTTON_ENABLED=false` hides the button
  (default on), the same name as dspace-iplweb.
- **Depends on:** P1 (title-row slots); C1 for the news-page button (C1 can
  call the same component).

#### I2. Cite (citation export) — M

- **Sees:** everyone, on item pages of publications, datasets and untyped
  items (not Person/OrgUnit/Project/Journal…): a dialog with a format menu
  (APA 7, MLA 9, Chicago author-date, Harvard Cite Them Right, IEEE,
  Vancouver/NLM, ISO 690 author-date, ISO 690 numeric, BibTeX, RIS,
  CSL-JSON), formatted preview, Copy (HTML + plain text), Download
  (`.txt`/`.bib`/`.ris`/`.json`); last format remembered
  (`localStorage` `dsIplwebCitationStyle`); terms in Polish with the Polish
  UI (bundled `locales-pl-PL.xml`); missing title/authors/date reported.
- **Where:** `OV/iplweb-citation/citation.model.ts` (metadata → CSL-JSON
  mapping, type detection from `dc.type`/COAR/Polish names, settings),
  `citation-render.ts`, `citation-button.component.*`,
  `citation-dialog.component.*`; styles in `FE/citation/assets/styles/`
  (CC BY-SA 3.0); `FE/citation/build.js`; `docs/citation.md` (full field
  mapping table).
- **Data:** only the item's metadata (already loaded by the item page).
  Settings `citationExport.enabled`, `citationExport.defaultStyle` (`apa`),
  `citationExport.styles` (`DSPACE_CITATIONEXPORT_*`). citation-js formats in
  the browser (lazy chunk ~145 kB gz).
- **Plain mapping:** plugin **`contrib/plugins/iplweb-citation/`**. Better fit for
  plain: format **on the server** — route
  `/items/<uuid>/cite?style=apa` (HTML page / `<details>` panel, works without
  JS) and `/items/<uuid>/cite.<ext>?style=…` (download). BibTeX, RIS and
  CSL-JSON can be written without dependencies; CSL styles need citeproc
  (citation-js or citeproc-js) — the first runtime dependency of plain, so
  keep it inside the plugin (own `package.json`, loaded with dynamic
  `import()` only when the plugin is enabled) and copy the CSL assets. Copy
  button = small script. Port `citation.model.ts` (pure mapping) and its tests.
- **Depends on:** P1; decision on plugin-local npm dependencies (see Open
  questions).
- **Done:** formatted on the server with citation-js 0.9.0 from the plugin's
  own `package.json` (`make deps`); without it only CSL-JSON works.
  Settings: `DSPACE_CITATIONEXPORT_ENABLED`, `DSPACE_CITATIONEXPORT_STYLES`,
  `DSPACE_CITATIONEXPORT_DEFAULTSTYLE` (dspace-iplweb's names), or
  `citationExport` in the config.

#### I3. Follow: e-mail notifications and RSS — S (RSS) + M (subscriptions)

- **Sees:** on community and collection pages a Follow menu:
  - *RSS feed*: copy the feed address (newest items of this scope), fallback
    field; everyone;
  - *E-mail notifications*: logged in → DSpace's subscription dialog
    (daily / weekly / monthly), or "Change notifications" when subscribed;
    anonymous → explanation + Log in (returns to the page); admins → reminder
    that mail and the `dspace_subscription_*` Cronicle jobs must work.
  - Upstream's orange RSS icon hidden by default (`follow.rssIcon: false`);
    feed autodiscovery `<link rel="alternate">` (RSS + Atom) rendered by the
    server on community/collection pages.
- **Where:** `OV/iplweb-follow/follow.model.ts`, `follow-button.component.*`
  (uses upstream `SubscriptionsDataService` and `SubscriptionModalComponent`);
  `FE/follow/build.js`; `docs/follow.md`.
- **Data:** `GET /api/config/properties/websvc.opensearch.enable` and
  `websvc.opensearch.svccontext`; feed
  `/server/opensearch/search?format=rss|atom&scope=<uuid>&sort=dc.date.accessioned&sort_direction=DESC&query=*`;
  authorization feature `canSubscribeDso`; subscriptions REST
  (`/api/core/subscriptions`, `search/findByEPersonAndDso`, create/update/delete
  with `subscriptionType=content` and `frequency` D/W/M parameters, as
  dspace-angular's `SubscriptionsDataService`). Settings `follow.enabled`,
  `follow.rssIcon` (`DSPACE_FOLLOW_*`).
- **Plain mapping:** plugin **`contrib/plugins/iplweb-follow/`**. RSS part:
  anonymous, `<details>` menu with the feed URL and copy script, plus
  `head`-slot autodiscovery links on community/collection pages (plain's
  search page already emits its Atom link and an RSS link; decide whether to
  hide that link like `rssIcon: false`). Subscriptions part: a form posting to
  a plugin endpoint that creates/updates the subscription with the user's
  token — this is the "Subscriptions" row of `parity-authenticated.md`.
- **Depends on:** P1; write foundation for the e-mail part.
- **Settings (plain):** `DSPACE_FOLLOW_ENABLED=false` hides the Follow menu
  (the feed links stay); `DSPACE_FOLLOW_RSSICON=true` shows the "RSS" link of
  search results again (off by default, as `follow.rssIcon`).

### C. News, CMS texts, site content

#### C1. News — public pages — M

- **Sees:** everyone. Home page block (latest for the UI language, pinned
  first, date, title, excerpt, Read more, link to all; absent when empty),
  `/news` (pinned first, then newest, 10 per page, `?page=`),
  `/news/<slug>` with own `<title>`, meta description, OpenGraph
  (`og:title`, `og:description`, `og:type=article`, `og:url`,
  `article:published_time`, `og:image` from the first image), 404 for unknown
  or hidden (hidden visible to admins with a notice); Share button on the item.
- **Where:** `OV/iplweb-news/news.model.ts` (parse, validate, order,
  excerpt, `sanitizeNewsHtml` allow-list sanitizer), `news.service.ts`,
  `news-home.component.*`, `news-list.component.*`, `news-item.component.*`,
  `news-entry.component.*`, `news-head.service.ts`, `news-routes.ts`,
  `news-page.scss`; `FE/news/build.js`; `docs/news.md`.
- **Data:** repeatable Site fields `dspace.cms.news` (items visitors may see)
  and `dspace.cms.news-hidden` (hidden items; dspace-iplweb returns it to site
  administrators only, `metadata.hide`), each value a JSON object
  `{id,title,date,html,lang,pinned,hidden,slug}` (no metadata language).
  Setting `homePage.news.pageSize` (`DSPACE_HOMEPAGE_NEWS_PAGESIZE`, 5; 0
  hides the block). With a published theme the home block is a section in
  `home.order` (A1).
- **Plain mapping:** plugin **`contrib/plugins/iplweb-news/`**: routes `/news`,
  `/news/:slug`, `home.top` slot for the block, `head` for OG tags. Port
  `news.model.ts` including the sanitizer (also needed by C3 — put it in P3).
- **Depends on:** P3 (sanitizer); I1 optional. Anonymous.
- **Settings (plain):** `HOME_NEWS` (or dspace-iplweb's
  `DSPACE_HOMEPAGE_NEWS_PAGESIZE`): items in the home block, default 5, 0
  hides it.

#### C2. News — admin editor — M

- **Sees:** admins: *Administration → News* (`/admin/news`): list (also
  hidden), pin/unpin, hide/show, delete (confirm), each action saved at once;
  edit form: title (≤200), date, language (all or one UI language), slug
  (generated, regenerable), pinned, hidden, text in the visual editor or HTML
  source (≤20 000 chars); limits 100 items / ~200 000 chars total; invalid
  stored values left untouched and counted.
- **Where:** `OV/iplweb-news/admin/news-admin.component.*`,
  `OV/iplweb-news/news.menu.ts`; editor
  `OV/shared/iplweb-html-editor/html-editor.component.*` (TipTap).
- **Data:** PATCH `/api/core/sites/<uuid>` on `dspace.cms.news` and
  `dspace.cms.news-hidden` (one request; hiding or showing moves an item
  between them, a hidden item is never written to the public field),
  changing only the value being saved after reloading the Site.
- **Plain mapping:** in **`contrib/plugins/iplweb-news/`** (admin routes
  `/admin/news`, `/admin/news/<id>`), forms that work without JS; HTML editor
  shared with C3 (see P5). Purge page cache + shared Site after save.
- **Plain extra:** "Not listed" flag, JSON key `"unlisted": true` (optional,
  written only when true): the item keeps its `/news/<slug>` page but is left
  out of the home block and `/news` (info pages linked from the menu or the
  footer); badge, quick action and editor checkbox in `/admin/news`. Unknown
  keys of a stored item are kept on save. dspace-iplweb's Angular UI does not
  know the key (see docs/status/cms.md).
- **Plain extra:** language versions, JSON key `"translations":
  {"<lang>": {"title", "html"}}` (optional, written only when there is one):
  one item, one address, the reader's UI language shown when the item has a
  version in it, else its own text (marked `lang=`); listed in a language
  when it has a version in it. Edited in `/admin/news/<id>` ("Other language
  versions"). A version may have its own address (`"slug"`, e.g. `about`
  for the English version of `o-repozytorium`), shown in that language
  whatever the UI language, with hreflang alternates. dspace-iplweb's
  Angular UI keeps the key on save (`extra`) and shows the item's own text.
- **Depends on:** C1, **write foundation**, admin detection, P4, P5.

#### C3. Site texts (CMS texts) — render S, admin M

- **Sees:**
  - everyone: home header, home text, footer, **bottom footer bar**
    (`dspace.cms.footer-bottom` replaces the copyright + links bar; a list
    renders as one line of links; `{year}` → current year; `#cookie-settings`
    link → plain's `/info/cookies`), privacy statement, end user agreement; language fallback: reader's
    language → no language → default UI language → English;
  - admins: *Site texts* page listing each text with where it appears, which
    languages are filled, "View on site", one tab per UI language, visual
    editor (TipTap) or HTML source (texts with unsupported markup open in
    source mode), *Insert the standard bar* for the footer bar, deposit
    licence as plain text; the upstream *End user agreement* admin page uses
    the same editor (with "all users must accept again").
- **Where:** `OV/admin/admin-edit-cms-metadata/*`,
  `OV/admin/admin-edit-user-agreement/*`, `OV/footer/footer.component.ts` +
  `iplweb-footer-bottom.scss`, `OV/info/site-text.util.ts`,
  `OV/info/privacy/privacy-content/…`, `OV/info/end-user-agreement/…`,
  `OV/shared/iplweb-html-editor/*`; `FE/site/patch-templates.js`; docs
  `docs/site.md` ("Texts administrators edit in the UI").
- **Data:** Site fields `dspace.cms.home-header`, `home-news`, `footer`,
  `footer-bottom`, `privacy-statement`, `deposit-license`, `dc.rights`;
  `dspace.cms.seeded` is backend bookkeeping (do not edit). Backend seeds
  initial texts from `site/texts/` and `site/license/` (`SeedSiteTexts`).
- **Plain mapping:**
  - render part (S): plain already renders home-header, home-news, footer,
    privacy and EUA (`plugins/home`, `plugins/chrome`, `plugins/info`), with
    `metaLang` (reader → none → first value); since WP0 these go through
    `safeHtml` (P3) instead of `raw()`. Add `footer-bottom` (wrap the
    `footer` component in a plugin) and the iplweb fallback order;
  - admin part (M): plugin **`contrib/plugins/iplweb-site-texts/`** with
    `/admin/site-texts` (list + per-text, per-language form), Site PATCH,
    cache purge. EUA re-acceptance flag is the upstream EUA admin feature.
  - done: `iplweb-site-texts` renders `footer-bottom` and serves the editor
    at `/admin/edit-cms-metadata` (`/admin/site-texts` redirects there); the
    home header/news keep `plugins/home`'s fallback (see
    [status/cms.md](status/cms.md)).
- **Depends on:** P3, P5; admin part on the **write foundation** and P4.

#### C4. Per-installation site content (`site/` directory) — S–M

- **Sees:** everyone: logo (SVG or raster), favicon (+ touch/Android icons,
  web manifest name), home banner image, extra CSS, translation overrides,
  UI language list, initial privacy/EUA texts when nothing is in Site
  metadata.
- **Where:** `FE/site/apply-site.js` (runtime, `/site` mount), `FE/entrypoint.sh`
  (`UI_LANGUAGES`, `UI_DEFAULT_LANGUAGE`, `DSPACE_PUBLIC_URL`,
  `/site/ui/config.yml`), `site.example/`; docs `docs/site.md`.
- **Data:** files `site/branding/{logo,favicon,banner}.*`, `site/css/*.css`,
  `site/i18n/<lang>.json`, `site/texts/{privacy,end-user-agreement}.<lang>.html`,
  `site/appearance/theme.json` (A1 seed); env `SITE_DIR`, `UI_LANGUAGES`,
  `UI_DEFAULT_LANGUAGE`.
- **Plain mapping:** plugin **`contrib/plugins/iplweb-site/`** with `SITE_DIR`:
  serves branding files (P2), wraps `header` to show the logo next to/instead
  of `SITE_NAME`, adds favicon/manifest links in `head`, `app.style()` for
  each `css/*.css`, `app.messages()` from `i18n/*.json` (iplweb uses
  dspace-angular keys — map the ones plain uses via `ng:` keys), banner for
  the home page (and for A1's banner variants), `LANGUAGES` from
  `UI_LANGUAGES`. Reads the same `site/` directory as the Angular image, so
  one installation can run both.
- **Settings (plain):** `SITE_DIR` (default `site`, resolved from the project
  root, e.g. `local/site`; `IPLWEB_SITE_DIR` also works; `siteDir` in
  `src/core/catalog.mjs`, shared with the `iplweb` theme); `UI_LANGUAGES`
  (e.g. `pl,en`) and `UI_DEFAULT_LANGUAGE` replace `LANGUAGES`;
  `SITE_LOGO_NAME=1` shows `SITE_NAME` next to the logo.
- **Depends on:** P2. Anonymous.

### O. Operations, error reporting, i18n

#### O1. Error reporting (Sentry / GlitchTip) — M

- **Sees:** nobody (admins see reports in GlitchTip). Off until a DSN is set.
- **Where:** `OV/iplweb-error-reporting/error-reporting.model.ts` (scrubber:
  e-mails, IPs, JWT/bearer, secret query params, one-time-token paths;
  dedupe once per minute; ignore lists), `error-reporting.service.ts`,
  `sentry-browser.ts`; `FE/error-reporting/settings.js` (reads `SENTRY_*`),
  `ssr/instrument.ts` (`@sentry/node-core` light, preloaded by PM2),
  `ssr/send-test.ts` (`make error-reporting-test`); docs
  `docs/error-reporting.md`.
- **Data:** env `SENTRY_DSN`, `SENTRY_DSN_FRONTEND` (`off` disables),
  `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE`, `SENTRY_RELEASE`
  (default `dspace-iplweb@<version>`), server name from `DSPACE_PUBLIC_URL`.
  Tags `component=ssr|browser`.
- **Plain mapping:** plugin **`contrib/plugins/iplweb-error-reporting/`**. Server:
  catch render errors (wrap `document`/`errorPage` or a core error hook) and
  `process.on('uncaughtException'|'unhandledRejection')`; send with `fetch`
  to the Sentry envelope endpoint (no SDK needed: one JSON envelope per
  event), scrubbed by the ported `error-reporting.model.ts`. Browser: a few
  lines on `window.onerror`/`unhandledrejection` posting to a plugin
  endpoint which scrubs and forwards (keeps the DSN off the page — better than
  iplweb's public DSN). Test command (`node contrib/plugins/iplweb-error-reporting/send-test.mjs`).
- **Depends on:** a core hook for render errors (P1/P6 — check with the core
  owner). Anonymous.
- **Done:** on by default (`plain.config.mjs`), and does nothing until
  `SENTRY_DSN` (or `SENTRY_DSN_FRONTEND`) is set. Other settings in
  `contrib/plugins/iplweb-error-reporting/sentry.mjs`
  (`SENTRY_ENVIRONMENT`, `SENTRY_RELEASE`, `SENTRY_SERVER_NAME`,
  `SENTRY_BROWSER*`); `SENTRY_TRACES_SAMPLE_RATE` is not read.

#### O2. Error reporting of logged-in actions — part of O1

Scrub tokens/cookies/session ids from request data of logged-in pages; make
sure the plain session cookie and `_token` form field are on the deny list.

#### O3. Retry after HTTP 429 — S

- **Sees:** everyone: when a rate limiter / bot protection in front of REST
  answers 429, reads are retried after `Retry-After` (or 1/2/4 s), up to 3
  times, with a notice, instead of a broken page or `/500`.
- **Where:** `FE/patches/6365-retry-on-429.patch` (upstream
  dspace-angular#6365); setting `rateLimitRetry`
  (`DSPACE_RATELIMITRETRY_ENABLED`); Polish texts in `FE/i18n/pl.overrides.json5`.
- **Plain mapping:** belongs in **`src/core/api.mjs`** (server-side GET retry
  honouring `Retry-After`, capped total wait, then the normal error page).
  No browser part needed — plain never calls REST from the browser. Owned by
  the core agent; listed here for completeness.

#### O4. Translation fixes — S

- `FE/i18n/pl.overrides.json5` (~640 Polish fixes of upstream strings),
  `en.overrides.json5` (~60). Plain copies dspace-angular strings with
  `tools/angular-i18n.py` into `plugins/common/angular-messages.mjs`.
- **Plain mapping:** let `tools/angular-i18n.py` accept override files
  (`--overrides <dir>`) and regenerate. Shared file
  `plugins/common/angular-messages.mjs` — one owner only (O-package).
- **Done, and since then:** the overrides' own submission form texts (keys
  that are texts, not dotted keys: "Editor", "Journal or book", their hints)
  are kept as well; the submission form looks its labels and hints up by
  their text, as Angular does ([status/subm.md](status/subm.md)).

### X. Integration with the dspace-iplweb stack (not plugin work)

#### X1. Configurator, Docker image, proxy — M (in dspace-iplweb)

The configurator (`images/configurator`, Python, 9 languages) lists UI
settings from the frontend image's `config.example.yml`
(`core/uiconfig.py`). To offer plain as an alternative frontend the stack
would need: a `dspace-plain-frontend` image, a Caddy route split (plain for
public pages, Angular for `/admin`, submission, MyDSpace…), and a
configurator section with plain's environment variables (README table + the
`iplweb-*` plugin keys above). Not a task for the plugin agents; decide after
the plugins exist. Not done. Since then plain also covers the admin pages,
submission and MyDSpace ([parity-authenticated.md](parity-authenticated.md)),
so the route split may not be needed.

**Done in dspace-iplweb (stack 0.3.0):** `FRONTEND=plain|angular` picks the
frontend at configuration time; plain runs as the `plain` service with the
settings mapped from the stack's `.env` (its `docs/frontend.md`). The
Cronicle panel's login bridge (`cron-auth`) recognises a plain login through
`contrib/plugins/iplweb-session-info`: it calls
`http://plain:4000/_iplweb/session-info` inside the stack's network with the
visitor's `plain_session` cookie and lets in only site administrators.

#### X2. Session hand-over with Angular — S (auth owner)

Backend patch 13469 (`rest.authn.login.allow-auth-cookie=true`, plus the plain
origin in `rest.cors.allowed-origins`) exists for exactly this: plain's
`POST /api/authn/login` with `setCookie=true` makes the backend also set
`Authorization-cookie`, so when the user follows a ↗ link to dspace-angular
it logs in without asking again. Plain logs in server-to-server today, so the
cookie would be set on the server's request, not in the browser — the hand-
over needs either a browser-side login call or a redirect through the
backend. Belongs to the auth/core owner.

#### X3. MCP server — recognises plain's login

`dspace-mcp` is a separate service (`/mcp`, OAuth 2.1, acts as the DSpace
user). Its consent page recognises a user logged in to the **Angular UI**
via the `dsAuthInfo` cookie. A user logged in to plain (opaque
`plain_session`) is recognised through `GET /_iplweb/session-info/token`
(`SESSION_TOKEN_HANDOVER=1`, `contrib/plugins/iplweb-session-info`), inside the
stack's network only; else they get the e-mail/password form. Optional
later: an info page "Connect an AI assistant" (S) linking to `/mcp`.

#### X4. Not present in dspace-iplweb

No analytics plugin (Matomo / Google Analytics appear only in the generated
upstream settings reference), no SEO feature beyond news OpenGraph tags (C1)
and server-rendered feed autodiscovery (I3); no custom backend endpoints, no
Solr changes. Cronicle, handle server, backups, `make adopt`, DB tuning are
server operations with no UI part.

## Summary table

| Id | Feature | Who | Effort | Write foundation | Depends on |
|---|---|---|---|---|---|
| A1 | Published theme renderer (+A4 light/dark, A5 presets/palettes/fonts, A6 rules) | all | L | no | P2, P4 |
| A2 | Appearance designer | admin | L | yes | A1, P4 |
| A3 | Imitate a site | admin | M | yes | A2 |
| S1 | Quick search | all | M | no | P1 |
| S2/S3 | Page-size and home counts settings | — | S | no | — |
| I1 | Share | all | S | no | P1 |
| I2 | Cite | all | M | no | P1, dependency decision |
| I3 | Follow: RSS / e-mail subscriptions | all / logged-in | S + M | e-mail part | P1 |
| C1 | News pages | all | M | no | P3 |
| C2 | News admin | admin | M | yes | C1, P4, P5 |
| C3 | Site texts: render / admin | all / admin | S / M | admin part | P3, P4, P5 |
| C4 | `site/` branding, CSS, i18n, languages | all | S–M | no | P2 |
| O1 | Error reporting | — | M | no | render-error hook |
| O3 | Retry after 429 | all | S | no | core (`src/core/api.mjs`) |
| O4 | Polish/English translation fixes | all | S | no | — |
| X1–X3 | Stack integration, session hand-over, MCP | — | M / S / — | X2 yes | — |

Total for the plugins: about **2 L + 7 M + 6 S**; the appearance designer and
renderer are half of it. All rows except X1–X3 are done (status note at the
top).

## Prerequisites in shared files (P)

Status: P1–P6 are done ([status/wp0.md](status/wp0.md); P6 is
`plugins/common/site-admin.mjs`).

Small additions several packages need. They touch `src/layout/`,
`plugins/item/`, `plugins/communities/` and `plugins/common/`, so **one owner
does them first** (WP0) — or the core agent folds them into its work — before
the parallel packages start:

- **P1 slots and components:** `item.actions` (title row of item pages, both
  simple and full), `community.actions`, `collection.actions`; a
  `headerSearch` component (the header search form, so S1 can replace it);
  a way for plugins to see render errors (`app.hook('render.error')`, for O1).
- **P2 static files from plugins:** `app.endpoint('GET', '/_plugin/<name>/*')`
  helper in `plugins/common/` (immutable caching, content types, path
  traversal check) for fonts (A1), CSL styles (I2) and branding (C4) — or an
  `app.asset(dir, prefix)` in core.
- **P3 HTML sanitizer:** `plugins/common/sanitize.mjs`, ported from
  `sanitizeNewsHtml` (`OV/iplweb-news/news.model.ts`); used by C1, C3 and by
  the existing home/footer/info rendering of `dspace.cms.*` (`raw()` before
  WP0, `safeHtml` now).
- **P4 cache purge after Site writes:** purge the page cache (exists:
  `app.pageCache.purge`) **and** the shared REST entry of `/api/core/sites`
  (needs a purge on the shared cache in `src/core/api.mjs`/`cache.mjs`); note
  both caches are per process.
- **P5 HTML editor for admin forms:** `plugins/common/html-editor/` — a
  `<textarea>` with HTML source + server-side preview works without JS; a
  visual editor (TipTap or a smaller contenteditable script) as progressive
  enhancement. Shared by C2 and C3.
- **P6 Site PATCH helper and admin check:** `patchSite(ctx, ops)` and
  `isSiteAdmin(ctx)` (`administratorOf` on the Site) on top of the write
  foundation — part of the foundation's documented API if possible.

## Work packages for parallel agents

Status: all six packages are done; see the status note at the top and
[status/](status/) per package. The table and the order below are the
original plan.

Each package owns its directories; nobody else edits them. Shared files are
touched only by WP0 (and the core agent).

| WP | Features | Owns | Needs write foundation | Effort |
|---|---|---|---|---|
| **WP0 — prerequisites** (first, short) | P1–P5 (P6 with the core agent), O4 tool change | `src/layout/` (slots, `headerSearch`), `plugins/item/` and `plugins/communities/` (action slots only), `plugins/common/{sanitize,assets}.mjs`, `plugins/common/html-editor/`, `tools/angular-i18n.py`, `plugins/common/angular-messages.mjs`; adds sanitizing to `plugins/home`, `plugins/chrome`, `plugins/info` | no | S–M |
| **WP1 — appearance** | A1, A4, A5, A6 rules; then A2, A3 | `contrib/themes/iplweb/` (engine port, renderer, plain layout variants, fonts, tests), `contrib/plugins/iplweb-appearance-designer/` | A1 no; A2–A3 yes | L + L + M |
| **WP2 — object actions** | I1, I2, I3 | `contrib/plugins/iplweb-share/`, `contrib/plugins/iplweb-citation/`, `contrib/plugins/iplweb-follow/` | only I3 e-mail subscriptions | S + M + M |
| **WP3 — quick search** | S1 (+ S2/S3 env vars `PAGE_SIZE`, `HOME_RECENT`; done in `plain.config.mjs`) | `contrib/plugins/iplweb-quick-search/` | no | M |
| **WP4 — CMS content** | C1, C2, C3, C4 | `contrib/plugins/iplweb-news/`, `contrib/plugins/iplweb-site-texts/`, `contrib/plugins/iplweb-site/` | C2 and C3-admin yes; C1, C3-render, C4 no | M + M + M + S–M |
| **WP5 — operations** | O1, O2 (O3 handed to the core agent) | `contrib/plugins/iplweb-error-reporting/` | no | M |

Order and coupling:

- WP0 before everything else (a day or two). WP3, WP5, C1/C3-render/C4 of
  WP4, I1/I2/I3-RSS of WP2 and A1 of WP1 can then run in parallel and
  anonymously.
- The write-foundation parts (A2, A3, C2, C3-admin, I3 subscriptions) start
  when `docs/writing-authenticated-plugins.md` exists; inside each package do
  the anonymous half first.
- WP1's renderer defines the `home.order` sections; WP4's news block must be
  addressable as a section (`data-ap-section="news"` or similar) — agree on
  the attribute name, no shared file needed.
- WP4 (news page) uses WP2's share component: call it through
  `ctx.c.shareButton` if WP2 registers it as a component, else skip the
  button until both exist.
- Every `iplweb-*` plugin is opt-in (`PLUGINS=iplweb-…`) — except
  `iplweb-error-reporting`, which is on by default and does nothing without
  `SENTRY_DSN` — and keeps dspace-plain-frontend runnable against a stock
  DSpace: features
  that need the `dspace.cms.*` registry (A1, A2, C1, C2, footer-bottom) must
  degrade to "nothing shown" when the field does not exist, and writes must
  report a clear error when the backend lacks `iplweb-cms-types.xml`.

## Open questions

- **Runtime dependencies.** Answered: allowed only inside a plugin directory
  with its own `package.json`, loaded lazily, never in `src/`.
  `contrib/plugins/iplweb-citation` is the one plugin that has them
  (citation-js, installed with `make deps`). The HTML editor
  (`plugins/common/html-editor/`) and the CSS editor of the designer need
  none.
- **Browser JavaScript budget.** Answered: core has per-route page scripts
  (`app.pageScript(id, file)`, `ctx.useScript(id)`; P2), used by the
  designer, the editors and the object actions, so their scripts load only
  on the pages that need them.
- **Multi-process caches.** Answered: with `WORKERS=N` (`plugins/ops/serve.mjs`,
  `node:cluster`) an `app.invalidate()` in one worker is passed to all of
  them. Separate servers (not one cluster) still see a change only after
  `SHARED_TTL_MS` / `CACHE_TTL_MS`.
