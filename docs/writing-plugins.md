# Writing plugins (and themes)

Everything in dspace-plain-frontend — core pages, features, themes — is a
plugin: a module whose default export has `setup(app)`. This guide covers
plugins for anonymous visitors and themes; pages for logged-in users (forms,
writes, menus) are in [writing-authenticated-plugins.md](writing-authenticated-plugins.md).

```js
// local/plugins/my-plugin/index.mjs
import { html } from '../../../src/core/html.mjs';

export default {
  name: 'my-plugin',
  setup(app) {
    app.route('/hello/:name', async (ctx) => ({ title: 'Hello', body: html`<h1>${ctx.t('hello')} ${ctx.params.name}</h1>` }));
    app.messages({ en: { hello: 'Hello' }, pl: { hello: 'Cześć' } });
  },
};
```

Where plugins live: `plugins/` (core, on by default), `contrib/plugins/`
(optional, come with plain), `local/plugins/` (this installation, not in git).
Enable one by its directory name: `PLUGINS=my-plugin` (comma separated; in
the environment or `local/plain.env`). Names are looked up in `local/`, then
`contrib/`, then `plugins/`, so a copy in `local/plugins/` replaces a plugin
of the same name. An optional feature (`contrib/plugins/`) must do nothing
unless it is listed or configured (`iplweb-error-reporting` is in the default
list but does nothing without `SENTRY_DSN`), and must work against a stock
DSpace: when a metadata field or configuration it reads does not exist, show
nothing.

Rules that keep the site fast: anonymous pages are cached as whole HTML
(`CACHE_TTL_MS`) and must not get bigger or ask REST more; put data that is
the same for everybody in the shared REST cache (`ctx.api.get(path,
ctx.shared)`); add browser JavaScript only where the feature needs it, and big
scripts only on their own pages (see *Page scripts*). No runtime
dependencies in `src/`; a plugin that really needs one keeps its own
`package.json` inside its directory and loads it with `import()` only when
enabled.

Metadata comes with every language (`ctx.api` asks DSpace objects with
`projection=allLanguages`), and communities and collections are named
(`name`) in the visitor's language. To show a field in that language use
`metaIn(dso, field, ctx.lang)` (one value: the visitor's language, else
untagged, else the first) or `metaAllIn(dso, field, ctx.lang)` (the values
in that language with the untagged ones and vocabulary terms, else all) from
`src/core/languages.mjs`; `meta()` and `metaAll()` give the stored order and
every language, as edit pages need.

## Pages, slots, components

- `app.route(pattern, handler, options)` — a page. `handler(ctx)` returns
  `{ title, body, status?, head?, headers?, cacheable?, bodyClass?, scripts?, styles?, ui? }`
  (`ui: true`: a logged-in page with the forms kit's CSS/JS, see
  [writing-authenticated-plugins.md](writing-authenticated-plugins.md))
  or `{ redirect, status? }`. Later registrations win, so a plugin can replace
  a core page. Options: `methods: ['POST']`, `cache: false`, `priority`,
  `scripts`/`styles` (page scripts, below), `varyClient: true` (the page
  renders otherwise for browsers that run JavaScript, `ctx.clientJs`, from
  the `plain_js` cookie; anonymous pages are cached apart for the two).
- Parts of a page: a page script may ask for `?_fragment=<name>` with the
  header `X-Plain-Fragment: <name>` (without it the address redirects to the
  page). `ctx.fragment` is the name (null for a page; the parameter is not in
  `ctx.url`); `ctx.sendFragment(html)` answers with that HTML alone, no
  layout (`X-Robots-Tag: noindex`, cached like pages for anonymous visitors,
  page scripts it asked for in `X-Plain-Scripts`). The live search uses it:
  [live-search.md](live-search.md).
- `app.slot(name, render, { order })` — content in a named place.
  `render(ctx, ...args)` returns `html` (or `''`).
- `app.component(name, render)` — define or wrap a component; the previous
  definition comes as the last argument (`next`). Call components as
  `ctx.c.name(…)`.
- `app.hook(name, fn)` — callbacks (see *Hooks*).
- `app.endpoint(method, path, handler)` — a raw endpoint
  (`handler(req, res, ctx)`), e.g. JSON or a file; `path` may end with `*`.
- `app.messages({ en, pl })`, `app.style(file)`, `app.script(file)` — texts,
  CSS and browser JS of the one bundle every page loads (`{ scope: 'user' }`:
  only pages of logged-in visitors).
