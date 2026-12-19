# Status: ops (WP5 O1 error reporting, production basics)

Branch `ops`. Details: [docs/deployment.md](../deployment.md).

## Done

- **O1/O2 error reporting** (`contrib/plugins/iplweb-error-reporting/`), behaviour of
  dspace-iplweb `docs/error-reporting.md`: same `SENTRY_*` variables, same
  scrubbing rules (ported `error-reporting.model.ts` + `plain_session`,
  `_token`), same noise filters, repeat filter (once a minute), tags
  `component=ssr|browser`, release/environment/server name, `send-test.mjs`.
  Server errors via the core hook `render.error` (pages and endpoints) and
  process-level `uncaughtException`/`unhandledRejection`. Envelope API via
  `fetch`, no SDK. Browser errors through `POST /_plain/errors` (origin check,
  per-visitor and per-process limits, sample rate): the DSN stays on the
  server — deliberately different from iplweb, which publishes the frontend DSN.
- **Health**: `/healthz`, `/readyz` (REST reachability, cached 5 s; 503 while
  draining).
- **Security headers + CSP**: `script-src 'self'` without hashes (pages have
  no inline scripts), SHA-256 hashes of inline styles, computed per render
  and cached with the page; error pages through the request layer; `report-only` mode, `CSP_EXTRA`, `FRAME_ANCESTORS`, HSTS
  option. Checked in Chromium on 20 anonymous and logged-in pages (incl. the
  edit-item page, accessibility settings, scheme switch): no violations.
- **Production entry point** `plugins/ops/serve.mjs`: cluster mode
  (`WORKERS`), sessions routed to their worker (no lost logins), invalidation
  broadcast to all workers, graceful shutdown, `TRUST_PROXY`, JSON access log.
- **Dockerfile** (node:22-alpine, user `node`, healthcheck), `.dockerignore`,
  `docker-compose.example.yml` (DSpace 10 backend + Caddy + plain).
- **Fix 3**: `test/anonymous.test.mjs` follows the 301 of an entity item to
  `/entities/<type>/<uuid>` (Angular's `ItemPageResolver` does the same 301).

## Not done / differences

- No performance transactions (`SENTRY_TRACES_SAMPLE_RATE` is not read): plain
  has no browser navigation to trace and SSR timing is in `Server-Timing`.
- No breadcrumbs (the SDK collects console/HTTP breadcrumbs; here only the
  error, the request and tags are sent).
- No source maps needed: browser code is not minified.
- Security headers on error pages and the access log need `serve.mjs`;
  with `node src/main.mjs` pages still get the CSP and headers from the plugin.
- The compose example uses the official `dspace/dspace:dspace-10_x` images; it
  was validated with `docker compose config`, not started (the image build and
  the container itself were tested against the demo backend).
