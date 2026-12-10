# Writing plugins for logged-in users

Plugins for logged-in users (submission, MyDSpace, editing, administration)
are built on the same plugin API as the anonymous pages (see "Plugins" in the
README), plus the foundation described here: REST writes, form and upload
parsing, the forms kit, menus driven by authorizations, and account
features. `contrib/plugins/example-admin-page` is a complete small example that uses
almost all of it. Enable it with `PLUGINS=example-admin-page`.

The rule throughout: **call DSpace REST exactly as dspace-angular 10.1 does.**
Use the same endpoints, the same bodies and the same JSON Patch operations.
Look up the Angular data service (`src/app/core/data/*.service.ts`) and the
component that calls it before you write a request.

## A page

```js
app.route('/admin/thing', async (ctx) => {
  await ctx.requireFeature('administratorOf');   // anonymous -> /login?next=…, no feature -> 403
  if (ctx.req.method !== 'POST') {
    return { title: 'Thing', body: html`…` };
  }
  const form = await ctx.readForm();             // Origin + _token checked, size-limited
  …
  ctx.flash('Saved.', 'success');
  ctx.redirect('/admin/thing');                  // 303: POST-redirect-GET
}, { methods: ['POST'], cache: false });
```

- Logged-in pages are never put in the page cache. `cache: false` makes that
  explicit for pages that are always personal.
- `ctx.requireLogin()` returns the session or redirects to `/login?next=…`.
- `ctx.fail(status, message)` and `ctx.redirect(location, status = 303, headers)`
  both throw. Nothing after them runs.
- `ctx.user` is `{ uuid, email, name, language, agreed }`. While an
  administrator impersonates someone, `ctx.user` is that person (with
  `impersonatedBy`), and `ctx.realUser` is the administrator.
- `app.guard(async (ctx, route) => …)` runs before every page handler. It can
  redirect or fail. The end user agreement gate is a guard.
- `app.prefetch((ctx) => promise | null)` starts, for a logged-in visitor's
  GET page (not forms, not fragments), a REST request that the page will make
  anyway, at the start of the request. It then runs alongside the guards and
  the handler instead of after them. Call the same client with the same URL
  as the code that needs the answer: a client answers a repeated URL from the
  first call. Return `null` when the page does not need it. Errors are
  logged and seen again by that code.
- `app.intercept((req, url) => path | null)` runs for anonymous page requests
  *before the page cache* (guards do not run for cached pages). Keep it
  synchronous and cheap, e.g. a cookie test. The external login uses it to
  send a browser that comes back from the provider to `/` on to
  `/login/external/return`.

## REST

`ctx.api` is the REST client of the current user. It sends the JWT and the
CSRF pair, plus `X-On-Behalf-Of` while impersonating. `ctx.publicApi` is the
anonymous client. Use it with `ctx.shared` for data that is the same for
everybody.

| Call | Body |
|---|---|
| `api.get(path, opts)` | — |
| `api.post(path, json, opts)` | JSON (`opts.form`, `opts.uriList`, `opts.multipart` instead) |
| `api.put(path, json, opts)` | JSON |
| `api.patch(path, operations, opts)` | `application/json-patch+json` |
| `api.del(path, opts)` | — |
| `api.uriList(method, path, uris, opts)` | `text/uri-list` (one URI per line), e.g. mapping items, adding group members |
| `api.upload(path, parts, { method = 'POST' })` | multipart, streamed; part: `{ name, value }` or `{ name, filename, type, stream \| data }` |
| `api.send(method, path, opts)` | any: `{ json \| patch \| uriList \| form \| multipart \| body + contentType, headers, timeoutMs }` |
| `api.sendOrThrow(method, path, opts)` | as `send`, but throws the `DSpaceError` |

Writes return `{ status, ok, body, headers, location, error }` and do not
throw on HTTP errors. `error` is a `DSpaceError(status, message, body)`.
`error.formMessage(ctx.t)` gives DSpace's own message, or a translated
generic one (`api.error.<status>`) when DSpace says only "An exception has
occurred". Network failures and timeouts do throw.

CSRF is handled for you. Every write carries `X-XSRF-TOKEN` plus the
`DSPACE-XSRF-COOKIE` cookie. A rotated token (`DSPACE-XSRF-TOKEN` response
header) is stored in the session. A 403 because of a stale token is retried
once with the new token, when the body can be sent again (everything except
streamed uploads).

`api.objectUri('/core/items/<uuid>')` builds an object URL on `PUBLIC_REST`
(the URL DSpace knows itself by), as DSpace expects it in uri-lists and in
authorization searches.