- `app.headScript(file)` — a few lines of browser JS that must run before
  the first paint (see *No inline scripts; head scripts*).

`ctx` (handlers, slots, components): `api` (REST as the visitor),
`publicApi`, `shared` (shared-cache option), `params`, `query`, `url`, `lang`,
`t(key, vars)`, `c.<component>`, `slot(name, …)`, `hasSlot(name)`,
`fail(status)`, `redirect(url)`, `config`, `app`, `req`, `route`,
`useScript(id)`, `useStyle(id)`; for logged-in visitors also `user`,
`session`, `can(feature)` and the rest described in the other guide.

`html` escapes everything interpolated; nest `html` templates freely. `raw()`
is for HTML you produced yourself; **HTML typed by people** (metadata,
`dspace.cms.*`, news) goes through the sanitizer (below).

Texts of dspace-angular are available as `ng:<key>` after
`useAngularMessages(app)` (`plugins/common/i18n.mjs`), with dspace-iplweb's
Polish fixes applied (see *Translations*). Use them when Angular has the
label; keep your own en + pl texts in your plugin.

### Slots

| Slot | Arguments | Where |
|---|---|---|
| `head` | page | inside `<head>` |
| `body.start` | page | before the header (logged-in pages only) |
| `header.nav`, `header.tools` | — | header navigation; tools (login/user menu) |
| `header.browse` | — | more `<li>` entries of the Browse menu, after the browse indexes (the geospatial map) |
| `page.top` | page | top of `<main>` (alerts, flash messages) |
| `footer` | — | footer, above the links |
| `footer.links` | — | first in the footer's list of links (Cookie settings) |
| `body.end` | page | after the footer, before the scripts (notices fixed to the window) |
| `home.top`, `home.bottom` | home data (see `home.loaded`) | home page |
| `item.top` | data | above the title row of the simple item page (the IIIF viewer, as Angular's) |
| `item.actions` | data (`data.item`, …) | **title row of item pages** (simple and full view), next to the heading: Share, Cite… buttons |
| `community.actions`, `collection.actions` | dso | **title row of community / collection pages**: Share, Follow… |
| `item.sidebar`, `item.main`, `item.after`, `item.full` | data | item pages |
| `item.places` | data | item pages, where Angular has its geospatial "Related places" field (after the citation; Publication: after the licence; Dataset: after "Referenced by"). An entity type can place any slot with the section `{ kind: 'slot', name }` |
| `search.head`, `search.results` | search data (`objects`, `params`, `page`…) | search results: next to "Now showing"; above the result list (the map view) |
| `community.sidebar`, `community.after`, `collection.sidebar`, `collection.after` | dso | community / collection pages |
| `info.<slug>` | — | after the text of an info page |
| `user.menu` | — | user menu (logged in) |
| `news.actions` | news item | title row of a news page (`iplweb-news`) |
| `mydspace.new-submission` | — | MyDSpace, after the "New submission", "Import" and "Upload" buttons (`<a class="button secondary">`; iplweb-grobid's "New submission from a PDF") |
| `submission.header` | env (the submission: `kind`, `id`, `item`, `collection`, `sections`…) | head of the submission form, inside its one big form. A button `name="_action" value="open:<name>" formnovalidate` saves the form, then opens `/<kind>/<id>/edit/<name>` (a page of your plugin; iplweb-grobid's "Fill from PDF"); `value="open:<name>:<query string>"` opens `/<kind>/<id>/edit/<name>?<query string>` |
| `submission.field.row` | `{ kind, id, sectionId, field, value, index, group }` | in each row of a field of the submission form (not the file editor), after its inputs: `field` as parsed (`key`, `kind`, `metadata`, `readOnly`, `vocabulary`…), `index` the row's position among the field's values (`'N'` in the template of rows added by script), `group` true in a cell of a group row (iplweb-name-suggest's hook and "Find" button) |
| `item.edit.metadata` | item | inside the form of the item metadata editor, after the tables (iplweb-name-suggest's script settings) |

The `*.actions` slots are drawn by the `titleRow` component: without any
contribution the page is exactly the heading (anonymous pages do not change);
with contributions, `<div class="title-row"><h1>…</h1><div class="object-actions">…</div></div>`.
Render buttons or `<details>` menus there; they wrap below the heading on
narrow screens. Data your action needs that the page has already loaded is
in the arguments (do not fetch the object again).

### Components

Core layout: `document`, `header`, `brand`, `languageSwitch`, `headerSearch`, `footer`, `errorPage`,
`breadcrumbs`, `pagination`, `thumbnail`, `itemCard`, `dsoCard`,
`resultList`, `gridCard`, `resultGrid` (the grid view, `?view=grid`), `coverCard`,
`resultCovers` (the covers view, `?view=covers`), `rowCard`, `resultCards` (the cards
view, `?view=cards`), `typeBadge`, `comcolIcon(ctx, dso)` (the icon, SVG markup, on the
sheet of a community or collection without a logo in the covers and cards views; none
by default, contrib `iplweb-portal` gives its home page cards' icons),
`contentUrl` (where a browser loads a bitstream from), `metadataValue`, `field`,
`searchForm`, `titleRow`; item plugin: `itemPage`, `itemFullPage`; home plugin:
`homeNews` (the news on the home page; the dspace theme makes it Angular's banner),
`homeCommunities(ctx, data)` and `homeRecent(ctx, data)` (the top communities and
the recent items, with the home data of `home.loaded`; contrib `iplweb-portal` wraps them);
search plugin replaces `typeBadge`.

- Search view modes: the search plugin's switch shows `app.searchViewModes`
  (list and grid); a plugin adds one with `app.searchViewModes.push({ id, param,
  aliases, label, icon, test })` and draws it through the slot `search.results`
  (plugins/geospatial: the map). The current mode is `data.view` in the search slots.

- `headerSearch(ctx)` — the search form in the header. A quick-search plugin
  replaces it: `app.component('headerSearch', (ctx, next) => html`…`)`, and
  may still call `next(ctx)` for the plain form inside its no-JS fallback.
- Search fields: the query input of `headerSearch`, of `searchForm` (home
  page box, the search page's error page) and of the search page form
  (`/search`, `/search/<configuration>`, community and collection search tabs)
  carries `data-quick-search`: a hook for a script that adds something to every
  site search field (contrib `iplweb-quick-search`: the results dropdown).
  `data-quick-search="page"` marks the search page's own field;
  `data-quick-search-scope="<uuid>"` a fixed scope (community / collection
  tab). A scoped form otherwise has a `scope` field (hidden, or the search
  page's selector). Searches with fixed filters (related items) and the admin
  search (`searchView(ctx, { quickSearch: false })`) have no hook.
- `brand(ctx)` — the site name (or logo) linking to the home page, at the
  start of the header; keep `<a class="brand" href="/">` (other plugins look for it).
- `languageSwitch(ctx)` — the language links in the header (nothing with one
  language); `languageUrl(lang, here)` from `src/layout/index.mjs` gives the URL.
- `titleRow(ctx, heading, slotName, ...args)` — a heading plus a slot of
  actions (see above); use it for your own object pages too.

## Hooks

- `item.loaded` (ctx, data) — after an item page's data is loaded (awaited).
- `home.loaded` (ctx, data) — after the home page's data is loaded (awaited):
  `chrome`, `page`, `communities`, `pageInfo`, `recent`, `header`, `news`. A
  plugin may add its own (`data.myPlugin = …`) or replace the communities; the
  same object is `ctx.home` while the page renders and is passed to the home
  slots and the `homeCommunities` / `homeRecent` components.
- `search.loaded` (ctx, data) — after a search page's results are loaded
  (awaited), before they are drawn: `objects`, `view`, `page` and the rest of
  the search data; also for the results alone (live search). Contrib
  `iplweb-portal` resolves its configuration here for `comcolIcon`.
- `render.error` ({ error, status, ctx, req, url }) — a page or endpoint
  failed unexpectedly (status 500) or the REST API did not answer (503).
  Not called for 404/403/redirects. Called **without waiting**, after the
  error was logged; a failing callback is logged and does not affect the
  page. For error reporting (Sentry/GlitchTip): scrub `ctx.req.headers.cookie`,
  the session cookie, `_token` form fields and tokens in URLs before sending.

`app.runHooks(name, …)` awaits callbacks; `app.emit(name, …)` does not.

## Static files

```js
app.asset('/_plugin/my-theme/fonts', new URL('./fonts/', import.meta.url)); // a directory
app.asset('/_plugin/my-plugin/logo.svg', new URL('./logo.svg', import.meta.url)); // one file
// in a page / component:
html`<link rel="preload" href="${ctx.app.assetUrl('/_plugin/my-theme/fonts/inter.woff2')}" as="font" crossorigin>`
```

- Use URLs under `/_plugin/<plugin-name>/`. Directories are listed once at
  startup (dotfiles skipped); only those files are served, so `..` or
  encoded paths cannot reach anything else. Files added later need a restart.
- Content type from the extension (css, js, json, xml, csl, svg, png, jpg,
  webp, avif, ico, woff/woff2/ttf/otf, pdf, txt, html…).
- Text formats are compressed once (brotli and gzip, on the first request)
  and kept in memory; fonts and images are sent as they are.
- `app.assetUrl(path)` adds `?v=<content hash>`; such URLs are cached by
  browsers for a year (`immutable`), so they change when the file changes.
  The same path without `?v` is cached for an hour. In CSS of the bundle you
  cannot call `assetUrl` — use the plain path, or set a custom property from
  a `head` slot with the versioned URL.

## Page scripts and styles

Big browser code (a designer, an editor) must not go into the bundle every
page loads. Register it as a page script and ask for it only where needed:

```js
app.pageScript('my-designer', new URL('./designer.js', import.meta.url));
app.pageStyle('my-designer', new URL('./designer.css', import.meta.url));
app.route('/admin/designer', handler, { scripts: ['my-designer'], styles: ['my-designer'] });
// or in the page result: { title, body, scripts: ['my-designer'] }
// or while rendering (e.g. inside a component): ctx.useScript('my-designer')
```

The document adds `<link rel="stylesheet">` in the head and
`<script src defer>` at the end of the body, from hashed immutable URLs
(`/_plain/page/<id>.<hash>.js`), precompressed. `ctx.useScript` works for
anything rendered before the document (page bodies, slots, components called
by the handler). Scripts are plain browser JS (no modules, no build step);
the page must work without them.

### No inline scripts; head scripts

Pages have no inline `<script>`: the Content-Security-Policy is
`script-src 'self'` without hashes, so an inline script does not run (an
injected one neither). Browser code goes into a file: `app.script` (the
bundle, deferred), `app.pageScript` (above) or, for what must happen before
the first paint (attributes on `<html>` from `localStorage`: colour scheme,
accessibility settings), `app.headScript`:

```js
app.headScript(new URL('./head.js', import.meta.url));
```

The snippets of all plugins are joined, in registration order, into one
file, `/_plain/head.<hash>.js` (immutable, precompressed), loaded as the
last element of `<head>` without `defer`, so it runs before the body is
painted and after everything the head has (`page.head`, the `head` slot,
stylesheets). A wrapper of the `document` component that adds to `<head>`
something a snippet needs puts it before that script with
`beforeHeadBundle(document, markup)` (`src/layout/index.mjs`; the iplweb
theme does so for its stylesheet). The file is the same on every page:
a snippet that depends on the page reads attributes the server put on
`<html>`, named `data-head-*` (e.g. `data-head-text-size`), and does nothing
without them; instant navigation loads a page in full when its
`data-head-*` attributes differ from the current page's. Keep snippets
small, catch only the errors you expect (blocked storage: `DOMException`).

### Scripts and instant navigation

With `INSTANT_NAV=swap` pages are swapped in without a reload
([instant-navigation.md](instant-navigation.md)): a script that already ran
is not run again and `DOMContentLoaded` does not fire again. Do the per-page
work in `plain.onPage` (from `src/layout/client.js`, always loaded):

```js
(() => {
  document.addEventListener('keydown', onKey); // once, outside: delegated listeners stay
  const onPage = window.plain?.onPage ?? ((fn) => fn(document));
  onPage((root) => {
    // the document, or the part of the page that was replaced: query inside root
    for (const el of root.querySelectorAll('[data-my-widget]')) setUp(el);
    return () => {}; // optional cleanup: timers, maps (plain:unload)
  });
})();
```

No inline `<script>` in page bodies (such a page is loaded in full); a page
whose script cannot work this way marks an element with
`data-instant="reload"`; links that must never be loaded ahead get
`data-no-instant`; a region of `<main>` with `data-instant-region="name"` is
replaced alone when the next page has the same path (search results).
Use `plain.referrer` for the previous page, and keep `history.state` when you
call `history.replaceState`.

Sources from other sites (a script, an API) must be allowed in the page's
Content-Security-Policy: `addCspSources(ctx, { 'script-src': ['https://x.example'] })`
from `plugins/ops/csp.mjs`, before the document is drawn (in a `document`
wrapper or the handler); the policy is cached with the page, so add only what
is the same for every visitor (example: `plugins/cookies`).

## HTML from people: the sanitizer

`plugins/common/sanitize.mjs` (allow-list, no dependencies; port of
dspace-iplweb's `sanitizeNewsHtml`):

```js
import { safeHtml, sanitizeHtml, sanitizeNewsHtml, htmlToText } from '../common/sanitize.mjs';
html`<div class="cms">${safeHtml(metaLang(site, 'dspace.cms.footer', ctx.lang))}</div>`
const clean = sanitizeHtml(form.get('text')); // before saving
```

Keeps paragraphs, headings, lists, quotes, links, images, tables and inline
formatting, and `class` attributes (`{ allowClass: false }` drops them);
drops scripts, styles, frames, forms, event handlers and `style`; links and
images only `http(s)`, `mailto`/`tel` (links) or paths of this site;
`target="_blank"` gets `rel="noopener noreferrer"`. The result is well formed,
so a stray `</div>` in a text cannot break the page. `sanitizeNewsHtml` (or
`{ news: true }`) also turns `h1` into `h2` and drops classes, like
dspace-iplweb's news. `htmlToText` gives plain text (descriptions, meta tags).
Always sanitize when showing (stored values may come from elsewhere).
Sanitizing when saving is a choice: dspace-iplweb's news and site texts do
it; stock DSpace fields (community/collection texts, CMS texts) are saved as
posted, as Angular does. Home, footer, info pages and community/collection
descriptions already use it.

## HTML editor (admin forms)

`plugins/common/html-editor/`: a textarea with the HTML source and a preview,
which a page script turns into a visual editor (toolbar: paragraph style,
bold/italic/underline/strike, lists, link, image, line, clear, undo/redo, and
an HTML switch). Text with markup the visual editor does not support
(classes, styles, `<div>`, tables) opens as source. No dependencies; texts are
dspace-iplweb's `iplweb.editor.*`.

```js
import { htmlEditor, useHtmlEditor } from '../common/html-editor/index.mjs';
setup(app) { useHtmlEditor(app); }
// in a form:
html`${htmlEditor(ctx, { name: 'text', value: current, label: ctx.t('…'), hint: ctx.t('…') })}`
// when saving (or save as posted and sanitize where it is shown):
const text = sanitizeHtml(form.get('text'));
```

The field posts HTML in both modes; the textarea is rewritten only after an
edit in the visual mode, so an unedited text is posted byte for byte. It
loads its script and style only on pages that show it, and sets itself up
again on the `plain:load` document event.

## Markdown (rendering and editor)

Texts dspace-angular shows with its Markdown viewer (CMS texts, the end user
agreement, item abstracts) are Markdown when `markdown.enabled`
(`MARKDOWN_ENABLED=1`), else HTML. `plugins/common/markdown.mjs` renders them
as Angular does (vendored markdown-it, then the sanitizer):

```js
import { markdownViewer, renderMarkdown, markdownEnabled } from '../common/markdown.mjs';
html`<div class="cms">${markdownViewer(ctx, text)}</div>`  // Markdown when enabled, else sanitized HTML
```

`plugins/common/markdown-editor/`: a textarea (the form field) with a
toolbar, Ctrl/⌘+B/I/K and Write / Preview tabs; the preview is rendered by
the server (`POST /_plain/markdown-preview`, logged-in users, form token).
Without JavaScript a "Preview" button posts the form; the page renders it
again with the preview instead of saving:

```js
import { markdownEditor, markdownPreviewOf, useMarkdownEditor } from '../common/markdown-editor/index.mjs';
setup(app) { useMarkdownEditor(app); }
html`${markdownEditor(ctx, { name: 'text', value, label, preview: previewField === 'text' })}`
// POST: const previewField = markdownPreviewOf(form); if (previewField) { /* show the form again, do not save */ }
```

Pass `previewButton: false` in forms that cannot handle the preview post.
Which field gets which editor: [editors.md](editors.md).

## After a write: cache invalidation

Anonymous pages are cached whole, and REST answers that are the same for
everybody (the Site object, browse indexes, configuration) are shared. After
saving something that anonymous pages show, call:

```js
ctx.app.invalidate({ site: true });                  // Site metadata changed (dspace.cms.*, appearance): all pages + shared Site answers
ctx.app.invalidate({ paths: [`/items/${uuid}`] });   // these pages (any query string, any language)
ctx.app.invalidate({ rest: [`/api/core/communities/${uuid}`] }); // shared REST answers containing these strings
ctx.app.invalidate({ all: true });                   // everything
```

Both caches live in the memory of each process. In cluster mode
(`plugins/ops/serve.mjs`, `WORKERS`) `invalidate()` is passed to every
worker, so all of them forget at once. Separate machines or containers are not
told: their shared REST entries expire after `SHARED_TTL_MS` (default 5 min),
and a cached page is re-rendered in the background on the first visit after
`CACHE_TTL_MS` (default 60 s) — so they show the change at the latest about
`SHARED_TTL_MS + CACHE_TTL_MS` after the write (plus one more visit to a
rarely seen page). Lower `SHARED_TTL_MS` if edits must show sooner there.

## REST: retry after HTTP 429

When a rate limiter or bot protection in front of REST answers
`429 Too Many Requests`, reads (`ctx.api.get`) are retried after
`Retry-After` (seconds or an HTTP date) or 1, 2… s, at most
`RATE_LIMIT_MAX_RETRIES` (2) times, each wait at most
`RATE_LIMIT_MAX_WAIT_MS` (2000) and together at most
`RATE_LIMIT_TOTAL_WAIT_MS` (3000) — a longer `Retry-After` gives up at once.
Then the answer is the 429 itself (never kept in the shared cache); a
`DSpaceError` with status 429 thrown by a page becomes the 503 page.
Writes are never retried. `RATE_LIMIT_RETRY=0` turns it off. Like
dspace-iplweb's server-side rendering behaviour (dspace-angular#6365).

## Translations

`plugins/common/angular-messages.mjs` is generated from dspace-angular's
`en.json5`/`pl.json5` with dspace-iplweb's overrides (~640 Polish, ~60
English fixes, and its own `iplweb.*` and `rate-limit.*` keys):

```sh
tools/angular-i18n.py ~/Programowanie/dspace-angular/src/assets/i18n \
  --overrides ~/Programowanie/dspace-iplweb/images/frontend/i18n
```

Do not edit the generated file; add a key prefix to `PREFIXES` in the tool if
you need more of Angular's keys.

## Themes

A theme is a plugin loaded last, selected by its directory name
(`THEME=forest`): `themes/` (core: `dspace`, the default, and `plain`), `contrib/themes/` (`forest`,
`iplweb`), `local/themes/` (yours; looked up first). Start your own from a
copy: `cp -r themes/plain local/themes/my-look`, change `name` in its
`index.mjs`, `THEME=my-look`.

The simplest theme only sets CSS custom properties for light and dark
(`themes/plain/theme.css`: `--bg`, `--surface`, `--text`, `--muted`,
`--link`, `--primary`, `--header-bg`, `--header-text`, `--border`,
`--radius`, `--shadow`, …; optional, with defaults in `src/layout/layout.css`:
`--font`, `--font-heading`, `--width`). Light is `:root`, dark is
`html[data-scheme="dark"]` plus the `prefers-color-scheme: dark` media query
for `auto`.

With the iplweb theme, the home page is one flex column in the theme's
section order; content of other plugins comes last, unless it carries
`data-ap-after="<section>"` (`header`, `banner`, `search`, `news`,
`communities`, `recent`): then it follows that section.

A theme may also wrap components (`contrib/themes/forest`: a band under the header,
coloured item cards), serve fonts and images with `app.asset`, and add slots.
`themes/dspace` (the default) is the bigger example: it replaces `brand`,
`languageSwitch`, `itemCard`, `dsoCard` and `pagination`, wraps `header` and
`field`, self-hosts Nunito, and does the rest (Angular's grid, breadcrumb bar,
banner, result cards of the grid view, Angular's animations) in CSS. Its page
script (`theme.js`) shows how a script stays idempotent and runs again on the
`plain:load` event that a page swap dispatches.
Wrap rather than replace where you can (`next(ctx, …)`), so other plugins'
changes survive. Self-hosted fonts: `app.asset('/_plugin/<theme>/fonts', dir)`
and an `@font-face` in the theme's CSS pointing to `/_plugin/<theme>/fonts/…`.

## Tests

`node --test test/*.test.mjs`. Use `test/helpers/fake-dspace.mjs` (a fake
REST API with per-route handlers and a request log) and start a site from
`createApp` + `createServer` with only the plugins you need —
`test/wp0.test.mjs` shows static files, page scripts, slots, hooks, cache
invalidation and the editor; `test/anonymous.test.mjs` runs against a real
backend (`REST=…`).
