# Running in production

Step-by-step installation (systemd + nginx, or Docker):
[installation.md](installation.md). This page describes the production
settings.

`node src/main.mjs` is enough to try the frontend. For production use the
entry point of the `ops` plugin, `node plugins/ops/serve.mjs`: the same
server, plus cluster mode, graceful shutdown, proxy trust and an access log.
The Docker image runs it.

## Docker

```bash
docker build -t dspace-plain-frontend .
docker run -p 4400:4400 \
  -e REST=http://dspace:8080/server \
  -e PUBLIC_REST=https://repo.example.org/server \
  dspace-plain-frontend
```

Ready images: every `v*` tag of the repository publishes
`ghcr.io/iplweb/dspace-plain-frontend:<version>` and `:latest` (CI).

- `node:22-alpine`, runs as the unprivileged `node` user, the code is owned by
  root (read-only for the app). No build step; a plugin or theme with its own
  `package.json` (core, `contrib/`, `local/`) gets its dependencies installed
  into its directory — among them Mirador's prebuilt bundle for the IIIF
  viewer (`plugins/iiif`, ~2.5 MB, downloaded with `npm pack` during the
  build, so the build needs the npm registry).
- `local/` (your plugins, themes, site content) is copied into the image;
  `local/plain.env` is not: pass settings with `-e`, `--env-file
  local/plain.env` or Compose `env_file:`.
- `HEALTHCHECK` asks `/healthz` (liveness). In an orchestrator also use
  `/readyz`, which fails while the REST API does not answer and while the
  process shuts down.
- `docker stop` sends SIGTERM: requests in progress finish (see below), the
  container exits with 0.

`docker-compose.example.yml` runs plain next to a DSpace 10 backend
(PostgreSQL, Solr, the REST API) behind Caddy: `/server` goes to DSpace,
everything else to plain. Copy it, replace the three `http://localhost:8000`
addresses with the public one, `docker compose up -d --build`.

Behind your own proxy, send the visitor's address and protocol:

