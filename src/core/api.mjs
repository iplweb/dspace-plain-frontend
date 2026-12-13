// DSpace REST client.
//
// One client per page render: requests are deduplicated within the render and
// counted (X-Rest-Calls). Requests for data that is the same for every visitor
// (site, browse indexes, configuration) can be kept in a process-wide cache with
// { shared: <ms> }, so most pages ask REST only for their own data.
//
// Writes (post/put/patch/del/upload) carry DSpace's CSRF pair: the header
// X-XSRF-TOKEN and the cookie DSPACE-XSRF-COOKIE with the same value. The pair
// lives in a holder object ({ token, cookie }) that is updated in place when
// DSpace sends a new one (DSPACE-XSRF-TOKEN response header), exactly like
// dspace-angular's XSRF interceptor. A logged-in visitor's holder is the one
// in the session; anonymous writes share one holder per REST base.

import { allLanguagesUrl, localizeNames } from './languages.mjs';
import { encodeMultipart } from './multipart.mjs';

const sharedCache = new Map();
/** At most this many shared responses; past it the expired go first, then the oldest. */
let sharedCacheMax = 5000;

/** Changes the size limit of the shared cache (tests; a large repository's thumbnails). */
export function setSharedCacheMax(max) {
  sharedCacheMax = max;
}

function rememberShared(url, entry) {
  sharedCache.delete(url); // re-inserted: the newest
  sharedCache.set(url, entry);
  if (sharedCache.size <= sharedCacheMax) {
    return;
  }
  const now = Date.now();
  for (const [key, value] of sharedCache) {
    if (value.until <= now) {
      sharedCache.delete(key);
    }
  }
  for (const key of sharedCache.keys()) {
    if (sharedCache.size <= sharedCacheMax) {
      break;
    }
    sharedCache.delete(key); // a Map iterates in insertion order: the oldest first
  }
}

/** Number of process-wide cached REST responses (for tests). */
export function sharedCacheSize() {
  return sharedCache.size;
}

/** Forgets all process-wide cached REST responses. */
export function clearSharedCache() {
  sharedCache.clear();
}

/** Forgets the process-wide cached REST responses whose URL matches. */
export function purgeSharedCache(match) {
  for (const url of [...sharedCache.keys()]) {
    if (match(url)) {
      sharedCache.delete(url);
    }
  }
}

/**
 * Retrying of reads that get HTTP 429 (Too Many Requests) from a rate limiter
 * or bot protection in front of the REST API, like dspace-iplweb's
 * RateLimitInterceptor (dspace-angular#6365) does during server-side
 * rendering: the wait comes from Retry-After (seconds or an HTTP date), else
 * 1, 2, 4… s, plus a little jitter. A Retry-After longer than maxWaitMs, or
 * waits over totalWaitMs, give up at once. Every wait delays the page, so
 * the limits are small. Only GET (reads) are retried, never writes.
 */
export const RATE_LIMIT_DEFAULTS = { enabled: true, maxRetries: 2, maxWaitMs: 2000, totalWaitMs: 3000 };
const RATE_LIMIT_JITTER_MS = 250;

/** Milliseconds a Retry-After header asks to wait, or null (missing or unreadable). */
export function retryAfterMs(value, now = Date.now()) {
  const text = (value ?? '').trim();
  if (/^\d+$/.test(text)) {
    return Number(text) * 1000;
  }
  if (/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(text)) {
    const at = Date.parse(text);
    return Number.isNaN(at) ? null : Math.max(0, at - now);
  }
  return null;
}

/** How long to wait before retry number `attempt` (0-based), or null to give up. */
export function rateLimitWait(attempt, retryAfter, waited, limits, jitter = Math.random() * RATE_LIMIT_JITTER_MS) {
  if (!limits.enabled || attempt >= limits.maxRetries) {
    return null;
  }
  const asked = retryAfterMs(retryAfter);
  if (asked !== null && asked > limits.maxWaitMs) {
    return null; // the server asks for longer than a page may wait
  }
  const base = asked ?? Math.min(1000 * 2 ** attempt, limits.maxWaitMs);
  const left = limits.totalWaitMs - waited;
  if (base > left) {
    return null;
  }
  return Math.min(base + jitter, limits.maxWaitMs, left);
}