Authorizations: `objectFeatures(api, 'core.items', uuid, ['canEditItem', …])`
from `src/core/authz.mjs` returns the granted features of one object as a
Set, in one request. `uriFeatures(api, uri, features)` does the same by URI.

## Forms

`ctx.readForm({ checkToken = true, maxBytes })` returns URLSearchParams. It
reads `application/x-www-form-urlencoded`, and `multipart/form-data` without
files (empty file inputs are dropped). It checks that the post comes from this
site (Origin, else Referer) and that `_token` is the session's form token.
Over the limit (`limits.formBytes`, 1 MB by default) gives 413.

`validate(form, rules, t)` from `src/ui/forms.mjs` returns `{ values, errors }`.
The rules are `required`, `email`, `minLength`, `maxLength`, `pattern`,
`equals: 'otherField'`, `check: (value, values) => key | null`, `message`
(the key to use instead), `trim` (on by default), and `multiple` (all
non-empty values as an array). Errors are translated texts, so pass them
straight to the kit:

```js
const { values, errors } = validate(form, {
  name: { required: true, maxLength: 200 },
  email: { required: true, email: true },
}, ctx.t);
if (Object.keys(errors).length) {
  return formPage(ctx, { values, errors, status: 422 }); // same page, values and errors
}
```

### The forms kit (`src/ui`)

These are components, so a theme can replace them. Their CSS and JS go into
the **logged-in bundle** (`/_plain/user.<hash>.css|js`), which anonymous pages
never load. An anonymous page that uses the kit, such as `/forgot/<token>`,
returns `ui: true` in its page object.

| Component | Options |
|---|---|
| `uiForm(o)` | `action, method, upload (multipart), body, error, errors {name: text}, submit, cancel, actions, class, id`. Puts `_token` first. |
| `uiErrors(errors, error)` | error summary linking to the fields |
| `uiText(o)` | `type` text/email/password/tel/url/number/search/hidden. Passwords are never echoed. |
| `uiTextarea(o)`, `uiSelect(o)`, `uiCheckbox(o)` | `options: [[value, label]] \| [{value, label}]`, `empty`, `multiple`, `checked` |
| `uiDate(o)` | `partial: true` accepts DSpace dates `YYYY`, `YYYY-MM`, `YYYY-MM-DD` |
| `uiFile(o)` | `accept, multiple, maxBytes` (checked in the browser) |
| `uiRepeatable(o)` | `name, label, values, extra, field(ctx, {name, value, index, id})`. Rows of one field; "Add more"/"Remove" with JS. |
| `uiDangerButton(o)` | `label, confirm, name, value, formaction`. With JS a browser dialog adds `_confirm=1`. |
| `uiConfirm(o)` | returns a **page**: the same fields again plus `_confirm=1` (for posts without JS) |
| `uiTable(o)` | `columns: [{key, label, sort, render(row, ctx)}], rows, sort, page` (DSpace `page` object) |
| `uiTabs(tabs, o)` | `[{href, label, current, external}]` |

Every field takes `name, label, value, error, hint, required, id,
placeholder, autocomplete, disabled, readonly, attrs`. The id is
`fieldId(name)` (`f-…`).

A destructive action is a form with a `uiDangerButton`. The handler checks
`confirmed(form)`:

```js
const form = await ctx.readForm();
if (!confirmed(form)) {
  return ctx.c.uiConfirm({ title: 'Delete', message: `Delete ${name}?`, fields: form, cancel: back });
}
await ctx.api.del(…);
```

`listParams(ctx.query, { size, maxSize, sortable: ['dc.title'], sort })`
returns `{ page, size, sort, rest }`. `rest` is the REST query string
(`page=…&size=…&sort=…`). The sort field is accepted only from `sortable`.

Flash messages: `ctx.flash(text, kind)`, where kind is `success`, `error`,
`warning` or `info`. The message is shown on the next page.

## Uploads

```js
for await (const part of ctx.readMultipart()) {
  if (part.filename) {                       // a file: read part.stream (or leave it: skipped)
    const r = await ctx.api.upload(`/api/core/communities/${uuid}/logo`, [
      { name: 'file', filename: part.filename, type: part.type, stream: part.stream },
    ]);
  } else {
    // part.name, part.value
  }
}
```

The file goes from the browser to DSpace chunk by chunk and is never held in
memory. Read a file part before asking for the next one. `_token` must come
before the first file (`uiForm` puts it first), otherwise you get 403.
Limits: `limits.fileBytes` (512 MB, `UPLOAD_LIMIT_BYTES`) per file and
`limits.formBytes` per field. Over a limit gives 413, and the upload to DSpace
is aborted. To send a file you have in memory, use `{ name, filename, type,
data: Buffer }`.

## Menus

