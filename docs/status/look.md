# WP1 — dspace-iplweb appearance (status)

Package WP1 of [../parity-iplweb.md](../parity-iplweb.md): A1 (renderer of
the published appearance), A2 (appearance designer), A3 ("imitate a site").
Reference: dspace-iplweb `docs/appearance.md` and
`images/frontend/overlay/src/app/appearance/`, `src/appearance-server/`.

Enable: `THEME=./themes/iplweb/index.mjs` (or `theme` in `plain.config.mjs`).
The designer comes with the theme (`APPEARANCE_DESIGNER=0` or
`iplweb.designer: false` switches it off). With the default theme nothing
changes. On a stock DSpace (no `dspace.cms.theme`) the iplweb theme shows
plain's default look.

Tests: `test/look.test.mjs` (engine, renderer, theme plugin), 
`test/look-designer.test.mjs` (editing model, store, imitate, pages; fake
DSpace), `test/e2e/look_designer.py` (Playwright against the demo backend,
with and without JavaScript; puts the Site theme and the history back),
`test/e2e/look_shots.py` (screenshots, width checks, no foreign fonts).

## Done

| Item | What |
|---|---|
| A1 engine | `contrib/themes/iplweb/engine/*.mjs`, generated from dspace-iplweb's TypeScript (`tools/port-engine.mjs`: types stripped, nothing else changed): theme model, validation (version 1, same field `dspace.cms.theme`, same JSON), colour maths, palette derivation, light/dark (`scheme.default` theme/light/dark/system, `scheme.toggle`, `scheme.alternate`), custom CSS sanitizer, 16 ready-made sets, 13 layouts, 16 palettes, 16 font sets, 22 bundled fonts, admin sidebar colours |
| A1 renderer | `render.mjs` + `layouts.mjs`: the same derived colours as dspace-iplweb's `render.ts`, painted on plain's custom properties (`--bg`, `--surface`, `--primary`, …) and markup. Variants: header classic/centered/compact/side/bottom/overlay, sticky, mega menu, accent bar, logo height; banner image/tall/split/plain/none; home sections order and hiding (header, banner, search, news, communities, recent); recent list/cards/scroller; communities list/cards; large search; results list/compact/cards/gallery, columns 2–5, thumbnails; filters left/right/top/hidden; item classic/hero/wide/reading/reversed; footer default/minimal/centered/dark/light; width narrow/standard/wide/full; radius, buttons, shadows, density; fonts, sizes, heading weight/case/spacing, line height; admin sidebar (theme/neutral/dark/dspace/custom); custom CSS (sanitized, as in dspace-iplweb) |
| A1 contrast | every text/background pair the plain CSS paints is checked (as `contrastPairs` in dspace-iplweb, for plain's markup); the tests require **0 pairs below their minimum** for all 16 sets and all 13 × 16 layout × palette combinations, in light and dark |
| A1 light/dark | modes rendered as in dspace-iplweb (both while the switch is shown or the device decides); plain's switch and `plain-scheme` storage, so one cached HTML serves everybody; the theme's default mode is "back to default"; switch hidden when `scheme.toggle` is off |
| A1 performance | theme CSS rendered **once per published version** (keyed by the JSON), brotli/gzip once, served from an immutable hashed URL `/_plugin/iplweb/theme/<hash>.css`; another process renders it on demand from the published Site. Pages get a `<link>`, `<html data-ap…>` attributes, font preloads and `data-head-ap*` attributes for the theme's head script (`head.js`; no inline script). Search page (demo): 7858 → 8199 bytes (br); theme CSS 19 KB raw, 3.6 KB br |
| A1 fonts | 22 OFL fonts (Latin + Latin Extended, woff2, licences) in `contrib/themes/iplweb/fonts/`, self-hosted with hashed URLs; no requests to other hosts (checked by `look_shots.py`) |
| A1 logo, banner | logo `site/branding/logo.*` (`IPLWEB_SITE_DIR`), or `app.branding.logoUrl` from a branding plugin; banner `site/branding/banner.*`, `app.branding.bannerUrl`, else DSpace's default banner |
| A1 seed, safe mode | seed theme while nothing is published (`APPEARANCE_SEED_FILE`, default `<IPLWEB_SITE_DIR>/appearance/theme.json`); `?appearance=safe` / `?appearance=on` with dspace-iplweb's sessionStorage key |
| A2 designer | `/admin/appearance`, admin menu entry `appearance` (`menu.section.appearance`, after Site texts, `administratorOf`). All 14 steps of dspace-iplweb with its texts (en + pl from its `appearance/i18n`): ready-made sets, page layout (wireframe thumbnails), header, home (sections up/down/hide), results, item, footer, shapes, colours (16 palettes with both modes, single colours as picker + text, opacity of the banner overlay, light/dark of the theme, derive from primary, default mode, switch, editing the other mode with per-colour reset, contrast warnings), fonts (16 sets with the palette's suggestion, own fonts by category, sliders), admin panel (styles, custom colours, samples in both modes), custom CSS (errors), imitate, history & files |
| A2 preview | the real pages in a frame (home / search / browse / item; desktop / tablet / phone width; light / dark); the frame of the designer's session gets the draft (`Sec-Fetch-Dest: iframe`), everybody else the published theme; the admin sidebar shows in the frame only in the admin step |
| A2 editing | undo / redo (100 steps, quick edits of one field merged, Ctrl+Z / Ctrl+Y), discard, "unpublished changes" / "as published" badge, the same rules as dspace-iplweb (`applyPreset` keeps custom CSS and admin colours, `applyPalette` brings the suggested fonts unless chosen by hand, `setMode` / derive, the ready-made id kept only while the draft is exactly that set) |
| A2 publish | Site PATCH `remove /metadata/dspace.cms.theme` + `add …/-` `{value, language: null}`; `meta {savedAt, savedBy, note}`; previous version first in `dspace.cms.theme-history` on the group found by `byMetadata?query=Administrator&size=20` (no duplicates, at most 20); history failure reported as a warning after publishing; "Remove theme" (confirmation); this process's page and Site caches invalidated |
| A2 history & files | history list with restore, export of the draft as `theme-<name>.json`, import of a JSON file (validated, problems listed) |
| A2 without JS | one form; every button posts (POST-redirect-GET), the frame reloads with the draft. With `designer.js` (page script, 6 KB, not in the shared bundle): changes are posted in the background and the frame is restyled in place (new stylesheet, attributes) without reloading |
| A3 imitate | `imitate/ssrf.mjs` and `extract.mjs` generated from dspace-iplweb (http/https only, ports 80/443/8080/8443, no credentials, private / special IPv4 and IPv6 ranges blocked, the checked address is the one connected to, redirects re-checked (3), 8 s, 1.5 MB page, 6 stylesheets of 1 MB); rate limit 20 per 10 minutes per user and address; in the designer (apply all / colours only / fonts only) and as dspace-iplweb's endpoint `POST /appearance-api/imitate` (`X-Requested-With: dspace-appearance`, same-origin, administrators, JSON `{ok, url, proposal, found, notes}` / `{ok: false, error}`) |
| Portal parts | colours of contrib `iplweb-portal` ([../portal.md](../portal.md)): utility bar, banner eyebrow/lead/search button by banner variant, open-access badges, generated covers, call-to-action box (`portalColors` in `render.mjs`, `--ap-topbar-*`, `--ap-hero-*`, `--ap-oa-*`, `--ap-cover-*`, `--ap-cta-*`), in `contrastPairs`; home parts of other plugins placed with `data-ap-after` |

## Differences from dspace-iplweb, and why

- **Draft storage**: dspace-iplweb keeps the draft in `localStorage`
  (survives the browser session, "restored draft" notice). Here it is in the
  server session (needed for the no-JS form and the server-rendered preview):
  it is lost at logout or restart of the front end, and there is no
  "restored" notice.
- **Custom CSS** is written for one front end's markup. Selectors of the
  Angular hints (`#main-site-header`, `ds-search-results`) do nothing here;
  the hints in the CSS step name plain's selectors. A theme with custom CSS
  published from Angular shows its colours, fonts and layouts here, not its
  custom rules.
- **CSS editor**: a textarea (Angular: CodeMirror with highlighting). Typing
  is previewed after 0.6 s.
- **Preview updates** go through the server (≈50 ms on the demo) instead of
  `postMessage` per keystroke; colour pickers apply on release.
- **Markup**: plain's pages are not Angular's, so the variants are
  re-implemented on plain's HTML. Close, not pixel-identical (see the
  screenshots): the split banner shows the home news text; the mega menu
  spreads the Browse menu; the header keeps plain's quick search field;
  the hero item page uses plain's thumbnail (no larger image); the banner
  photo credit is not shown.
- **News section** (`home.order` "news") is ordered and hidden through
  `[data-ap-section="news"]`: it appears once the news plugin (WP4) renders
  a section with that attribute.

## Screenshots

`look_shots.py` (desktop 1280 and phone 375, light and dark):
16 sets × home / search / item, 13 layouts × the same, Angular dspace-iplweb
(bequiet:8095, published "Awangarda") next to plain with the same published
theme, and the designer's steps. No page is wider than the window at 375 and
768 px with the theme (plain's own search page without the theme still is:
the scope select and the field do not shrink; the theme fixes it for its
pages). No font requests to other hosts.

## Integration notes

- Shared files: `plain.config.mjs` — a comment next to `theme` only.
- `contrib/themes/iplweb` imports `contrib/plugins/iplweb-appearance-designer` (the designer
  needs the theme's renderer and the theme calls the designer's setup).
- `app.appearancePreview(ctx)` (set by the designer) and
  `app.iplwebAppearance` (`render`, `publishedJson`, `seedJson`,
  `allFontFaces`) are the hooks between them; `app.branding` (logo,
  banner URLs) is read if a branding plugin sets it.
- Pages may return `plainLook: true` to stay unthemed (the designer does).
- The end user agreement gate: the e2e scripts accept it when asked and
  remove the acceptance again.
- Other processes see a newly published theme after `SHARED_TTL_MS`.
- Works under the ops plugin's CSP (the theme's head script is a file, font styles are hashed with the page; the frame is same-origin); `look_designer.py` checks that nothing is refused.