/** Error with the HTTP status and message DSpace answered with. */
export class DSpaceError extends Error {
  /**
   * @param {number} status
   * @param {string} [message] DSpace's message ("message" of its error body)
   * @param {any} [body]       the parsed error body
   */
  constructor(status, message, body) {
    super(message || `DSpace answered ${status}`);
    this.status = status;
    this.body = body;
  }

  /**
   * Text for a form: DSpace's own message when it says something, else the
   * translated generic one for the status (keys "api.error.<status>",
   * "api.error"). Pass ctx.t.
   */
  formMessage(t) {
    const generic = !this.body?.message || /^An exception has occurred|^Internal Server Error/i.test(this.body.message);
    if (!generic) {
      return t ? t(this.body.message) : this.body.message; // Angular translates the message too
    }
    if (!t) {
      return this.message;
    }
    const key = `api.error.${this.status}`;
    const text = t(key);
    return text === key ? t('api.error', { status: this.status }) : text;
  }
}

/** The last non-empty value DSpace set for a cookie (it first deletes the old one, then sets the new one). */
export function setCookieValue(headers, name) {
  let value = null;
  for (const line of headers.getSetCookie?.() ?? []) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    if (pair.slice(0, i).trim() === name && pair.slice(i + 1).trim()) {
      value = pair.slice(i + 1).trim();
    }
  }
  return value;
}

/** Takes a rotated CSRF token from a DSpace answer into the holder; true if it changed. */
export function updateCsrf(csrf, response) {
  const token = response.headers.get('dspace-xsrf-token');
  const cookie = setCookieValue(response.headers, 'DSPACE-XSRF-COOKIE');
  const before = csrf.token;
  if (token) {
    csrf.token = token;
  }
  if (cookie) {
    csrf.cookie = cookie;
  } else if (token && (!csrf.cookie || before !== token)) {
    csrf.cookie = token;
  }
  return Boolean(token) && token !== before;
}

/** A fresh CSRF pair (GET /api/security/csrf) put into `csrf` (a new holder if not given). */
export async function fetchCsrf(rest, csrf = { token: null, cookie: null }, timeoutMs = 15000) {
  const response = await fetch(`${rest}/api/security/csrf`, { signal: AbortSignal.timeout(timeoutMs) });
  await response.arrayBuffer();
  updateCsrf(csrf, response);
  if (!csrf.token) {
    throw new DSpaceError(response.status, 'DSpace did not send a CSRF token');
  }
  return csrf;
}

const anonymousCsrf = new Map();

/** The CSRF holder shared by all anonymous writes to one REST base. */
export function anonymousCsrfFor(rest) {
  if (!anonymousCsrf.has(rest)) {
    anonymousCsrf.set(rest, { token: null, cookie: null });
  }
  return anonymousCsrf.get(rest);
}

/** Parses a DSpace answer body (JSON, or the servlet container's HTML error page -> null). */
export function parseBody(text) {
  return parseJson(text);
}

/** A DSpaceError from a fetch Response (reads the body). */
export async function errorFrom(response) {
  const body = parseJson(await response.text());
  return new DSpaceError(response.status, body?.message || response.statusText, body);
}

/**
 * Encodes the body options of a write into { body, contentType, replayable }.
 *   json      any JSON value                -> application/json
 *   patch     JSON Patch operations         -> application/json-patch+json
 *   uriList   URI or array of URIs          -> text/uri-list (one per line)
 *   form      URLSearchParams or object     -> application/x-www-form-urlencoded
 *   multipart parts (see encodeMultipart)   -> multipart/form-data, streamed
 *   body      string/Buffer/stream + contentType, sent as is
 */
