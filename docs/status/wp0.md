# WP0 — shared prerequisites (status)

Package WP0 of [../parity-iplweb.md](../parity-iplweb.md). API documentation:
[../writing-plugins.md](../writing-plugins.md). Tests: `test/wp0.test.mjs`.

## Done

| Item | What | Where |
|---|---|---|
| P1 | slots `item.actions` (simple + full item page), `community.actions`, `collection.actions` via component `titleRow` (no change to the HTML when no plugin contributes) | `src/layout/index.mjs`, `plugins/item`, `plugins/communities`, `src/layout/layout.css` |
| P1 | component `headerSearch` (the header search form, replaceable by S1) | `src/layout/index.mjs` |
| P1 | hook `render.error` ({ error, status, ctx, req, url }) for 500/503 of pages and unexpected endpoint errors; `app.emit` (no wait, failures logged) | `src/core/server.mjs`, `src/core/app.mjs` |
| P2 | `app.asset(urlPath, fileOrDir)`, `app.assetUrl(path)` (`?v=hash` → immutable), content types, br/gzip once, no traversal (only listed files) | `src/core/assets.mjs`, `src/core/app.mjs`, `src/core/server.mjs` |
| P2 | `app.pageScript(id, file)`, `app.pageStyle(id, file)`; route option / page result `scripts`, `styles`; `ctx.useScript(id)`, `ctx.useStyle(id)` | same + `src/layout/index.mjs` |
| P3 | `plugins/common/sanitize.mjs`: `sanitizeHtml`, `sanitizeNewsHtml`, `safeHtml`, `htmlToText`, `isSafeUrl` (port of `sanitizeNewsHtml`, plus `class` kept by default) | used by home (header, news), footer (core + chrome), info pages, community/collection descriptions, `contrib/themes/forest` — all were `raw()` |
| P4 | `app.invalidate({ site, all, paths, rest })`; `purgeSharedCache(match)` in `src/core/api.mjs`; multi-process behaviour documented | `src/core/app.mjs`, `src/core/api.mjs` |
| P5 | `plugins/common/html-editor/` (`useHtmlEditor(app)`, `htmlEditor(ctx, {…})`): textarea + preview without JS, contenteditable visual editor with toolbar as a page script; texts `ng:iplweb.editor.*` | checked in Chromium (typing, bold, HTML switch, submit) |
| O3 | retry of REST GETs after HTTP 429 (`Retry-After` seconds/HTTP date, else 1, 2… s, jitter), limits via `RATE_LIMIT_*`, 429 never kept in the shared cache, lasting 429 → 503 page; writes never retried | `src/core/api.mjs`, `plain.config.mjs` |
| O4 | `tools/angular-i18n.py --overrides <dir>` applies dspace-iplweb's `<lang>.overrides.json5` (643 pl, 62 en); prefixes `iplweb.`, `rate-limit.` added; `plugins/common/angular-messages.mjs` regenerated | |

## Not done / notes

- P6 (`patchSite`, `isSiteAdmin`) — left to the core / write-foundation owner
  (as planned in parity-iplweb.md).
- The 429 notice dspace-iplweb shows in the browser ("Serwer jest
  przeciążony…") has no counterpart: plain retries on the server, and when it
  gives up the visitor gets the 503 page. The `rate-limit.*` texts are in the
  messages if a plugin wants them.
- Static files are listed at startup; files added to a directory later need a
  restart (C4 `site/` branding: restart after changes, as in dspace-iplweb).
- Defaults of the 429 retry (2 retries, ≤2 s each, ≤3 s total) are longer
  than Angular's SSR limit (1 retry, ≤1 s), because plain renders every page
  on the server and has no browser retry afterwards.
- `test/anonymous.test.mjs` "files go through this server" fails on the
  8089 backend on master too (an item answers 301, data-dependent) — not
  caused by WP0.
