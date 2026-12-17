# Portal home page (`iplweb-portal`)

`contrib/plugins/iplweb-portal` turns the home page into a repository portal:
a utility bar above the header, a brand block, a banner with a search box and
"Popular:" chips, a bar of counters, community cards, recent items with
badges and generated covers, a "Browse" box, a call-to-action box and footer
columns. Each part is off until it is configured, so an installation that
enables the plugin without a configuration file sees no change.

Made for the iplweb theme (`THEME=iplweb`): its banner variant, home section
order and palette apply, and the colours of every part are derived from the
palette in light and dark mode and checked for contrast like the rest of the
theme (`portalColors` and `contrastPairs` in `contrib/themes/iplweb/render.mjs`,
WCAG AA; `test/look.test.mjs` runs them for every set and layout × palette).
With other themes the parts fall back on plain's colours; the `dspace` theme
replaces the home banner with its own, so `hero` has no effect there.

## Enable

```sh
PLUGINS=…,iplweb-portal      # e.g. after iplweb-site
```

and either edit the home page in the UI (**Admin → Home page**, below) or
write `<SITE_DIR>/portal.json` (`PORTAL_FILE=<path>` for another file,
relative to the project root). Problems are reported in the log
(`portal: …`) and the faulty part is left out.

Where a page's configuration comes from, first match wins:

1. the draft of the home page editor, in the editor's own preview frame;
2. the Site object's `dspace.cms.portal` (one JSON value in the format of
   the file, no language), as the editor publishes it. It is read with the
   Site object, which every page loads anyway (shared REST cache), so a
   published change shows on the next page without a restart. A value that
   is not valid JSON is logged once and the file is used instead;
3. the file, read at start (restart after a change): the installation's
   default, shown while nothing is published.

The Site's configuration replaces the file's as a whole (a part missing
there is off). `stats.solr` and `stats.solrCore` are server settings: they
come from the file or `PORTAL_SOLR` / `PORTAL_SOLR_CORE` only, never from
the Site object, which administrators edit (the server would fetch the
address).

## Home page editor

`/admin/home-page` (site administrators; the admin menu's "Home page", off
with `PORTAL_EDITOR=false`; `PORTAL_EDITOR=content` for the content only:
texts, links, chips, cards, counters and which parts show, without the
settings of the look — page width, style and size of the utility bar and the
menu, the language switch's form, the phone header, the colours of the
banner, bar and box — which stay as published or in the file, posted ones
are ignored, and without the JSON box; for a site whose look is fixed, e.g.
with the appearance designer off): every part below as a form, on the left the
parts with a dot for those shown, on the right a preview of the home page
with the draft (desktop, tablet, phone; "Preview in a new tab").

- Texts have a field per UI language; an empty second language shows the
  first. Lists (links of the utility bar and the menu, searches, footer
  columns, their lines and links) have add, remove and ↑ ↓.
- "Show this part" off keeps the part's settings (in `_off`, ignored by the
  plugin) for when it is turned on again.
- **Collections**: the cards the repository has now (the collections of the
  single community with `show` `auto`), each with a grid of icons, ↑ ↓ for
  the order and a link to the collection's own edit page for its name and
  description, which stay in DSpace. A collection added in DSpace shows by
  itself, at the end. New icons and orders are keyed by uuid (they survive
  a rename); keys the file already used (names, handles) are kept.
- **Counters**: every counter with a checkbox, ↑ ↓, an own label per
  language and "hide below"; the Solr counters say so when the server has
  no Solr.
- **History, file, JSON**: earlier published versions (with date, who and
  the note given at publishing) to load into the draft, "Load the file into
  the draft", "Remove the settings from DSpace" (the site shows the file
  again), the draft as JSON to edit or paste, and as a file to download
  (the format of `portal.json`, so it can go back to the server as a file).
- Settings the validation rejects are listed above the form; they are left
  out of the page as with the file.