export function encodeBody(opts = {}) {
  if (opts.json !== undefined) {
    return { body: JSON.stringify(opts.json), contentType: 'application/json', replayable: true };
  }
  if (opts.patch !== undefined) {
    return { body: JSON.stringify(opts.patch), contentType: 'application/json-patch+json', replayable: true };
  }
  if (opts.uriList !== undefined) {
    const uris = Array.isArray(opts.uriList) ? opts.uriList : [opts.uriList];
    return { body: uris.join('\n'), contentType: 'text/uri-list', replayable: true };
  }
  if (opts.form !== undefined) {
    const form = opts.form instanceof URLSearchParams ? opts.form : new URLSearchParams(opts.form);
    return { body: form.toString(), contentType: 'application/x-www-form-urlencoded', replayable: true };
  }
  if (opts.multipart !== undefined) {
    const { body, contentType } = encodeMultipart(opts.multipart);
    return { body, contentType, replayable: false };
  }
  if (opts.body !== undefined) {
    const replayable = typeof opts.body === 'string' || Buffer.isBuffer(opts.body);
    return { body: opts.body, contentType: opts.contentType ?? null, replayable };
  }
  return { body: undefined, contentType: null, replayable: true };
}

/**
 * @param {object} options
 * @param {string} options.rest        REST base the server calls, e.g. http://localhost:8080/server
 * @param {string} [options.publicRest] REST base the backend knows itself by (authorization "uri=")
 * @param {number} [options.timeoutMs]
 * @param {number} [options.uploadTimeoutMs] for streamed bodies (uploads)
 * @param {object} [options.headers]    sent with every request (e.g. X-Forwarded-For)
 * @param {string} [options.token]      DSpace JWT of a logged-in visitor. Such a client never
 *   reads or writes the process-wide cache: its answers may depend on the user.
 * @param {{token: string, cookie: string}} [options.csrf] CSRF holder for writes (the session's);
 *   anonymous clients share one per REST base
 * @param {string} [options.onBehalfOf] EPerson UUID an administrator impersonates (X-On-Behalf-Of)
 * @param {object} [options.rateLimitRetry] retrying of reads after HTTP 429 (see RATE_LIMIT_DEFAULTS)
 * @param {string} [options.lang] the visitor's language: objects are read with every metadata
 *   language (projection=allLanguages) and communities and collections are named in this one
 *   (src/core/languages.mjs)
 */
