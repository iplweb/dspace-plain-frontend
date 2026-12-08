// Name suggestions without HTTP or HTML: the REST requests of one query,
// reading their answers, merging and ranking the names, a small cache and
// a per-session rate limit.

/** characters typed before the first suggestion */
export const MIN_QUERY_LENGTH = 2;
/** longest query sent to REST (longer ones are cut) */
export const MAX_QUERY_LENGTH = 100;

const FOLD_EXTRA = {
  ł: 'l', Ł: 'l', ß: 's', ø: 'o', Ø: 'o', đ: 'd', Đ: 'd', æ: 'a', Æ: 'a', œ: 'o', Œ: 'o',
};

/** Lower case without diacritics ("Łódź" -> "lodz"), for comparing names. */
export function fold(text) {
  return [...String(text ?? '')]
    .map((ch) => FOLD_EXTRA[ch] ?? ch.normalize('NFD').replace(/[̀-ͯ]/g, ''))
    .join('').toLowerCase();
}

/** The query as sent: trimmed, inner spaces collapsed, at most MAX_QUERY_LENGTH characters. */
export function cleanQuery(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH).trim();
}

export const isSearchable = (query) => cleanQuery(query).length >= MIN_QUERY_LENGTH;

/** "Nowak, Jan" -> ['Nowak', 'Jan']; "Nowak" -> ['Nowak', ''] (Angular's name input parts). */
export function splitName(value) {
  const text = String(value ?? '');
  const i = text.indexOf(',');
  return i < 0 ? [text.trim(), ''] : [text.slice(0, i).trim(), text.slice(i + 1).trim()];
}

/**
 * The browse index (valueList) whose metadata covers a field: "dc.contributor.*"
 * covers dc.contributor.editor, "dc.creator" only itself. The first one wins.
 * @param {object[]} browses  _embedded.browses of /api/discover/browses
 */
export function browseFor(browses, field) {
  const covers = (pattern) => pattern === field
    || (pattern.endsWith('.*') && field.startsWith(pattern.slice(0, -1)));
  const found = (browses ?? []).find((b) => b?.browseType === 'valueList'
    && (b.metadata ?? []).some((m) => typeof m === 'string' && covers(m)));
  return found?.id ?? null;
}

/**
 * The REST request of one source (paths below the REST base):
 *   facet   GET /api/discover/facets/<name>?prefix=<query>&size=<n>
 *           (as dspace-angular's facet "search for values" and iplweb's quick search)
 *   browse  GET /api/discover/browses/<index>/entries?sort=default,ASC&startsWith=<query>&size=<n>
 *           (as dspace-angular's browse-by-metadata "jump to" box)
 */
export function sourcePath(source, query, size) {
  const q = encodeURIComponent(query);
  if (source.type === 'facet') {
    return `/api/discover/facets/${encodeURIComponent(source.name)}?prefix=${q}&size=${size}`;
  }
  return `/api/discover/browses/${encodeURIComponent(source.name)}/entries?sort=default,ASC&startsWith=${q}&size=${size}`;
}

/** Names of an answer: [{ value, count }] (facet values or browse entries). */
export function namesOf(source, body) {
  const list = source.type === 'facet' ? body?._embedded?.values : body?._embedded?.entries;
  return (Array.isArray(list) ? list : [])
    .map((v) => ({ value: source.type === 'facet' ? v?.label : v?.value, count: v?.count }))
    .filter((v) => typeof v.value === 'string' && v.value.trim() !== '')
    .map((v) => ({ value: v.value.trim(), count: Number.isFinite(v.count) ? v.count : null }));
}

/**
 * The names of every source together: one entry per name (case and
 * diacritics ignored; the larger count kept), the best matches first —
 * the name itself, then names starting with the query, then names with a
 * word starting with it — and by count within each. At most `limit`.
 */
export function mergeNames(lists, query, limit) {
  const q = fold(cleanQuery(query));
  const byKey = new Map();
  for (const list of lists) {
    for (const v of list) {
      const key = fold(v.value);
      const seen = byKey.get(key);
      if (!seen) {
        byKey.set(key, { ...v });
      } else if ((v.count ?? -1) > (seen.count ?? -1)) {
        seen.count = v.count;
      }
    }
  }
  const rank = (value) => {
    const f = fold(value);
    if (f === q) {
      return 0;
    }
    if (f.startsWith(q)) {
      return 1;
    }
    return f.split(/[\s,.;-]+/).some((w) => w.startsWith(q)) ? 2 : 3;
  };
  return [...byKey.values()]
    .map((v) => ({ v, r: rank(v.value) }))
    .sort((a, b) => a.r - b.r || (b.v.count ?? 0) - (a.v.count ?? 0) || a.v.value.localeCompare(b.v.value))
    .slice(0, limit)
    .map((x) => x.v);
}

/**
 * A small LRU of answers with a time limit; identical requests that run at
 * the same time run once. Only complete answers are kept.
 */
export function createCache({ max, ttlMs, now = Date.now }) {
  const entries = new Map();
  const running = new Map();
  return {
    async get(key, produce) {
      const entry = entries.get(key);
      if (entry && now() - entry.at < ttlMs) {
        entries.delete(key);
        entries.set(key, entry);
        return { value: entry.value, state: 'hit' };
      }
      if (running.has(key)) {
        return { value: await running.get(key), state: 'joined' };
      }
      const promise = produce().finally(() => running.delete(key));
      running.set(key, promise);
      const value = await promise;
      if (value.complete && max > 0 && ttlMs > 0) {
        entries.delete(key);
        entries.set(key, { value, at: now() });
        while (entries.size > max) {
          entries.delete(entries.keys().next().value);
        }
      }
      return { value, state: 'miss' };
    },
    clear: () => entries.clear(),
    size: () => entries.size,
  };
}

/**
 * At most `perMinute` requests per key (the session) in any minute: a sliding
 * window of request times. allow(key) -> { ok, retryAfterS }.
 */
export function createRateLimiter({ perMinute, now = Date.now, maxKeys = 10000 }) {
  const windowMs = 60000;
  const hits = new Map();
  return {
    allow(key) {
      if (!perMinute) {
        return { ok: true, retryAfterS: 0 };
      }
      const t = now();
      const list = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
      if (list.length >= perMinute) {
        hits.set(key, list);
        return { ok: false, retryAfterS: Math.max(1, Math.ceil((list[0] + windowMs - t) / 1000)) };
      }
      list.push(t);
      hits.delete(key);
      hits.set(key, list);
      while (hits.size > maxKeys) {
        hits.delete(hits.keys().next().value);
      }
      return { ok: true, retryAfterS: 0 };
    },
  };
}
