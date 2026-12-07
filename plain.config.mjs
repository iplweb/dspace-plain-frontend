// dspace-plain-frontend configuration. Environment variables override the
// values below (see README).

const env = process.env;

export default {
  port: Number(env.PORT ?? 4400),
  host: env.HOST ?? '127.0.0.1',

  // REST API the server calls, and the URL the backend knows itself by
  // (dspace.server.url; used in authorization searches).
  rest: env.REST ?? 'http://localhost:8080/server',
  publicRest: env.PUBLIC_REST ?? env.REST ?? 'http://localhost:8080/server',

  // Name shown in the header and page titles.
  siteName: env.SITE_NAME ?? 'DSpace',
  // Where "Log in" points (e.g. the Angular UI); empty hides the link.
  loginUrl: env.LOGIN_URL ?? '',
  // The dspace-angular UI, for what this frontend does not do yet (other login
  // methods, profile, MyDSpace, the other edit tabs). Empty hides those links.
  angularUrl: env.ANGULAR_URL ?? '',

  // Logged-in visitors (plugins/auth): sessions live in server memory.
  session: { idleMs: Number(env.SESSION_IDLE_MS ?? 8 * 60 * 60 * 1000) },
  // Send logged-in users who have not accepted the end user agreement to it
  // first (dspace-angular's info.enableEndUserAgreement, on by default there).
  endUserAgreement: (env.END_USER_AGREEMENT ?? '1') === '1',
  // Request body limits: urlencoded/multipart form fields, and one uploaded
  // file (streamed to DSpace, never held in memory).
  limits: {
    formBytes: Number(env.FORM_LIMIT_BYTES ?? 1024 * 1024),
    fileBytes: Number(env.UPLOAD_LIMIT_BYTES ?? 512 * 1024 * 1024),
  },
  // Mark the session cookie Secure (behind HTTPS; also set automatically when
  // a proxy sends X-Forwarded-Proto: https).
  secureCookies: env.SECURE_COOKIES === '1',

  // First language is the default.
  languages: (env.LANGUAGES ?? 'en,pl').split(','),

  // Theme: a plugin module that sets colours and may override components.
  // './themes/iplweb/index.mjs' renders the look published by dspace-iplweb's
  // appearance designer (Site field dspace.cms.theme).
  theme: env.THEME ?? './themes/default/index.mjs',
  // Colour scheme offered to visitors: "auto" (follows the system, with a
  // switch), "light" or "dark".
  colorScheme: env.COLOR_SCHEME ?? 'auto',

  // Features. Each is a plugin; remove a line to switch a feature off, add your
  // own modules after them.
  plugins: [
    './plugins/home/index.mjs',
    './plugins/item/index.mjs',
    './plugins/bitstreams/index.mjs',
    './plugins/search/index.mjs',
    './plugins/browse/index.mjs',
    './plugins/communities/index.mjs',
    './plugins/entities/index.mjs',
    './plugins/statistics/index.mjs',
    './plugins/info/index.mjs',
    './plugins/chrome/index.mjs',
    './plugins/auth/index.mjs',
    './plugins/edit-item/index.mjs',
    './plugins/edit-bitstream/index.mjs',
    './plugins/resource-policies/index.mjs',
    './plugins/admin-menu/index.mjs',
    './plugins/edit-community/index.mjs',
    './plugins/edit-collection/index.mjs',
    './plugins/account/index.mjs',
    './plugins/admin-all/index.mjs',
    './plugins/mydspace/index.mjs',
    './plugins/workflow/index.mjs',
    './plugins/submission/index.mjs',
    // Sentry/GlitchTip error reporting: does nothing until SENTRY_DSN is set
    './plugins/iplweb-error-reporting/index.mjs',
    // /healthz, /readyz, security headers, Content-Security-Policy (docs/deployment.md)
    './plugins/ops/index.mjs',
    ...(env.PLUGINS ? env.PLUGINS.split(',') : []),
  ],

  // Cache of rendered pages (anonymous visitors only).
  cache: {
    max: Number(env.CACHE_MAX ?? 2000),
    ttlMs: Number(env.CACHE_TTL_MS ?? 60000),
    staleMs: Number(env.CACHE_STALE_MS ?? 3600000),
  },
  // How long REST data that is the same for everybody (site, browse indexes,
  // configuration properties) is kept in memory.
  sharedTtlMs: Number(env.SHARED_TTL_MS ?? 300000),

  // Reads that REST answers with HTTP 429 (Too Many Requests, a rate limiter
  // in front of it) are retried after Retry-After (or 1, 2… s), within these
  // limits; then the visitor gets the 503 page. RATE_LIMIT_RETRY=0 turns it off.
  rateLimitRetry: {
    enabled: (env.RATE_LIMIT_RETRY ?? '1') === '1',
    maxRetries: Number(env.RATE_LIMIT_MAX_RETRIES ?? 2),
    maxWaitMs: Number(env.RATE_LIMIT_MAX_WAIT_MS ?? 2000),
    totalWaitMs: Number(env.RATE_LIMIT_TOTAL_WAIT_MS ?? 3000),
  },

  // Put the stylesheet inside every page (saves one round trip on the first
  // visit; the CSS is small) instead of a separate cached file.
  inlineCss: (env.INLINE_CSS ?? '1') === '1',

  // Results per page of search and browse pages (dspace-iplweb search.pageSize,
  // DSPACE_SEARCH_PAGESIZE), 1–100.
  pageSize: Math.min(100, Math.max(1, Number.parseInt(env.PAGE_SIZE ?? '10', 10) || 10)),
  // Recent submissions on the home page (homePage.recentSubmissions.pageSize),
  // 0–100; 0 hides the section.
  homeRecent: Math.min(100, Math.max(0, Number.parseInt(env.HOME_RECENT, 10) >= 0 ? Number.parseInt(env.HOME_RECENT, 10) : 5)),
};
