# WP4 — dspace-iplweb CMS content (status)

Package WP4 of [../parity-iplweb.md](../parity-iplweb.md): news, site texts,
the `site/` directory. Plugins (all opt-in, add them to `PLUGINS`):
`iplweb-news`, `iplweb-site-texts`, `iplweb-site`. Site write helpers (P6):
`plugins/common/site-admin.mjs`, documented in
[../writing-authenticated-plugins.md](../writing-authenticated-plugins.md#writing-to-the-site-object).

Tests: `test/cms.test.mjs` (18 tests, fake DSpace);
`test/e2e/cms_news.py`, `test/e2e/cms_site_texts.py` (Playwright, restore the
Site fields they touch).

## Done

| Item | What | Where |
|---|---|---|
| C1 | `/news` archive (10 per page, pinned first, then newest; language: all + the reader's), `/news/:slug` (sanitized body, date, pinned badge, 404 for unknown/hidden; administrators see hidden items with a notice) | `contrib/plugins/iplweb-news/index.mjs` |
| C1 | OpenGraph on the item: `og:title/description/type=article/url/site_name/image` (first image), `article:published_time`, `description`; archive: `og:type=website` | same |
| C1 | home block (`home.top`, `data-ap-section="news"`): `HOME_NEWS` / `DSPACE_HOMEPAGE_NEWS_PAGESIZE` items (default 5, 0 = off), "All news"; nothing on a DSpace without news | same |
| C1 | slot `news.actions` ({ item, url }) in the item's title row, for the share button (WP2) | same |
| C2 | `/admin/news`: list with pin/unpin, hide/show, delete (confirmation page without JS), size counter, invalid stored values counted and kept | same |
| C2 | editor `/admin/news/new`, `/admin/news/:id`: title, date, language, address (follows the title while typing; "make from the title" button works without JS), pinned, hidden, shared HTML editor with size counter; validation as dspace-iplweb (`news.model.ts` port) | `model.mjs`, `admin.js` |
| C2+ | **Not listed** (dspace-plain extra): `"unlisted": true` in the item's JSON (written only when true, so other items stay byte-identical). The item is reachable at `/news/<slug>` (own title, description, Share; `og:type=website`, no date, no breadcrumb or back link to the archive), but left out of the home block, `/news` and their counts; the admin list shows a "Not listed" badge and a "Leave off the list / Show on the list" button, the editor a checkbox. Meant for info pages linked from the menu or the footer ("About the repository", accessibility statement…). Keys of a stored item that the model does not know are kept on every save (`item.extra`) | `model.mjs`, `index.mjs` |
| C2+ | **Language versions** (dspace-plain extra): `"translations": {"<lang>": {"title", "html"}}` in the item's JSON (written only when there is one; sorted by language). `/news/<slug>`, the home block and `/news` show the version in the reader's UI language, else the item's own text with `lang=` on the article; an item is listed in a language it has a version in. The editor has "Other language versions" (title + HTML editor per other UI language; both empty = none; a version needs a title); the admin list shows e.g. "Polski + English". A version may have its own address (`"slug"`, optional, unique across items and versions): `/news/<that slug>` shows that version whatever the UI language, lists in that language link there, and the item's pages carry `<link rel="alternate" hreflang>` for both addresses. Angular keeps the key (`extra`) | `model.mjs`, `index.mjs` |
| C2 | storage identical to dspace-iplweb: `dspace.cms.news`, one JSON value per item, language null, remove + add of the whole field built from a fresh Site, invalid values kept at the end | `plugins/common/site-admin.mjs` |
| C3 | footer: `dspace.cms.footer` (reader's language only, as upstream) + `dspace.cms.footer-bottom` (reader's → no language → default → en; `{year}`, `#cookie-settings` links point at `/info/cookies` (plugins/cookies; removed with `COOKIE_CONSENT=0`), list = one line of links), else the standard bar (+ feedback link) | `contrib/plugins/iplweb-site-texts/index.mjs` |
| C3 | `/info/privacy`, `/info/end-user-agreement`: Site text (`dspace.cms.privacy-statement`, `dc.rights`, iplweb order) → `site/texts` file → built-in text | same |
| C3 | editor `/admin/edit-cms-metadata` ("Site texts", menu entry of upstream "Edit CMS metadata"): all 7 iplweb fields, filled-in state per language, a tab per UI language, HTML editor (deposit licence: plain text), "Insert the standard bar", fields missing in the registry shown as not available + clear save error; `/admin/site-texts` → 301 | same |
| C4 | `SITE_DIR` (default `./site`): `branding/logo.*` (header, size read from the file, `SITE_LOGO_NAME=1` keeps the name), `favicon.svg/ico/png` (+ `/favicon.ico`, apple-touch-icon, web manifest), `banner.*` (home hero), `css/*.css` (name order), `i18n/<lang>.json` (Angular keys, `plain:` for own keys, `{{x}}`), `texts/privacy|end-user-agreement.<lang>.html`, `UI_LANGUAGES` / `UI_DEFAULT_LANGUAGE`, `repository.title` → site name | `contrib/plugins/iplweb-site/index.mjs` |
| P6 | `isSiteAdmin`, `requireSiteAdmin`, `loadSite`, `siteFieldOperations`, `patchSite` (invalidates `{ site: true }`, missing-field detection), `replaceSiteField`, `missingSiteFields` | `plugins/common/site-admin.mjs` |

## Not done / differences (and why)

- **No RSS** for news: dspace-iplweb has none.
- **No image upload** in the news editor: dspace-iplweb inserts images by URL
  only (the shared editor does the same).
- **Home header/news texts** (`dspace.cms.home-header`, `home-news`) are
  rendered by `plugins/home` with its own language fallback; upstream and
  iplweb use the exact language only. A one-line change in `plugins/home`
  (not owned by this package).
- `site/ui/config.yml` (Angular runtime config) is ignored: its settings map
  to plain's environment variables, not to a file.
- Cookie settings are a page (`/info/cookies`, plugins/cookies), not a
  dialog: `#cookie-settings` links of the footer bar lead there (removed when
  `COOKIE_CONSENT=0`).
- The end user agreement editor (`/admin/edit-user-agreement`) belongs to
  the admin-registries package; this one only renders `dc.rights`.
- The site-text editor saves one language tab at a time and returns to the
  same tab (iplweb saves all tabs and returns to the list).
- The site name from `repository.title` is not per language (plain has one
  `siteName`).