```nginx
location / {
    proxy_pass http://127.0.0.1:4400;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

## Settings

Environment variables or `local/plain.env` (see the README, *Configuration*),
or `ops: { … }` in the configuration module, which wins over both (the names
there are in `plugins/ops/settings.mjs`). The general settings are in the
README.

| Variable | Default | Meaning |
|---|---|---|
| `WORKERS` | `1` | worker processes (`node:cluster`); `auto` = one per CPU |
| `TRUST_PROXY` | `loopback` | peers whose `X-Forwarded-For/-Proto/-Host` are used: `loopback`, `private` (also 10/8, 172.16/12, 192.168/16, fc00::/7), addresses and CIDR ranges (comma-separated), `all`, `none`. From other peers these headers are removed. |
| `ACCESS_LOG` | `off` | `json`: one JSON line per request on stdout |
| `ACCESS_LOG_HEALTH` | `0` | also log `/healthz` and `/readyz` |
| `SECURITY_HEADERS` | `1` | `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` |
| `CSP` | `on` | Content-Security-Policy: `on`, `report-only`, `off` |
| `CSP_EXTRA` | — | more sources, e.g. `img-src https://img.example.org; frame-src https://www.youtube.com`; a directive the policy does not set (here `frame-src`) keeps what it falls back to (`'self'` of `default-src`), an empty one is ignored |
| `FRAME_ANCESTORS` | `'self'` | who may put the site in a frame (`'none'`, origins) |
| `REFERRER_POLICY` | `strict-origin-when-cross-origin` | |
| `HSTS_MAX_AGE` | `0` | `Strict-Transport-Security` max-age (seconds) on HTTPS requests; 0 = not sent (usually the proxy's job) |
| `SHUTDOWN_TIMEOUT_MS` | `10000` | how long requests in progress may take after SIGTERM |
| `SHUTDOWN_DELAY_MS` | `0` | wait this long after SIGTERM (with `/readyz` failing) before closing the port, for load balancers |
| `READY_TIMEOUT_MS`, `READY_CACHE_MS` | `2000`, `5000` | `/readyz`: timeout of the REST check, and how long its answer is reused |

Error reporting: see *Error reporting* below.

## Health

| | |
|---|---|
| `GET /healthz` | `200 {"status":"ok",…}` while the process runs |
| `GET /readyz` | `200` when `GET <REST>/api` answers 200; `503` when it does not, or while shutting down |

Neither is logged unless `ACCESS_LOG_HEALTH=1`.

## Cluster mode

`WORKERS=4` starts four worker processes that share the port
(`node:cluster`, round robin). A worker that dies is started again (with a
growing delay when it keeps dying).

- **Page cache and REST cache are per worker.** A page is rendered once per
  worker before all of them serve it from memory; memory use grows with the
  number of workers (`CACHE_MAX` pages each). `app.invalidate()` is passed to
  every worker, so a change made in one is visible in all at once; anything
  else expires after `CACHE_TTL_MS` / `SHARED_TTL_MS`.
- **Sessions of logged-in visitors stay in the worker that created them.**
  Their ids start with `w<worker>.`; a request that arrives at another worker
  is passed to the owner over a Unix socket (in `$TMPDIR/plain-<pid>/`), so
  logins work on every connection. When a worker dies, its sessions are lost
  (the visitors log in again), as with a restart of a single process.
- Several machines or containers: each is its own set of workers with its own
  sessions; the load balancer must keep a logged-in visitor on one of them
  (sticky sessions on the `plain_session` cookie). Anonymous visitors can go
  anywhere.

## Graceful shutdown

On SIGTERM (or SIGINT) each worker: answers `/readyz` with 503, waits
`SHUTDOWN_DELAY_MS`, stops accepting connections, lets requests in progress
finish (their responses close the connection), closes idle keep-alive
connections, after `SHUTDOWN_TIMEOUT_MS` closes what is left, sends queued
error reports, and exits with 0. The cluster primary forwards the signal to
the workers and exits when they are done.

## Access log

`ACCESS_LOG=json`, one line per request:

```json
{"time":"2026-12-07T21:43:29.394Z","method":"GET","path":"/search?query=x","status":200,"bytes":23886,"ms":47.4,"ip":"203.0.113.5","ua":"Mozilla/5.0 …","cache":"miss","rest":8,"worker":0}
```

`ip` is the visitor (see `TRUST_PROXY`); `cache` the page cache state
(`hit`, `stale`, `miss`, `off`, `private`); `rest` the REST requests the page
needed; values of `token`, `password`, `code`, `state`, `email`, `*key*` …
query parameters are replaced by `[redacted]`. Status 499: the client went
away before the answer.

## Security headers and Content-Security-Policy

With `plugins/ops/serve.mjs` (not with `node src/main.mjs`), every response:
`X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, and `X-Frame-Options`
(`SAMEORIGIN` when `FRAME_ANCESTORS` is `'self'`, `DENY` when `'none'`, none
for other values). Every HTML page:

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
style-src-elem 'self' 'sha256-…'; style-src-attr 'unsafe-inline'; img-src 'self' data: https:;
font-src 'self' data:; connect-src 'self' <PUBLIC_REST origin>; media-src 'self' https:; object-src 'none';
base-uri 'self'; form-action 'self' <ANGULAR_URL and LOGIN_URL origins>; frame-ancestors 'self'
```

Pages have no inline scripts: every browser script is a file of the server
(the bundles, page scripts, and the head bundle `/_plain/head.<hash>.js` with
the few lines that must run before the first paint: colour scheme,
accessibility settings, safe mode of the iplweb theme). So `script-src` is
`'self'` without hashes, and a `<script>` injected into a page is blocked.
With `INSTANT_NAV=prefetch` it also has `'inline-speculation-rules'`
([instant-navigation.md](instant-navigation.md)), which allows the
speculation rules and no other inline script.

Inline `<style>` elements (the inlined stylesheet, small page styles) are
allowed by their SHA-256 hashes, which the `ops` plugin computes when the
page is rendered: pages are cached and shared by all anonymous visitors, so
there is no nonce. The policy is cached with the page; error pages get
theirs in the request layer. An injected `<style>` would be hashed too.
What this blocks: inline and injected scripts, event handler attributes
(`onerror=`…), `javascript:` URLs, scripts from other sites, injected
`<base>`, plugins/objects, framing by other sites. It is a second line behind
the escaping of `html` templates and the sanitizer, not a replacement for
them.

`connect-src` includes `PUBLIC_REST`'s origin because the last step of a
Shibboleth, ORCID, OIDC or SAML login fetches the token from the REST API in
the browser ([authentication.md](authentication.md#external-login-methods-shibboleth-orcid-oidc-saml)).

The Mirador page of the IIIF viewer (`/iiif/mirador/index.html`, framed by
item pages) has its own policy: Mirador adds `<style>` elements, so
`style-src` has `'unsafe-inline'` there; `connect-src` and `img-src` allow
`PUBLIC_REST`'s origin and any `https:` site (the IIIF image server named
in the manifests, e.g. Cantaloupe behind `iiif.image.server`). `CSP_EXTRA`
applies to it too: an image server on plain `http:` needs
`CSP_EXTRA=connect-src http://iiif.example:8182; img-src http://iiif.example:8182`.

Analytics (`plugins/cookies`) add their sources by themselves, only while the
backend configures them (the scripts still load only after the visitor's
consent):

| Backend configuration | Added |
|---|---|
| `google.analytics.key = G-…` (GA4) | `script-src https://*.googletagmanager.com`; `connect-src https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com` |
| `google.analytics.key = UA-…` (Universal Analytics) | `script-src` and `connect-src https://www.google-analytics.com` |
| `matomo.enabled = true` | the origin of the tracker URL (`matomo.tracker.url` or `MATOMO_TRACKER_URL`) in `script-src` and `connect-src`, and in `img-src` when it is `http:` |

`google.analytics.key` must be in the backend's `rest.properties.exposed`
(it is by default); the `matomo.*` properties are exposed by DSpace's
`matomo.cfg`.

For plugin authors: no inline `<script>` (it is blocked): use `app.script`,
`app.pageScript` or, for what must run before the first paint,
`app.headScript` ([writing-plugins.md](writing-plugins.md)); pass values in
`data-` attributes. Inline styles work as they are (no nonce to add).
Scripts must not use `onclick=`-style attributes or `eval`; use
`addEventListener` (in the bundle or a page script). `style=""` attributes
are allowed. Images may come from any `https:` site; for other sources (an
embedded video, a CDN) use `CSP_EXTRA`. Map tiles (plugins/geospatial,
`GEO_TILE_URL`) are images too: an `https:` tile server needs nothing, an
`http:` one `CSP_EXTRA="img-src http://tiles.example"`; Leaflet itself is
served by plain, and draws with `style` properties set from script, which the
policy allows. To roll out a stricter policy, try
`CSP=report-only` first and watch the browser console.

## Error reporting

Plugin `contrib/plugins/iplweb-error-reporting` (in the default configuration; does
nothing without a DSN). Same variables as dspace-iplweb:

| Variable | Default | Meaning |
|---|---|---|
| `SENTRY_DSN_FRONTEND`, else `SENTRY_DSN` | — | DSN of the GlitchTip/Sentry project; `off` switches it off |
| `SENTRY_ENVIRONMENT` | `production` | |
| `SENTRY_RELEASE` | `dspace-plain-frontend@<version>` (`+<SOURCE_COMMIT>` when set) | |
| `SENTRY_SERVER_NAME` | host of `PUBLIC_URL` (the site's public address, README), else the machine's name | |
| `SENTRY_BROWSER` | `1` | also report browser errors |
| `SENTRY_BROWSER_SAMPLE_RATE` | `1` | share (0–1) of browser reports forwarded |
| `SENTRY_BROWSER_RATE_LIMIT` | `10` | browser reports per minute and visitor address |
| `SENTRY_BROWSER_GLOBAL_LIMIT` | `60` | browser reports per minute and process |

- **Server** (tag `component=ssr`): a page or endpoint that fails with an
  unexpected error (HTTP 500, level `error`) or because the REST API does not
  answer (503, level `warning`), through the core hook `render.error`; uncaught
  exceptions and unhandled rejections of the process (level `fatal`; the
  process then exits with 1, as Node does without the plugin, and the cluster
  primary / container runtime starts it again). Tags `http.status`,
  `logged_in`; the transaction is the route pattern.
- **Browser** (tag `component=browser`): a few lines in the bundle catch
  uncaught errors and unhandled rejections (at most 5 different ones per page
  view) and post them to `POST /_plain/errors` on this server, which checks
  the origin, applies the limits and the sample rate, drops known noise
  (ResizeObserver, failed fetches, browser extensions…), scrubs and forwards
  them. **The DSN never reaches the browser** (dspace-iplweb puts it into the
  page).
- Sent with `fetch` to the envelope endpoint (`/api/<project>/envelope/`), one
  request per event, no SDK; at most 4 at a time and 100 queued; when the
  server answers 429 sending pauses for the time it asks. The same error is
  sent at most once a minute per process.
- **Privacy** (`scrub.mjs`, the rules of dspace-iplweb's
  `error-reporting.model.ts`): no user, no cookies (`plain_session`, `plain_lang`,
  `DSPACE-XSRF-COOKIE`), no request bodies (so no `_token` or passwords), no
  `Authorization`, `Cookie`, `X-Forwarded-For`, `Referer`, XSRF headers; e-mail
  and IPv4 addresses, bearer tokens, JWTs, `password=`/`*token=`/`secret=`…
  values replaced in messages; in URLs user info, fragments, values of secret
  or personal query parameters and one-time tokens in paths (`/register/…`,
  `/forgot/…`, `/request-a-copy/…`) removed.
- Test: `SENTRY_DSN=… node contrib/plugins/iplweb-error-reporting/send-test.mjs` sends
  one event (*dspace-plain-frontend test error … safe to ignore*, tag
  `test=true`) and prints its id.
- Other plugins can report too: `app.errorReporter?.captureException(error, { tags })`.