export function createApi({
  rest, publicRest = rest, timeoutMs = 15000, uploadTimeoutMs = 60 * 60 * 1000, headers = {}, token = null,
  csrf = null, onBehalfOf = null, rateLimitRetry = RATE_LIMIT_DEFAULTS, lang = null,
}) {
  if (token) {
    headers = { ...headers, Authorization: `Bearer ${token}` };
  }
  if (onBehalfOf) {
    headers = { ...headers, 'X-On-Behalf-Of': onBehalfOf };
  }
  const local = new Map();
  const log = [];

  const retryLimits = { ...RATE_LIMIT_DEFAULTS, ...rateLimitRetry };

  async function fetchJson(url) {
    let waited = 0;
    for (let attempt = 0; ; attempt += 1) {
      const started = performance.now();
      // eslint-disable-next-line no-await-in-loop
      const response = await fetch(url, {
        headers: { Accept: 'application/json', ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      // eslint-disable-next-line no-await-in-loop
      const text = await response.text();
      log.push({ url, status: response.status, ms: performance.now() - started });
      const wait = response.status === 429
        ? rateLimitWait(attempt, response.headers.get('retry-after'), waited, retryLimits) : null;
      if (wait === null) {
        if (response.status === 429) {
          console.error(`REST answered 429 (Too Many Requests), giving up after ${attempt} retries: ${url}`);
        }
        return { status: response.status, ok: response.ok, body: parseJson(text) };
      }
      waited += wait;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, wait); });
    }
  }

  /**
   * GET a path below the REST base ("/api/core/items/…"), or an absolute URL.
   * @param {string} path
   * @param {{shared?: number}} [opts] shared: keep the response for all visitors for that many ms
   * @returns {Promise<{status: number, ok: boolean, body: any}>}
   */
  function get(path, opts = {}) {
    let url = path.startsWith('http') ? path : rest + path;
    if (lang) {
      url = allLanguagesUrl(url, rest);
    }
    if (token) {
      opts = {}; // per-user answers must never be shared
    }
    if (local.has(url)) {
      return local.get(url);
    }
    let promise;
    const cached = opts.shared ? sharedCache.get(url) : null;
    if (cached && cached.until > Date.now()) {
      promise = cached.promise;
    } else {
      promise = fetchJson(url);
      if (opts.shared) {
        const entry = { promise, until: Date.now() + opts.shared };
        rememberShared(url, entry);
        // do not keep failures for everybody
        promise.then((r) => {
          if ((r.status >= 500 || r.status === 429) && sharedCache.get(url) === entry) {
            sharedCache.delete(url);
          }
        }, () => {
          if (sharedCache.get(url) === entry) {
            sharedCache.delete(url);
          }
        });
      }
    }
    // lang: communities and collections named in the visitor's language (a
    // copy: the shared answer serves every language)
    const answer = lang ? promise.then((r) => (r?.body ? { ...r, body: localizeNames(r.body, lang) } : r)) : promise;
    local.set(url, answer);
    return answer;
  }

  const holder = csrf ?? anonymousCsrfFor(rest);

  /**
   * Any request with CSRF handling. A write that DSpace refuses because the
   * CSRF token changed is sent once more with the new token (not for streamed
   * bodies, which cannot be read twice).
   * @param {string} method
   * @param {string} path below the REST base, or an absolute URL
   * @param {object} [opts] body options (see encodeBody), headers, timeoutMs
   * @returns {Promise<{status: number, ok: boolean, body: any, headers: Headers,
   *   location: string|null, error: DSpaceError|null}>}
   */
  async function send(method, path, opts = {}) {
    const url = path.startsWith('http') ? path : rest + path;
    const encoded = encodeBody(opts);
    let bodyError = null;
    let body = encoded.body;
    if (body && !encoded.replayable && typeof body[Symbol.asyncIterator] === 'function') {
      const source = body;
      // remember why a streamed body failed (e.g. upload too large) so the
      // caller sees that and not fetch's generic "fetch failed"
      body = (async function* watched() {
        try {
          yield* source;
        } catch (error) {
          bodyError = error;
          throw error;
        }
      }());
    }
    if (!holder.token) {
      await fetchCsrf(rest, holder, timeoutMs);
    }
    local.clear(); // what this render reads after a write must be fresh
    const attempt = async () => {
      const started = performance.now();
      const outgoing = {
        Accept: 'application/json',
        ...headers,
        ...opts.headers,
        'X-XSRF-TOKEN': holder.token,
        Cookie: `DSPACE-XSRF-COOKIE=${holder.cookie ?? holder.token}`,
      };
      if (encoded.contentType) {
        outgoing['Content-Type'] = encoded.contentType;
      }
      let response;
      try {
        response = await fetch(url, {
          method,
          headers: outgoing,
          body,
          duplex: body && !encoded.replayable ? 'half' : undefined,
          redirect: 'manual',
          signal: AbortSignal.timeout(opts.timeoutMs ?? (encoded.replayable ? timeoutMs : uploadTimeoutMs)),
        });
      } catch (error) {
        if (bodyError) {
          throw bodyError;
        }
        throw error;
      }
      const changed = updateCsrf(holder, response);
      const text = await response.text();
      log.push({ url, method, status: response.status, ms: performance.now() - started });
      return { response, text, changed };
    };
    let { response, text, changed } = await attempt();
    if (response.status === 403 && changed && encoded.replayable) {
      ({ response, text } = await attempt());
    }
    const parsed = parseJson(text);
    const ok = response.ok;
    return {
      status: response.status,
      ok,
      body: parsed,
      headers: response.headers,
      location: response.headers.get('location'),
      error: ok ? null : new DSpaceError(response.status, parsed?.message || response.statusText, parsed),
    };
  }

  /** Like send(), but throws the DSpaceError when DSpace refuses. */
  async function sendOrThrow(method, path, opts) {
    const result = await send(method, path, opts);
    if (result.error) {
      throw result.error;
    }
    return result;
  }

  /** The object URL used in authorization searches ("uri="). */
  function objectUri(path) {
    return `${publicRest}/api${path}`;
  }

  return {
    get,
    send,
    sendOrThrow,
    /** POST JSON (or opts.form/uriList/multipart/body when `json` is undefined). */
    post: (path, json, opts = {}) => send('POST', path, json === undefined ? opts : { ...opts, json }),
    /** PUT JSON (or other body options). */
    put: (path, json, opts = {}) => send('PUT', path, json === undefined ? opts : { ...opts, json }),
    /** PATCH with JSON Patch operations. */
    patch: (path, operations, opts = {}) => send('PATCH', path, { ...opts, patch: operations }),
    del: (path, opts = {}) => send('DELETE', path, opts),
    /** text/uri-list (links between objects, e.g. mapping an item to collections); method POST or PUT. */
    uriList: (method, path, uris, opts = {}) => send(method, path, { ...opts, uriList: uris }),
    /** multipart/form-data, streamed (files from ctx.readMultipart() go straight through). */
    upload: (path, parts, opts = {}) => send(opts.method ?? 'POST', path, { ...opts, multipart: parts }),
    log,
    rest,
    publicRest,
    objectUri,
    csrf: holder,
    authenticated: Boolean(token),
  };
}

