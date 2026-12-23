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
  same call dspace-angular makes. The other interactive methods DSpace offers
  (Shibboleth, ORCID, OIDC, SAML) are buttons on `/login` and in the header
  menu, in the order DSpace lists them; see
  [External login methods](#external-login-methods-shibboleth-orcid-oidc-saml).
  LDAP logs in through the same password form (DSpace tries its methods in
  turn); IP and X.509 are not interactive and are not shown, as in Angular.
- **Two-factor login** (dspace-iplweb's backend with `TWO_FACTOR_KEY`): see
  [Two-factor login](#two-factor-login).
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

## Two-factor login

Code: `plugins/auth/two-factor.mjs` (the second step), `two-factor.js` (security
keys: WebAuthn in the browser), `plugins/account/two-factor.mjs` (settings in the
profile). The backend decides and checks everything; the REST API and the
setup are described in dspace-iplweb's `docs/two-factor.md`. On standard DSpace
nothing of this is shown.

- After a right password of an account with the second step DSpace answers 401
  with a ticket (`X-DSpace-Two-Factor`; `error.twoFactor` of `login()`).
  `POST /login` then shows the form for a code or a security key, which carries
  the ticket, not the password; `POST /login/two-factor` sends it with
  `loginSecondStep()` and starts the session. There is no session before that.
- Codes work without JavaScript; a security key needs it.
- `/profile/two-factor`: an authenticator app (the QR code is drawn as SVG on
  the server), security keys, recovery codes, turning it off. Not shown while
  impersonating.
- *Access control → People*, an account's page: administrators turn the second
  step off for somebody who lost the phone (`/access-control/epeople/<uuid>/two-factor-reset`).
- End-to-end test: `test/e2e/two_factor.py` (real backend, a virtual key).

## External login methods (Shibboleth, ORCID, OIDC, SAML)

Code: `plugins/auth/external.mjs` (server) and `plugins/auth/external-login.js`
(the browser part), `externalLoginUrl` and `adopt` in `src/core/auth.mjs`.

The buttons say dspace-angular's "Log in with …" (`login.form.<method>`). A site
sets its own text with `LOGIN_LABEL_OIDC` (also `_SAML`, `_SHIBBOLETH`, `_ORCID`):
one text for every language, or texts by language, e.g.
`LOGIN_LABEL_OIDC=pl=Zaloguj przez Microsoft 365|en=Log in with Microsoft 365`.

### How DSpace does it

After a login at the provider, DSpace's login filters
(`ShibbolethLoginFilter`, `OrcidLoginFilter`, `OidcLoginFilter`,
`SamlLoginFilter`) cannot hand the JWT over in a header, because the browser
arrives through redirects. They set a temporary cookie `Authorization-cookie`
(`HttpOnly`, `Secure`, `SameSite=None`, `Path=/server/api/authn`) on the REST
API's host and redirect the browser to the UI: Shibboleth to its `redirectUrl`
parameter (host checked against `dspace.server.url` and
`rest.cors.allowed-origins`), ORCID, OIDC and SAML always to `dspace.ui.url`.
dspace-angular then, in the browser and with credentials, calls
`GET /api/authn/status` (`checkAuthenticationCookie`) and
`POST /api/authn/login` without a token (`refreshAuthenticationToken(null)`);
DSpace reads its cookie, answers with the JWT in the `Authorization` header
and deletes the cookie.

This server cannot do those two calls for the browser: the cookie belongs to
the REST API's host and is `HttpOnly`, so only the browser can send it, and
only to `/server/api/authn`.

### What plain does

1. **Start**, `/login/external/<method>?next=…` (a link: no form, no
   JavaScript): reads the methods from `GET /api/authn/status` with our return
   address as `Referer` (what the browser sends Angular's call; DSpace's lazy
   Shibboleth session puts it into the location), turns the location into the
   provider URL as Angular's `getExternalServerRedirectUrl` does (decoded,
   `?redirectUrl=…` replaced by `<site>/login/external/return`), sets the
   cookie `plain_external_login` (a random nonce and the local path to come
   back to; `HttpOnly`, `SameSite=Lax`, 15 minutes) and redirects there.
2. **Back**: Shibboleth returns to `/login/external/return`; ORCID, OIDC and
   SAML return to `dspace.ui.url`, i.e. plain's `/`, which sends a browser
   with a pending login on to `/login/external/return` before the page cache
   (`app.intercept`).
3. **Exchange in the browser**: that page (never cached) runs
   `external-login.js`: `GET /api/security/csrf`, `GET /api/authn/status` and
   `POST /api/authn/login` with `X-XSRF-TOKEN`, all with
   `credentials: 'include'` on `PUBLIC_REST` — the calls Angular makes. The
   token from the `Authorization` response header goes into a hidden field,
   and the form is posted to `POST /login/external` with the nonce.
4. **Session**: the server checks the origin and that the nonce equals the
   one in its cookie (so nobody can log a visitor into another account), checks
   the token with `GET /api/authn/status`, gets its own CSRF pair and starts
   the session as after a password login. The token is never in a URL or a
   log; when something fails the visitor gets `/login` with a message and the
   log says why (DSpace refused the token, a CORS or network error reported by
   the script). When DSpace has no login at all the visitor goes to `/`
   instead (see below).

A failed ORCID login goes to `dspace.ui.url/error?status=401&code=orcid.generic-error`,
which plain shows with Angular's text. ORCID users without an account go
through the registration below.

A failed OIDC login goes to the same page with `code=oidc.<reason>` in DSpace
10.2 and later, and in the DSpace 10.1 of the
[dspace-iplweb](https://github.com/iplweb/dspace-iplweb) stack; plain DSpace
10.1 answers with its own 401 error page instead. plain has its own texts for
the reasons, in English and Polish, because dspace-angular 10.1 has none:

| `code` | Why |
|---|---|
| `oidc.email-missing` | the provider sent no email address (e.g. a Microsoft 365 account without a mailbox; dspace-iplweb only) |
| `oidc.email-unverified` | the provider has not verified the email address (DSpace 10.2) |
| `oidc.account-disabled` | the DSpace account with that address may not log in (dspace-iplweb only) |
| `oidc.registration-disabled` | no DSpace account with that address and `authentication-oidc.can-self-register = false` (dspace-iplweb only) |
| `oidc.generic-error` | anything else (no or expired code, the provider's token or user info endpoint failed, OIDC disabled) |

An `oidc.` reason it does not know gets the generic text. After an `oidc.` or
`orcid.` reason the page also offers *Log in again*, back to where the login
started. A site may name its provider in the texts, in its
`i18n/<lang>.json`: `{ "plain:auth.error-page.oidc.email-missing": "Logowanie
przez Microsoft 365 nie powiodło się: konto nie ma adresu e-mail. Skontaktuj
się z administratorem repozytorium." }`.

A failed or abandoned login must not leave `plain_external_login` behind,
or the next visit to `/` (within its 15 minutes) would detour through the
return page, which Angular never does. It ends wherever DSpace sends the
browser after a failure: `/error` (the ORCID failure above; that page is
therefore never cached, so its `Set-Cookie` cannot reach another visitor),
`/external-login/<token>` (below), and the return page itself when DSpace
has no login in its cookie (SAML failures, and OIDC failures of a DSpace
without the redirect above, end on DSpace's own error response; a visitor
who gave up at the provider): the server then clears the
cookie and sends the visitor to `/` without an error message, as Angular
stays on its home page when there is no DSpace cookie. Only that last case
still shows the return page for a moment.

### ORCID users without an account

Code: `plugins/auth/registration.mjs`. The pages and REST calls of
dspace-angular 10.1 (`external-log-in/`, `external-login-page/`,
`external-login-review-account-info-page/`,
`external-login-email-confirmation-page/`).

When ORCID knows the person but no EPerson has that ORCID iD, DSpace (with
`authentication-orcid.can-self-register = true`) stores a registration of
type `ORCID` (netId = the ORCID iD, first and last name, the e-mail address
if ORCID gives it) and `OrcidLoginFilter` sends the browser to
`dspace.ui.url/external-login/<token>` (`orcid.registration-data.url`).

1. **`/external-login/<token>`** (`GET /api/eperson/registrations/search/findByToken?token=…`;
   404 for an unknown token, logged-in visitors go to `/`) shows what ORCID
   sent and one form with the e-mail address:
   - the address ORCID gave, unchanged: the account is created with
     `POST /api/eperson/epersons?token=…` (email, netid, the registration's
     metadata, `canLogIn`, `selfRegistered`; no password) and the visitor is
     sent to `/login/external/orcid?next=/profile`, i.e. logs in with ORCID
     again, now with an account;
   - another address, or one when ORCID gave none:
     `PATCH /api/eperson/registrations/<id>?token=…` with
     `[{ op: replace|add, path: /email, value: [address] }]`, then
     `/email-confirmation`. DSpace replaces the registration and e-mails a
     link: `/external-login/<new token>` when no account has that address,
     `/review-account/<new token>` (type `VALIDATION_ORCID`) when one has.
   - **Connect to an existing user**: the login methods without ORCID (the
     password form, other external methods) coming back to
     `/review-account/<token>`.

   The page also ends a pending external login (the cookie of step 1 above),
   which otherwise would send the next visit of `/` to the return page.
2. **`/review-account/<token>`**: a `VALIDATION_ORCID` token is enough, an
   `ORCID` token needs a logged-in visitor (Angular's `ReviewAccountGuard`).
   A table of the received and current values (`overrides` in the
   registration metadata) with a checkbox for each value that differs. Saving
   (with Angular's confirmation; without JavaScript a confirmation page)
   sends `POST /api/eperson/epersons/<uuid>?token=…&override=<field>…` as the
   visitor, `<uuid>` being the registration's account or the logged-in user.
   DSpace copies the netId and missing metadata and deletes the token. A
   validated account then logs in with ORCID (`/login/external/orcid?next=/profile`);
   a logged-in user goes to `/profile`.

   One difference to Angular: Angular sends one merge request per overridden
   field, but the first deletes the token, so the next ones fail; plain sends
   the fields as one list (`override=a&override=b`, which DSpace's
   `EPersonRegistrationRestController` accepts).

The links in DSpace's e-mails are built from `dspace.ui.url`, so it must be
plain's address (as for the ORCID return, "forgot password" and
registration). The tokens appear only in those paths (and in the `next`
of "connect to an existing user"); the access log and the error reports
redact them. Not verified against a live ORCID (none in the test set-up);
tested against a fake DSpace (`test/external-registration.test.mjs`).

### Deployment requirement

The same as for dspace-angular, because the browser makes the same calls:

- **plain and the REST API on the same site**: the same host behind one proxy
  (the nginx site from `make configure` serves `/` and `/server/`; this is the
  recommended set-up) or subdomains of one registrable domain
  (`repo.example.org` and `api.example.org`). Across sites browsers treat
  DSpace's cookies as third-party cookies (Safari, Firefox and Chrome's
  tracking protection block them; DSpace's CSRF cookie is `SameSite=Lax`).
- **HTTPS** for the REST API (the cookie is `Secure`; browsers accept it on
  `http://localhost` only), and the REST API at the path `/server` (DSpace
  sets the cookie for `/server/api/authn`).
- **plain is `dspace.ui.url`** for ORCID, OIDC and SAML (DSpace sends the
  browser there). For Shibboleth it is enough that plain's host is in
  `rest.cors.allowed-origins`.
- When plain and REST are different origins (subdomains), plain's origin must
  be in `rest.cors.allowed-origins` (by default it is `${dspace.ui.url}`) with
  `rest.cors.allow-credentials = true` (the default). The `ops` plugin adds
  `PUBLIC_REST`'s origin to the page's `connect-src`.
- **JavaScript** in the visitor's browser for the exchange step. Without it the
  return page says so and offers the password form.

### Why this way (alternatives considered)

- **Exchange on the server**: impossible — the cookie is `HttpOnly` on the
  REST API's host and `Path=/server/api/authn`; even with plain and REST behind
  one host the browser never sends it to plain's own paths. Proxying a path
  under `/server/api/authn/` to plain would make it work without JavaScript,
  but it needs a special nginx rule that intercepts part of DSpace's API and
  breaks as soon as REST moves; it was rejected as fragile.
- **Reading `dsAuthInfo`**: that is dspace-angular's own cookie on the UI's
  domain (its token store), not something DSpace's REST sends; there is no
  backend-side way to get the token other than `POST /api/authn/login` with the
  temporary cookie.
- **Linking to dspace-angular** (what plain did before) leaves the visitor
  logged in to Angular, not to plain.

So the exchange runs in the browser exactly as in Angular, and the token
moves to plain in a same-site form post protected by the origin check and the
nonce. Not verified against a live Shibboleth/ORCID/OIDC/SAML provider (none
in the test set-up); the server part and the browser script are tested
against a fake DSpace (`test/external-login.test.mjs`).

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
  rows for new values); a small script adds ↑/↓ buttons and more rows.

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
