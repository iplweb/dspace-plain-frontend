// The "Popular:" chips of contrib/plugins/iplweb-portal, from the data of the
// repository (popular.source "auto"):
//
//   1. the most frequent search queries of the last `days` days, from DSpace's
//      statistics Solr core (search events, no bots); grouped without regard
//      to case, spaces and diacritics, shown in their most common spelling;
//      one-off, too short, wildcard and field queries are left out, and so
//      (checkResults) are queries that find nothing now;
//   2. filled up to `size` with the most frequent values of the subject facet
//      (the search sidebar's): of a hierarchical value ("Dziedzina nauk
//      społecznych::nauki o bezpieczeństwie") only the last part is shown, the
//      link filters by the whole value; free keywords before vocabulary terms
//      (preferKeywords).
//
// The list is computed at most once per `cacheMinutes` (a page asking while it
// is being recomputed gets the previous list) and shared by every visitor.
// When neither source gives anything, or both fail (logged), the chips of the
// configuration (popular.queries) are shown instead.

const SOLR_TIMEOUT_MS = 3000;
const RETRY_MS = 5 * 60 * 1000; // after a failure with nothing to show, ask again sooner
const SEPARATOR = '::';

/** The grouping key of a query or a term: no case, diacritics (also ł) or repeated spaces. */
export function termKey(value) {
  return String(value).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[łŁ]/g, 'l')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The last part of a hierarchical vocabulary value ("A::B" -> "B"). */
export function lastSegment(value) {
  const parts = String(value).split(SEPARATOR).map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(value).trim();
}

/**
 * A query worth showing to everybody: not empty, not a wildcard (`*`), not a
 * field or URL query ("dc.title:…", "https://…"), between minLength and
 * maxLength characters.
 */
export function isShowableQuery(query, { minLength = 3, maxLength = 40 } = {}) {
  const text = String(query).replace(/\s+/g, ' ').trim();
  const key = termKey(text);
  if (key.length < minLength || text.length > maxLength) {
    return false;
  }
  if (text.includes('*') || /^[\w.]+:\S/.test(text)) {
    return false;
  }
  return /[\p{L}\p{N}]/u.test(text);
}

/**
 * Groups the query facet of the statistics core (Solr's flat list: value,
 * count, value, count, …): [{ query, key, count }], most frequent first, the
 * most common spelling of each group shown; groups below minCount, excluded
 * (keys) or not showable left out.
 */
export function groupQueries(flat, { minCount = 2, exclude = new Set(), minLength = 3, maxLength = 40 } = {}) {
  const groups = new Map();
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const text = String(flat[i]).replace(/\s+/g, ' ').trim();
    const count = Number(flat[i + 1]);
    if (!Number.isFinite(count) || count <= 0 || !isShowableQuery(text, { minLength, maxLength })) {
      continue;
    }
    const key = termKey(text);
    if (exclude.has(key)) {
      continue;
    }
    let group = groups.get(key);
    if (!group) {
      group = { key, count: 0, spellings: new Map(), order: groups.size };
      groups.set(key, group);
    }
    group.count += count;
    group.spellings.set(text, (group.spellings.get(text) ?? 0) + count);
  }
  return [...groups.values()]
    .filter((g) => g.count >= minCount)
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .map((g) => {
      let best = null;
      for (const [text, n] of g.spellings) {
        if (!best || n > best[1]) best = [text, n];
      }
      return { query: best[0], key: g.key, count: g.count };
    });
}

/** The link of a chip: a search for a query, the subject filter for a term. */
export function tagHref(tag, facet = 'subject') {
  return tag.kind === 'subject'
    ? `/search?f.${encodeURIComponent(facet)}=${encodeURIComponent(tag.value)},equals`
    : `/search?query=${encodeURIComponent(tag.value)}`;
}

// failures that leave a source out (logged); anything else is a bug and is thrown
const isFetchFailure = (error) => error?.name === 'TimeoutError' || error?.name === 'AbortError'
  || error instanceof TypeError || error instanceof SyntaxError;

/** The query facet of the statistics core: Solr's flat list, or null (logged). */
export async function searchQueryFacet(popular, log = console) {
  const { solr, solrCore, days } = popular;
  const q = `statistics_type:search AND query:[* TO *] AND -isBot:true AND time:[NOW/DAY-${days}DAYS TO NOW]`;
  const params = new URLSearchParams({
    q, rows: '0', wt: 'json', facet: 'true', 'facet.field': 'query', 'facet.limit': '500', 'facet.mincount': '1', 'facet.sort': 'count',
  });
  const where = `${solr}/${solrCore}`;
  try {
    const r = await fetch(`${where}/select?${params}`, { signal: AbortSignal.timeout(SOLR_TIMEOUT_MS) });
    if (!r.ok) {
      log.error(`portal: popular tags: statistics Solr ${where}: HTTP ${r.status}; search queries left out`);
      return null;
    }
    const flat = (await r.json())?.facet_counts?.facet_fields?.query;
    if (!Array.isArray(flat)) {
      log.error(`portal: popular tags: statistics Solr ${where}: no query facet in the answer; search queries left out`);
      return null;
    }
    return flat;
  } catch (error) {
    if (isFetchFailure(error)) {
      log.error(`portal: popular tags: statistics Solr ${where}: ${error.name}: ${error.message}; search queries left out`);
      return null;
    }
    throw error;
  }
}

