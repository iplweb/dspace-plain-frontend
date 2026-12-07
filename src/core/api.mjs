// DSpace REST client.
//
// One client per page render: requests are deduplicated within the render and
// counted (X-Rest-Calls). Requests for data that is the same for every visitor
// (site, browse indexes, configuration) can be kept in a process-wide cache with
// { shared: <ms> }, so most pages ask REST only for their own data.

const sharedCache = new Map();

/** Forgets all process-wide cached REST responses. */
export function clearSharedCache() {
  sharedCache.clear();
}

/**
 * @param {object} options
 * @param {string} options.rest        REST base the server calls, e.g. http://localhost:8080/server
 * @param {string} [options.publicRest] REST base the backend knows itself by (authorization "uri=")
 * @param {number} [options.timeoutMs]
 * @param {object} [options.headers]    sent with every request (e.g. X-Forwarded-For)
 * @param {string} [options.token]      DSpace JWT of a logged-in visitor. Such a client never
 *   reads or writes the process-wide cache: its answers may depend on the user.
 */
export function createApi({ rest, publicRest = rest, timeoutMs = 15000, headers = {}, token = null }) {
  if (token) {
    headers = { ...headers, Authorization: `Bearer ${token}` };
  }
  const local = new Map();
  const log = [];

  function fetchJson(url) {
    const started = performance.now();
    return fetch(url, {
      headers: { Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    }).then(async (response) => {
      const text = await response.text();
      log.push({ url, status: response.status, ms: performance.now() - started });
      return { status: response.status, ok: response.ok, body: parseJson(text) };
    });
  }

  /**
   * GET a path below the REST base ("/api/core/items/…"), or an absolute URL.
   * @param {string} path
   * @param {{shared?: number}} [opts] shared: keep the response for all visitors for that many ms
   * @returns {Promise<{status: number, ok: boolean, body: any}>}
   */
  function get(path, opts = {}) {
    const url = path.startsWith('http') ? path : rest + path;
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
        sharedCache.set(url, entry);
        // do not keep failures for everybody
        promise.then((r) => {
          if (r.status >= 500) {
            sharedCache.delete(url);
          }
        }, () => sharedCache.delete(url));
      }
    }
    local.set(url, promise);
    return promise;
  }

  /** The object URL used in authorization searches ("uri="). */
  function objectUri(path) {
    return `${publicRest}/api${path}`;
  }

  return { get, log, rest, publicRest, objectUri, authenticated: Boolean(token) };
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
