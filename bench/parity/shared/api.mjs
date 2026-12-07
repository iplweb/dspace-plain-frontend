// REST client shared by the server (SSR) and the browser (CSR).
//
// It deduplicates requests within one page render, the same way dspace-angular's
// request cache does, and records every request, so that a render can report how
// many REST calls it made.

/**
 * @param {string} restBase  e.g. "http://localhost:8086/server"
 * @param {object} [options]
 * @param {typeof fetch} [options.fetch]
 * @param {object} [options.headers]  extra headers for every request
 * @param {RequestCredentials} [options.credentials]
 * @param {string} [options.publicBase]  the REST URL the backend knows itself by,
 *   used inside "uri=" of authorization searches (default: restBase)
 */
export function createApi(restBase, options = {}) {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const cache = new Map();
  const log = [];

  /** GET a path below restBase ("/api/core/items/…" or "/signposting/…"). */
  function get(path) {
    const url = path.startsWith('http') ? path : restBase + path;
    if (cache.has(url)) {
      return cache.get(url);
    }
    const started = Date.now();
    const promise = doFetch(url, {
      headers: { Accept: 'application/json', ...options.headers },
      credentials: options.credentials,
    }).then(async (response) => {
      const text = await response.text();
      log.push({ method: 'GET', url, status: response.status, ms: Date.now() - started });
      return { status: response.status, body: parseJson(text) };
    });
    cache.set(url, promise);
    return promise;
  }

  return { get, log, restBase, publicBase: options.publicBase ?? restBase };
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

/** First value of a metadata field, or ''. */
export function meta(dso, field) {
  return dso?.metadata?.[field]?.[0]?.value ?? '';
}

/** All values of a metadata field. */
export function metaAll(dso, field) {
  return (dso?.metadata?.[field] ?? []).map((m) => m.value);
}

/** True if an authorization search found the feature granted. */
export function granted(result) {
  return (result?.body?.page?.totalElements ?? 0) > 0;
}