/** GET through the anonymous REST client; null when it fails (logged). */
async function restGet(ctx, path, log) {
  try {
    const r = await ctx.publicApi.get(path, ctx.shared);
    if (!r.ok) {
      log.error(`portal: popular tags: REST ${path}: HTTP ${r.status}`);
      return null;
    }
    return r.body;
  } catch (error) {
    if (isFetchFailure(error)) {
      log.error(`portal: popular tags: REST ${path}: ${error.name}: ${error.message}`);
      return null;
    }
    throw error;
  }
}

/** Search queries that find something now (those whose check failed are kept). */
async function withResults(ctx, candidates, log) {
  const totals = await Promise.all(candidates.map(async (c) => {
    const body = await restGet(ctx, `/api/discover/search/objects?query=${encodeURIComponent(c.query)}&size=1`, log);
    const n = body?._embedded?.searchResult?.page?.totalElements;
    return Number.isFinite(n) ? n : null;
  }));
  return candidates.filter((c, i) => totals[i] !== 0);
}

/**
 * The most frequent values of the subject facet, as chips: [{ kind, label,
 * value, key, vocabulary }]. `vocabulary`: a hierarchical value (shown by its
 * last part, linked by the whole value). DSpace may index only the last part
 * of such a value (skipFirstNodeLevel); with preferKeywords a prefix lookup
 * per candidate tells those apart and finds the whole value.
 */
export async function subjectTags(ctx, popular, need, taken, log = console) {
  const facet = encodeURIComponent(popular.subjectFacet);
  const body = await restGet(ctx, `/api/discover/facets/${facet}?size=${Math.min(100, Math.max(20, need * 5))}`, log);
  if (!body) {
    return null;
  }
  const seen = new Set(taken);
  const candidates = [];
  for (const v of body._embedded?.values ?? []) {
    const value = String(v.label ?? '').trim();
    const label = lastSegment(value);
    const key = termKey(label);
    if (!value || key.length < popular.minLength || seen.has(key) || popular.exclude.has(key) || popular.exclude.has(termKey(value))) {
      continue;
    }
    seen.add(key);
    candidates.push({ kind: 'subject', label, value, key, vocabulary: value.includes(SEPARATOR) });
  }
  if (popular.preferKeywords) {
    const checked = candidates.slice(0, need * 3);
    await Promise.all(checked.filter((c) => !c.vocabulary).map(async (c) => {
      const found = await restGet(ctx, `/api/discover/facets/${facet}?prefix=${encodeURIComponent(c.label)}&size=10`, log);
      const whole = (found?._embedded?.values ?? []).map((v) => String(v.label ?? ''))
        .find((v) => v.includes(SEPARATOR) && termKey(lastSegment(v)) === c.key);
      if (whole) {
        c.vocabulary = true;
        c.value = whole.trim();
        if (popular.exclude.has(termKey(c.value))) c.excluded = true;
      }
    }));
    const kept = candidates.filter((c) => !c.excluded);
    return [...kept.filter((c) => !c.vocabulary), ...kept.filter((c) => c.vocabulary)].slice(0, need);
  }
  return candidates.slice(0, need);
}

/** Computes the chips: { tags: [{ kind, label, value }], failed }. */
export async function computePopular(ctx, popular, log = console) {
  let failed = false;
  const tags = [];
  if (popular.solr) {
    const flat = await searchQueryFacet(popular, log);
    if (flat === null) {
      failed = true;
    } else {
      let queries = groupQueries(flat, popular);
      if (popular.checkResults) {
        queries = await withResults(ctx, queries.slice(0, popular.size * 2), log);
      }
      for (const q of queries.slice(0, popular.size)) {
        tags.push({ kind: 'query', label: q.query, value: q.query, key: q.key });
      }
    }
  }
  if (popular.subjects && tags.length < popular.size) {
    const subjects = await subjectTags(ctx, popular, popular.size - tags.length, tags.map((t) => t.key), log);
    if (subjects === null) {
      failed = true;
    } else {
      tags.push(...subjects);
    }
  }
  return { tags: tags.map(({ kind, label, value }) => ({ kind, label, value })), failed };
}

/**
 * The cache of the computed chips, one per site: get(ctx) -> Promise<tags>
 * (an empty list: show the configured ones). A stale list is answered at once
 * while a new one is computed.
 */
export function popularCache(popular, log = console) {
  const ttl = popular.cacheMinutes * 60 * 1000;
  let value = null;
  let until = 0;
  let pending = null;
  return function get(ctx) {
    if (value && until > Date.now()) {
      return Promise.resolve(value);
    }
    if (!pending) {
      pending = computePopular(ctx, popular, log).then(({ tags, failed }) => {
        value = tags;
        until = Date.now() + (failed && !tags.length ? Math.min(RETRY_MS, ttl) : ttl);
        if (!tags.length) {
          log.log(`portal: popular tags: ${failed ? 'no data could be read' : 'no data yet'}; the configured queries are shown`);
        }
        return tags;
      }).finally(() => {
        pending = null;
      });
      if (value) {
        // answered with the stale list; a bug in the refresh must still reach the log
        pending.catch((error) => log.error('portal: popular tags: refresh failed', error));
      }
    }
    return value ? Promise.resolve(value) : pending;
  };
}
