# Logged-in users

Login, sessions and tokens: plugin `plugins/auth` (log in, log out,
forgotten password, registration); the core part is in `src/core/auth.mjs`
and `src/core/server.mjs`. Everything a logged-in user does (account,
MyDSpace, submission, workflow, editing, administration) is built on it; the
plugins are listed in the README (*Logged-in users*). Editing item metadata,
the first of them, is described at the end as an example.

## How it works

- **Login**: `POST /login` (the page `/login` or the menu in the header) logs in
  at DSpace with `POST /api/authn/login` (form fields `user`, `password`), the
  same call dspace-angular makes. Only the password method is supported here;
  other methods DSpace offers (Shibboleth, ORCID, OIDC, SAML) are listed on
  `/login` with a link to dspace-angular (`ANGULAR_URL`).
- **Where the token lives**: the browser gets only an opaque cookie
  `plain_session` (random 256 bits, `HttpOnly`, `SameSite=Lax`, `Secure` behind
  HTTPS — `SECURE_COOKIES=1` or `X-Forwarded-Proto: https`). The DSpace JWT and
  the DSpace CSRF token stay in the session in server memory
  (`createSessionStore`; idle timeout `SESSION_IDLE_MS`, default 8 hours).
  Sessions are lost when the server restarts, and they live in the process
  that created them. In cluster mode (`plugins/ops/serve.mjs`, `WORKERS`) a
  request that reaches another worker is passed to the owner, so this works
  across workers; several machines or containers need sticky sessions on the
  `plain_session` cookie ([deployment.md](deployment.md#cluster-mode)), or a
  shared store in `app.sessions` before the server starts (`get(id)`,
  `create(data)`, `delete(id)`).
- **Token refresh**: like dspace-angular, a token that expires within 5 minutes
  is refreshed (`POST /api/authn/login` with the token) before the request is
  handled. An expired token ends the session.
- **DSpace CSRF**: every changing request to DSpace sends `X-XSRF-TOKEN` and the
  cookie `DSPACE-XSRF-COOKIE`; the pair rotates when DSpace sends a new one
  (it does right after login). See `createDSpaceAuth().send`.
- **Our own forms**: every POST must come from this site (`Origin`, else
  `Referer`), and forms of logged-in users carry `_token` (a per-session
  secret). The login form has no token (anonymous pages are cached and shared),
  only the origin check.
- **Logout**: `POST /logout` with `_token`; logs out at DSpace and deletes the
  session.

## Cache safety

- A request with a live session is never answered from the page cache and its
  page is never stored (`X-Cache: private`, `Cache-Control: private, no-store`).
- A REST client created with the user's token (`createApi({ token })`) ignores
  `{ shared }`: it neither reads nor writes the process-wide REST cache.
- An unknown or ended session cookie is removed (`Set-Cookie` with `Max-Age=0`)
  and the visitor gets the anonymous page.
- After a metadata edit the item's pages are removed from the page cache.
- Anonymous visitors pay one cookie lookup; measured: the same throughput and
  the same REST calls as without these plugins (+1.3 KB HTML: the login menu
  and its CSS).

## Editing item metadata

`/items/<uuid>/edit/metadata` — dspace-angular's "Edit item → Metadata" tab:

- change values and languages, remove values, reorder values within a field,
  add values (field names from the metadata registry as suggestions);
- saved as the JSON Patch dspace-angular sends (`dso-edit-metadata-form.ts`):
  per field replaces at the original place, removes from the highest place,
  adds appended, then moves among the values that stay;
- the item is read with `projection=allLanguages`: the default projection hides
  values in other languages than the request's, while patch indexes count every
  value of a field;
- if somebody changed the item in the meantime, nothing is saved and the form
  shows the item as it is now;
- works without JavaScript (order numbers, "Remove" checkboxes, three empty
  rows for new values); a small inline script adds ↑/↓ buttons and more rows.

The "Edit" menu above item pages appears for logged-in users when DSpace grants
`canEditMetadata` (all the features dspace-angular checks for the item are
fetched in one request, `authorizations/search/objects?type=core.items`). The
other edit tabs (status, bitstreams, relationships, version history, mapper,
curate, access control) are pages of `plugins/edit-item` too.

## Development

The DSpace demo data has accounts like `dspacedemo+admin@gmail.com`; their
password is the one published with the DSpace demo data (`dspace`).

    PORT=4410 REST=http://localhost:8086/server ANGULAR_URL=http://localhost:4100 npm start
    PLAIN_URL=http://localhost:4410 python test/e2e/edit_metadata.py   # needs Playwright

The end-to-end script edits a real item (changes, adds and moves `dc.subject`
values) and then puts it back.