The draft lives in the server session (one per logged-in browser) and only
the editor's preview frames show it (`Sec-Fetch-Dest: iframe`, or
`?_pe_frame=1`). **Publish** writes `dspace.cms.portal` (with `$meta`: date,
the administrator's e-mail, the note) and clears the page cache; the
previous version goes to the "Administrator" group's
`dspace.cms.portal-history` (20 kept), as the appearance designer does with
the theme. Works without JavaScript: each button posts the form (with
JavaScript a checkbox, select or icon applies at once).

The two fields must be in DSpace's metadata registry: dspace-iplweb
registers them (`iplweb-cms-types.xml`); on another DSpace add `portal` and
`portal-history` to the `dspace` schema's `cms` element, else publishing
reports the missing field.

The banner's eyebrow, title and lead are replaced by the Site's home news
(`dspace.cms.home-news`) when an administrator wrote one; the editor says
so in the banner part and links to the Site texts.

## The file

Texts are a string (all languages) or `{ "pl": "…", "en": "…" }` (the
reader's language, else the default language's). Links are
`{ "label": text, "href": "/path" | "https://…" | "mailto:…", "external": bool }`;
`http(s)` links are external unless `"external": false` (marked ↗, with a
note for screen readers). Keys starting with `$` or `_` are comments.

| Key | What | Options (default) |
|---|---|---|
| `layout` | page width and line length, on every page | `widths`: page column widths in px, each one of 960, 1024, 1140, 1280, 1320, 1440, 1536, 1600, 1720, 1920 (a rule in `portal.css` for each, no inline CSS): the column (header, banner, sections, footer, search, lists, item pages) is at most the first wide, and from a window as wide as a further one up, that wide (Tailwind's container: `[1280, 1536]` gives 1280 px up to a 1535 px window, 1536 px from 1536 px up); replaces the theme's width (`layout.width` of the appearance, also a `--width` in its custom CSS); without `widths` the theme's width stays; `measure` (75): the longest line of reading text in characters (`ch`), however wide the column: paragraphs, lists and headings of abstracts and other long item fields, news and info pages and descriptions (`.cms`); tables, images and lists of results keep the width; `false` for none. The banner's lead keeps its own 47.5rem |
| `topbar` | bar above the header | `languages` (true): language menu, the header's own switch hidden; `textSize` (true) and `scheme` (true): with `plugins/accessibility` (a default plugin) either puts its panel in the bar, moved from the header ([accessibility.md](accessibility.md)); without it `textSize` is an "A+" button (100 → 112.5 → 125 %, remembered in the browser; needs JavaScript, hidden without it) and `scheme` the light/dark switch (moved from the header); `links`: links on the right, hidden below 768 px (the footer is the place for them there) unless `linksOnPhone` is true; `language` (`"menu"`): `"flags"` shows instead of the language menu the flag of each other language as a plain link to the same page in it (inline SVG for `pl` and `en`, the code for others; with three or more languages one flag per language); `style` (`"plain"`): `"smallcaps"` sets the bar in bold small capitals; `size` (`"normal"`, 13 px text, a 38 px bar): `"large"` 16 px text of medium weight in a 50 px bar (with `"smallcaps"` only the size changes: bold small capitals at 17 px), the buttons and the flag to scale (14 px below 992 px, so that the links stay on one row on a tablet), as a university site's utility bar; `colors`: see below |
| `brand` | logo, divider and a two-line name in the header | `title`, `subtitle` (texts) |
| `nav` | header menu | `home` (false): "Home" first (below 576 px the logo does that, the entry is hidden); `links`: more entries after "Browse"; `search` (true): false hides the header's search box on every page, so that the header is the same everywhere (the home page hides it anyway when the banner has its own search box; the search page has its own form); a magnifier before the login menu then opens the box in a panel that slides out under the header, over the page (nothing moves), with the focus in it, and so does "/" (below 768 px with `phone` `"menu"` it opens the phone menu at its search box); the field has the colours of the other form fields and the placeholder "Wpisz, aby wyszukać tytuły, autorów, kolekcje…", on a computer (a mouse or touchpad) followed by "„/” otwiera wyszukiwanie na każdej stronie" (`search-toggle.js`; it closes when the focus leaves it, Escape brings the focus back to the magnifier; without JavaScript the magnifier is a link to `/search`; a phone header with `phone` `"menu"` keeps its own search button); `hide`: paths whose entries other plugins add to the menu and the site does not want there, e.g. `["/statistics"]` (the entry and its sub-pages go; give the page a link elsewhere, the footer for instance); `login` (`"link"`): `"button"` paints the login menu as a filled button in the primary colour, with the theme's hover and pressed states (contrast-checked; instead of custom CSS); `size` (`"normal"`): `"large"` sets the menu entries at 16 px, medium weight, from 768 px up, and keeps logo, menu and login (or the user menu) on one row: below 992 px the menu has a row of its own under them, from 992 to 1180 px the menu (14 → 16 px), its padding, the logo, the site name, the gaps and the login button's padding scale smoothly, above that everything is at full size; case, weights, letter spacing and colours stay. A long user name is cut with an ellipsis (the whole one is in the opened menu). Checked with four menu entries in Polish and English (`test/e2e/portal_shots.py` for the row at 1280 and 1440 px); `phone` (`"stack"`): `"menu"` makes the header one row on a phone (below 768 px): logo, the site name without its second line, a search button and a menu button (☰). The menu button opens a panel under the header with the search box, the menu entries one under the other, the login button the width of the screen (its form opens in place) and the utility bar's language menu, accessibility panel (or A+ and light/dark buttons) and links; the utility bar itself is hidden on a phone. The search button opens the panel at its search box. Without JavaScript the menu button still works (a `<details>`) and the search button is a link to `/search`; Escape and a click outside close it (`phone-menu.js`). Colours are the header's and the menus' (contrast-checked); 768 px and wider are not affected |
| `hero` | the home banner (the theme's `home.banner` variant paints it) | `eyebrow`, `title` (`\n` = line break), `lead`, `placeholder` (texts); `scope` (true): a select of the top communities (of their collections with `communities.show` `"collections"`), joined to the search button as one control in the button's colour, read as one phrase: `[🔍 Szukaj w: | całym repozytorium ▾]` (en: `Search in: | the whole repository`; without `scope` the button reads "Szukaj"). The select is named by a visually hidden label ("Zakres wyszukiwania"), the button by its visible text; the chosen name is left-aligned after the button. The select is as wide as the longest name while there is room (the text box shrinks first, down to 11rem), then the name is cut with an ellipsis (the full one in the option's title); the open list in the colours of a form field; a focus ring in the button's text colour inside either part; below 768 px the text box takes a row, the joined control the next. The Site's home news (`dspace.cms.home-news`), when an administrator wrote one, replaces eyebrow, title and lead. The home page's own search box and the header search are hidden on the home page; `colors`: see below |
| `popular` | chips under the search box | `source` (`"auto"`): `"auto"` the most frequent keywords of the repository in the page's language, see [Popular chips](#popular-chips) (never visitors' search queries), `"manual"` always `queries`; `queries`: texts (each searches for itself), shown with `"manual"` and when there is no data; `exclude`: texts never shown (any case, spacing, diacritics); `size` (6), `minLength` (3), `subjects` (true), `subjectFacet` (`subject`), `subjectField` (`dc.subject`), `preferKeywords` (true), `cacheMinutes` (60): see below; `advanced` (true): the "Advanced search" link (`/search`, or another link) |
| `stats` | counters under the banner | `counters` (`["items","authors","fulltext"]`), in the order shown: `items` (anonymously visible items), `authors` (entries of the `author` browse index), `fulltext` (items with files, `has_content_in_original_bundle`), `collections` (collections), `newThisYear` (items accessioned since 1 January), `new30` (items accessioned in the last 30 days), `downloads` (file downloads this year), `downloadsTotal` (all file downloads), `views` (item page views this year), `viewsTotal` (all item page views), `online` (people on the site now, see [Online now](#online-now)); the four download and view counters need `solr` and are left out (reported) without it; `minimum`: a number for every counter or `{ "counter": n }`, a counter below it is hidden (default 1, `online` 2: the visitor counts too); `labels`: `{ "counter": text }` own labels, a text or `{ "pl": …, "en": … }`, with `{year}` and `{minutes}`; `onlineMinutes` (15, 5–60): the window of `online`; `title`: the bar's name for screen readers; `solr`: DSpace's Solr address as this server reaches it (`http://solr:8983/solr` in the dspace-iplweb stack), `solrCore` (`statistics`); both only from `portal.json` or `PORTAL_SOLR` / `PORTAL_SOLR_CORE`, never from the Site |
| `communities` | top-level communities as cards | `title`; `show` (`"communities"`): `"collections"` makes the cards the collections of the top communities instead (a repository whose collections all sit in one community, e.g. the press of a university, shows them on the home page): each community's by title, in the communities' order, at most `size`, without pages, each card linking to the collection's page; `"auto"` = the collections when there is exactly one top community, else the communities; `hero.scope` then offers the same collections; `order` (`[]`): uuids, handles or names of collections shown first, in that order (with `show` `"collections"` or `"auto"`); `icons`: `{ "<uuid, handle or name>": "<icon>" }` (of collections too; the same icons mark the communities and collections without a logo in the covers and cards views of the search results); `defaultIcon` (`folder`, `""` for none); `size` (6) per page; the cards fill the row whatever their number (1–3 side by side, 4 in a row from 1200 px, 5 or more in rows of 3; 2 columns from 576 px, 1 on a phone); `counts` (true; a collection with 0 items shows none); `descriptions` (true) |
| `recent` | recent items (`HOME_RECENT` of them) | `title`; `typeBadge` (true): `dc.type`, labelled with the submission form's translation (`Book` → "Książka") or `types: { "<value>": text }`; `openAccess` (true): "Open access" when the item's access status is `open.access`; `covers` (`{}`): items without a thumbnail get a coloured cover with `label` (default: the site name's initials) and the year, `false` for an empty box |
| `browse` | "Browse" box next to the recent items | `indexes` (`["author","title","dateissued","subject"]`); `counts` (true): entries of value indexes, items of title indexes, the year range of date indexes; a count of 0 or one that is not known is not shown; `minimum` (0): with fewer items in the repository the box is left out (an empty repository), as the counters below `stats.minimum` |
| `authors` | call-to-action box under it | `title`, `text`, `button` (a link); `colors`: see below |
| `footer` | footer columns above the footer links | `columns`: `[{ "logo": bool, "title", "lines": [texts], "links": [links] }]` (the logo is `site/branding/logo.*` on a white plate); `copyright` (`{year}`) |

Icons: `book`, `open-book`, `presentation`, `document`, `people`, `archive`,
`folder`, `flask`, `graduation`, `image`, `journal`, `globe`, `flame`,
`shield`, `data`.

`colors` of `topbar`, `hero` and `authors`: `"primary"` (default) paints the
part with the theme's primary colour, `"banner"` with its banner colour
(`colors.bannerOverlay`, text `bannerText`; per mode in `scheme.alternate`).
That decouples the dark parts from the primary colour, which in dark mode has
to stay light enough for buttons and links on the dark page: e.g. a navy
banner and utility bar in both modes with `bannerOverlay: "#12203d"`. The
theme checks the contrast of these colours too ("banner-coloured parts").

A header that should fit on one row from 1280 px up: keep the menu short
(`nav.hide`) and, if needed, shorten the login button's label in the site's
texts, `<SITE_DIR>/i18n/pl.json`: `{ "plain:auth.login": "Zaloguj" }`.
`test/e2e/portal_shots.py` checks that row at 1440 and 1280 px.

A complete example (the classic variant of a university repository) is in
`test/portal.test.mjs` (`FULL`); `test/e2e/portal-demo.mjs` serves matching
demo data.

## Popular chips

With `popular.source` `"auto"` (the default) the chips under the search box
come from the repository's metadata, computed at most once per `cacheMinutes`
(60) and UI language for every visitor: **keywords** in the page's language,
up to `size` (6) chips (`subjects`, true), the most frequent values of the
`subjectFacet` facet (`subject`, the search sidebar's). The facet does not
tell a value's language, so the plugin looks each candidate up once: a search
for it (`f.subject=<value>,equals&size=1`, every metadata language) and the
language tag of that value on the item found (in `subjectField`, `dc.subject`,
or a qualified one). A value is shown when it is tagged with the page's
language (`en_US` counts as `en`), untagged, a vocabulary term, or could not
be looked up; the Polish page thus has no English keywords and the other way
round. Candidates are looked up most frequent first, a few at a time, until
there are enough (at most 40). Values shorter than `minLength` (3) characters
are left out. A value of a hierarchical vocabulary (`Dziedzina nauk
społecznych::nauki o bezpieczeństwie`, any language) is shown by its last part
(`nauki o bezpieczeństwie`) and its chip filters by the whole value
(`/search?f.subject=<value>,equals`): DSpace may index such a value in the
facet by its last part only (`skipFirstNodeLevel`), the lookup finds the whole
one. With `preferKeywords` (true) free keywords come before such vocabulary
terms (disciplines); `false` keeps the facet's order.

**Visitors' search queries are never shown.** Anybody can type anything into
the search box, and a chip made from it would be on the home page for
everybody. Earlier versions also took the most frequent queries from the
statistics Solr core; that source was removed, and with it the keys
`popular.solr`, `solrCore`, `days`, `minCount`, `maxLength` and
`checkResults`: a file that still has them gets a warning in the log
(`portal: …: popular: … ignored`) and works otherwise. `source` is now
`"auto"` by default (it used to be `"manual"` without a statistics core).

`exclude` takes terms out of the keywords (and of `queries`). When the
keywords give no chip (a new repository) or cannot be read, the configured
`queries` are shown. A failure (REST unreachable, slow, an HTTP error) is
logged (`portal: popular tags: …`) and the list is asked again after 5
minutes; a page asking while a stale list is being recomputed gets the stale
one at once, so only the very first home page after a start waits for the
data.

## Online now

The `online` counter shows how many distinct people loaded a page of the site
in the last `onlineMinutes` minutes. Plain counts them itself, in memory,
from every page a person asks for (not files, not `/_plain/` or `/_plugin/`
paths, not the parts of pages that page scripts fetch, not requests that do
not accept HTML), logged-in visitors included, as soon as the plugin is
loaded, whatever the configuration. Robots are left out by their User-Agent
(a conservative list: `bot`, `crawl`, `spider`, `curl`, `python-`,
headless browsers, …; no User-Agent counts as a robot). It is not DSpace's
statistics and is not stored there.

Privacy: no cookie, no local storage, nothing written to disk. A visitor is
a sha256 hash of a random salt, the client address (as the `ops` plugin
derives it, `TRUST_PROXY`) and the User-Agent, truncated; the salt is
replaced every day (UTC) and never leaves the process, so the keys cannot be
turned back into addresses or linked from one day to the next. Keys older
than an hour are dropped and at most 50 000 are kept. A restart starts from
zero; around midnight a visitor may count twice for a few minutes (the new
salt). With `WORKERS` above 1 every worker counts the visitors it served,
so the number shown is one worker's.

The home page of anonymous visitors is cached whole, so the number is as old
as that page at most (`CACHE_TTL_MS`, 60 s by default).

## Cost

Everything is read anonymously through the shared REST cache
(`SHARED_TTL_MS`): about ten small requests (`size=1` searches and browse
pages, the access status of the recent items, a search per community when
DSpace does not count `archivedItemsCount`) at most once per that time, and
the home page is cached whole on top of it (the `collections`, `newThisYear`
and `new30` counters are one such request each). The download and view
counters ask the statistics Solr core once an hour each (3 s timeout; when it
fails, the counter is hidden and asked again after 5 minutes). `online` costs
no request. The popular chips cost, once per
`cacheMinutes` and language, one subject facet page and a search per
keyword candidate looked up (see [Popular chips](#popular-chips)). Browser JavaScript: about 600 bytes
(the A+ button), only with `topbar.textSize` and without `plugins/accessibility`.

## For other plugins

The plugin uses hooks that any plugin can use: the `home.loaded` hook (more
data for the home page, also in `ctx.home`), the `homeCommunities` and
`homeRecent` components, and `data-ap-after="<section>"` (the iplweb theme
keeps such an element right after that home section in its order). See
[writing-plugins.md](writing-plugins.md).

## Screenshots

```sh
node test/e2e/portal-demo.mjs 4499 &
REST=http://127.0.0.1:4499/server PUBLIC_REST=http://127.0.0.1:4499/server PORT=4498 \
  SITE_DIR=<a site directory with portal.json> THEME=iplweb PLUGINS=iplweb-site,iplweb-portal node src/main.mjs &
PLAIN_URL=http://localhost:4498 SHOTS=/tmp/portal uv run python -I test/e2e/portal_shots.py
```

1440 and 375 px, light and dark, without JavaScript; checks the width, the
switches and that nothing is loaded from other hosts.