```js
app.menu('admin', { id: 'registries_metadata', href: '/admin/registries/metadata' });
```

`app.menu(menuId, entry)` adds an entry, or changes one with the same id.
Fields:

| Field | Meaning |
|---|---|
| `id` | unique in the menu. Use Angular's menu ids. |
| `label` | message key (`ng:` keys come from Angular's en/pl texts) |
| `href` | local link (string or `(ctx) => string`) |
| `angular` | path in dspace-angular, used while there is no `href` (`ANGULAR_URL`; marked ↗) |
| `feature` / `anyFeature` | site features needed (all / any). All site features of a page are fetched in **one** request. |
| `config` | `{ property, value }`: DSpace configuration property that must be set |
| `script` | DSpace script that must exist (`/api/system/scripts/<name>`, cached per session) |
| `when(ctx, can)` | any other condition |
| `parent`, `order`, `icon` | grouping. A group without visible children is hidden, as in Angular. |

Setting `href` removes `angular`. **This is how the next plugins take over an
entry.** Do not register a second entry.

Menus: `admin` (the sidebar, `plugins/admin-menu`) and `user` (the header user
menu: `profile`, `mydspace`, `subscriptions`). Admin ids, in Angular's order:
`new` (`new_community`, `new_collection`, `new_item`, `new_process`,
`services_new`), `edit` (`edit_community`, `edit_collection`, `edit_item`),
`import` (`import_metadata`, `import_batch`), `export` (`export_metadata`,
`export_batch`), `notifications` (`quality-assurance`,
`notifications_publication-claim`), `access_control`
(`access_control_people`, `access_control_groups`, `access_control_bulk`),
`admin_search`, `reports` (`reports_collections`, `reports_queries`),
`registries` (`registries_metadata`, `registries_format`), `curation_task`,
`processes`, `workflow`, `health`, `system-wide-alert`, `coar_notify`
(`notify_dashboard`, `services`), `audit`, `edit-cms-metadata`,
`edit-user-agreement`.

With the default plugins every entry is a local page. An entry links to
Angular (↗, with `ANGULAR_URL`) only when the plugin that implements it is
not loaded.

In a page: `await ctx.can('canManageGroups')`, `await ctx.features()` (a
Set), `ctx.menu('admin')` (resolved entries, after `ctx.loadMenus()`, which
the layout calls for logged-in visitors). To add a feature to the single
request without a menu entry: `app.siteFeatures('canSeeQA')`.

### Choosing a community / collection / item

Angular asks in a modal (shared/dso-selector). Here it is a page,
`/select/<purpose>?query=…`, and the menu entries link to it.

```js
app.selector('edit-collection', { target: (ctx, dso) => `/collections/${dso.uuid}/edit` });
```

`app.selector(purpose, def)` (from `src/ui`) merges into the existing
definition. `plugins/admin-menu` registers the purposes `new-community`,
`new-collection`, `new-item`, `edit-community`, `edit-collection` and
`edit-item`. Their searches are the ones Angular uses: findAddAuthorized,
findSubmitAuthorized, findAdminAuthorized and findEditAuthorized, with a page
size of 10. admin-menu points their targets to Angular, except edit-item
(`/items/<uuid>/edit`); the plugins that implement the pages change only
`target` (and `top` for new-community): `edit-community` (new and edit
community), `edit-collection` (new and edit collection), `submission`
(new item → `/submit`). With the default plugins all of them are local.

## Account (`plugins/account`)

- `/profile`: name, phone, language, and a password change with the current
  password. The operations are the ones Angular sends: metadata via the same
  JSON Patch as its DSOChangeAnalyzer, and the password as
  `{op:'add', path:'/password', value:{new_password, current_password}}`.
- Researcher profile (`researcher.mjs`): a card on `/profile` when the
  backend exposes `researcher-profile.entity-type`. "Create new" first looks
  for person items to claim (discovery configuration `eperson_claims`,
  `person.email:<email>`) and lists them on `/profile/researcher/claim`;
  otherwise `POST /api/eperson/profiles`. Public/private is
  `PATCH /visible`, delete asks for a confirmation. The ORCID page of the
  profile item is in `plugins/edit-item/orcid.mjs` (`/items/<uuid>/orcid`):
  ORCID sends the user back there with `?code=…`, so the redirect URI
  registered at ORCID must allow this site (`PUBLIC_URL`, or the Host and
  `X-Forwarded-Proto`/`-Host` of the request).
- `/forgot/<token>` and `/register/<token>`: the pages behind the e-mail links
  (`dspace.ui.url` must point here). They log the user in afterwards.
- End user agreement: a logged-in user who has not accepted it is redirected
  to `/info/end-user-agreement` on any GET page. Exempt are `/info/*`,
  `/login`, `/logout`, `/forgot`, `/register` and `/_plain/*`. Turn it off
  with `END_USER_AGREEMENT=0`. E2E scripts must accept the agreement and
  remove it again (see `test/e2e/profile.py`).
- Impersonation: `ctx.c.impersonateButton(eperson, { next })` renders the
  button, for example on the e-people page. Before showing it, call
  `await app.canImpersonate(ctx, uuid)`, which checks the `loginOnBehalfOf`
  feature on that EPerson. While impersonating, every REST call sends
  `X-On-Behalf-Of`, and a banner with "Stop impersonating" is shown.
  `webui.user.assumelogin` must be on in DSpace.
- `/subscriptions`: list, change the frequency, delete.

## Things to know

- **DSpace logout invalidates every token of the account**, including other
  browsers and scripts logged in as the same user. A test that logs out must
  log in again before cleaning up.
- `ctx.dspace` no longer exists. Use `ctx.api`.
- Slots for logged-in pages: `body.start` (before the header, holds the admin
  sidebar), `page.top` (holds the impersonation banner), `user.menu`, and
  `info.<slug>` (after the text of an info page).
- Test with `node:test` against a fake DSpace: `test/helpers/fake-dspace.mjs`
  provides CSRF, login, per-route handlers and a log of every request.
  `test/foundation.test.mjs` and `test/account.test.mjs` show how.
- Test objects on the shared backend go only in the community
  "plain-frontend tests". Revert every change to existing data.

## Writing to the Site object

`plugins/common/site-admin.mjs` holds the helpers for plugins that store
content in the Site object (the dspace-iplweb `dspace.cms.*` fields): the
news, the site texts and any later editor.

```js
// local/plugins/my-text/index.mjs
import { html } from '../../../src/core/html.mjs';
import { replaceSiteField, requireSiteAdmin, useSiteAdmin } from '../../../plugins/common/site-admin.mjs';

export default {
  name: 'my-text',
  setup(app) {
    useSiteAdmin(app); // the administratorOf feature + the shared messages
    app.route('/admin/my-text', async (ctx) => {
      await requireSiteAdmin(ctx);           // login, then 403 for non-administrators
      if (ctx.req.method === 'POST') {
        const form = await ctx.readForm();   // URLSearchParams
        const result = await replaceSiteField(ctx, 'dspace.cms.my-text',
          [{ value: form.get('text'), language: ctx.lang }]);
        if (!result.ok) {
          return { title: 'My text', status: result.status, body: html`<p class="error">${result.message}</p>` };
        }
        ctx.flash('Saved', 'success');
        ctx.redirect('/admin/my-text');      // throws: POST-redirect-GET
      }
      return { title: 'My text', ui: true, body: html`…the form…` };
    }, { methods: ['GET', 'POST'], cache: false });
  },
};
```

- `isSiteAdmin(ctx)`: `false` for anonymous visitors; otherwise the
  `administratorOf` feature on the Site (through `ctx.can` when the feature is
  registered, else a direct `/api/authz/authorizations` lookup). Use it to show
  administrator-only content (e.g. hidden news) on public pages. Those pages
  are cached only for anonymous visitors, so this is safe.
- `requireSiteAdmin(ctx)`: login first, then 403.
- `loadSite(ctx)`: a fresh Site with `projection=allLanguages`, read with the
  user's token and never from the cache. **Always build a write from this
  copy**, not from `loadChrome(ctx).site`: the shared cache may be up to
  `SHARED_TTL_MS` old, and remove + add from stale data would drop another
  administrator's change.
- `siteFieldOperations(site, field, values)`: the JSON Patch dspace-iplweb
  uses: `remove` of the whole field (only when it exists; DSpace answers 422
  otherwise), then one `add` per value with `language` (`null` when empty).
  Keep values you cannot parse: pass them through unchanged.
- `patchSite(ctx, ops, { site })`: sends the patch. On success it calls
  `app.invalidate({ site: true })`, so public pages show the change at once in
  this process (others within `SHARED_TTL_MS`). On 400/422 it checks which
  fields of the patch are missing from the metadata registry and returns
  `{ ok: false, missingFields, message }` with "This DSpace has no metadata
  field …": a stock DSpace without the iplweb registry gets a clear error, not
  a generic one. Other errors give `message` from `error.formMessage(t)`.
- `replaceSiteField(ctx, field, values)`: `loadSite` + `siteFieldOperations`
  + `patchSite` in one call.
- `missingSiteFields(ctx, fields)`: the fields absent from the registry
  (shared-cache lookups), e.g. to disable an editor before the user types.
- `languageLabel(code)`: the language names of Angular's language menu, for
  per-language tabs.