function parseJson(text) {
  if (!text) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null; // error pages of the servlet container are HTML
    }
    throw error;
  }
}

/** Is this error a REST API that does not answer (down, refused, timed out)? */
export function isBackendDown(error) {
  return error?.name === 'TimeoutError' || error?.cause?.code === 'ECONNREFUSED'
    || (error instanceof TypeError && error.message === 'fetch failed');
}

// ---- helpers for HAL / DSpace objects -------------------------------------

/** First value of a metadata field, or ''. */
export function meta(dso, field) {
  return dso?.metadata?.[field]?.[0]?.value ?? '';
}

/** All values of a metadata field. */
export function metaAll(dso, field) {
  return (dso?.metadata?.[field] ?? []).map((m) => m.value);
}

/** All metadata values whose field matches a prefix ("dc.contributor" -> author, editor…). */
export function metaPrefix(dso, prefix) {
  const out = [];
  for (const [field, values] of Object.entries(dso?.metadata ?? {})) {
    if (field === prefix || field.startsWith(`${prefix}.`)) {
      out.push(...values.map((v) => v.value));
    }
  }
  return out;
}

/** An embedded list: body._embedded[name] (or []). */
export function list(body, name) {
  return body?._embedded?.[name] ?? [];
}

/** Display name of a DSpace object. */
export function dsoName(dso) {
  return dso?.name || meta(dso, 'dc.title') || meta(dso, 'person.familyName') || dso?.uuid || '';
}

/** Thumbnail requests of one list at a time (a page of 100 results is not 100 requests at once). */
export const THUMBNAIL_CONCURRENCY = 8;

/**
 * Thumbnails of listed items, fetched in parallel (GET
 * /api/core/items/<uuid>/thumbnail each, at most THUMBNAIL_CONCURRENCY at a
 * time) and set as item._embedded.thumbnail, null when an item has none or
 * its request fails (a missing thumbnail never fails the page).
 *
 * Used instead of embed=thumbnail on the list request: DSpace resolves that
 * embed for one item after another, which about doubles the time of a list.
 * Anonymous answers go to the shared cache (sharedOpts), so a list seen
 * before costs nothing; per-user answers are never shared (see get()).
 * Objects that are not items (communities, collections) are left as they are.
 * @param {ReturnType<typeof createApi>} api
 * @param {object[]} objects
 * @param {{shared?: number}} [sharedOpts]
 * @returns {Promise<object[]>} the same array
 */
export async function attachThumbnails(api, objects, sharedOpts = {}) {
  const items = objects.filter((o) => o?.uuid && (o.type === 'item' || o.type === undefined));
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const item = items[next++];
      let thumbnail = null;
      try {
        // eslint-disable-next-line no-await-in-loop
        const r = await api.get(`/api/core/items/${item.uuid}/thumbnail`, sharedOpts);
        thumbnail = r.status === 200 ? r.body : null;
      } catch (error) {
        // a timeout or reset: this item shows the placeholder, the page is still rendered
        console.error('thumbnail', item.uuid, error);
      }
      item._embedded = { ...item._embedded, thumbnail };
    }
  }
  await Promise.all(Array.from({ length: Math.min(THUMBNAIL_CONCURRENCY, items.length) }, worker));
  return objects;
}
