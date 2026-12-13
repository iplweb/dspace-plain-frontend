// The "Popular:" chips of contrib/plugins/iplweb-portal, from the data of the
// repository (popular.source "auto"):
//
//   1. the most frequent search queries of the last `days` days, from DSpace's
//      statistics Solr core (search events, no bots); grouped without regard
//      to case, spaces and diacritics, shown in their most common spelling;
//      one-off, too short, wildcard and field queries are left out, and so
//      (checkResults) are queries that find nothing now;
//   2. filled up to `size` with the most frequent values of the subject facet
//      (the search sidebar's) in the visitor's language (tagged with it or
//      untagged; the facet has no language, one search per candidate tells):
//      of a hierarchical value ("Dziedzina nauk społecznych::nauki o
//      bezpieczeństwie", any language) only the last part is shown, the link
//      filters by the whole value; free keywords before vocabulary terms
//      (preferKeywords).
//
// The list is computed at most once per `cacheMinutes` and UI language (a page
// asking while it is being recomputed gets the previous list) and shared by
// every visitor of that language.
// When neither source gives anything, or both fail (logged), the chips of the
// configuration (popular.queries) are shown instead.

import { valueLanguage } from '../../../src/core/languages.mjs';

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

/** The primary subtag of a UI language ("pl", "en-GB" -> "en"). */
const primaryLanguage = (lang) => String(lang ?? '').trim().toLowerCase().split(/[-_]/)[0];

/**
 * What one item says about a facet value: { language, whole } of the matching
 * metadata value of a field starting with `field` ("dc.subject"), or null when
 * no item or no such value was found. `language`: its tag ("" untagged);
 * `whole`: the full value when it is a vocabulary term ("A::B").
 */
export function valueFacts(item, key, field = 'dc.subject') {
  for (const [name, values] of Object.entries(item?.metadata ?? {})) {
    if (name !== field && !name.startsWith(`${field}.`)) {
      continue;
    }
    for (const v of values ?? []) {
      const text = String(v?.value ?? '').trim();
      const vocabulary = text.includes(SEPARATOR);
      if (termKey(text) === key || (vocabulary && termKey(lastSegment(text)) === key)) {
        return { language: valueLanguage(v), whole: vocabulary ? text : null };
      }
    }
  }
  return null;
}

/**
 * Looks a candidate up: one search for the facet value (size=1, every metadata
 * language), its value on the item found tells its language and whether it is
 * a vocabulary term (DSpace may index only the last part of such a value,
 * skipFirstNodeLevel). A failed lookup leaves the candidate as it is.
 */
async function lookUp(ctx, popular, c, log) {
  const facet = encodeURIComponent(popular.subjectFacet);
  const body = await restGet(ctx, `/api/discover/search/objects?f.${facet}=${encodeURIComponent(c.value)},equals&size=1&projection=allLanguages`, log);
  const item = body?._embedded?.searchResult?._embedded?.objects?.[0]?._embedded?.indexableObject;
  const facts = item ? valueFacts(item, c.key, popular.subjectField) : null;
  if (facts) {
    c.language = facts.language;
    if (facts.whole) {
      c.vocabulary = true;
      c.value = facts.whole;
    }
  }
}

const LOOKUPS_MAX = 40; // candidates looked up per computation, at most

/**
 * The most frequent values of the subject facet in the visitor's language, as
 * chips: [{ kind, label, value, key, vocabulary }]. The facet has no language:
 * each candidate is looked up (lookUp) and kept when its value is tagged with
 * `lang`, untagged, a vocabulary term ("::", shown by its last part, linked by
 * the whole value) or could not be looked up. With preferKeywords free
 * keywords come before vocabulary terms.
 */
export async function subjectTags(ctx, popular, need, taken, log = console, lang = ctx.lang) {
  const facet = encodeURIComponent(popular.subjectFacet);
  const body = await restGet(ctx, `/api/discover/facets/${facet}?size=100`, log);
  if (!body) {
    return null;
  }
  const want = primaryLanguage(lang);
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
    candidates.push({ kind: 'subject', label, value, key, vocabulary: value.includes(SEPARATOR), language: '' });
  }
  const shown = (c) => !popular.exclude.has(termKey(c.value)) && (c.vocabulary || !c.language || !want || c.language === want);
  const kept = [];
  const enough = () => (popular.preferKeywords ? kept.filter((c) => !c.vocabulary).length : kept.length) >= need;
  // in chunks, most frequent first, until there are enough chips (keywords with preferKeywords)
  const chunk = Math.max(4, need * 2);
  for (let i = 0; i < Math.min(candidates.length, LOOKUPS_MAX) && !enough(); i += chunk) {
    const part = candidates.slice(i, Math.min(i + chunk, LOOKUPS_MAX));
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(part.map((c) => lookUp(ctx, popular, c, log)));
    kept.push(...part.filter(shown));
  }
  const ordered = popular.preferKeywords ? [...kept.filter((c) => !c.vocabulary), ...kept.filter((c) => c.vocabulary)] : kept;
  return ordered.slice(0, need);
}

/** Computes the chips of a UI language: { tags: [{ kind, label, value }], failed }. */
export async function computePopular(ctx, popular, log = console, lang = ctx.lang) {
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
    const subjects = await subjectTags(ctx, popular, popular.size - tags.length, tags.map((t) => t.key), log, lang);
    if (subjects === null) {
      failed = true;
    } else {
      tags.push(...subjects);
    }
  }
  return { tags: tags.map(({ kind, label, value }) => ({ kind, label, value })), failed };
}

/**
 * The cache of the computed chips, one list per UI language (the keywords
 * depend on it; search queries do not): get(ctx) -> Promise<tags> (an empty
 * list: show the configured ones). A stale list is answered at once while a
 * new one is computed.
 */
export function popularCache(popular, log = console) {
  const ttl = popular.cacheMinutes * 60 * 1000;
  const lists = new Map(); // language -> { value, until, pending }
  return function get(ctx) {
    const lang = primaryLanguage(ctx.lang);
    let entry = lists.get(lang);
    if (!entry) {
      entry = { value: null, until: 0, pending: null };
      lists.set(lang, entry);
    }
    if (entry.value && entry.until > Date.now()) {
      return Promise.resolve(entry.value);
    }
    if (!entry.pending) {
      entry.pending = computePopular(ctx, popular, log, lang).then(({ tags, failed }) => {
        entry.value = tags;
        entry.until = Date.now() + (failed && !tags.length ? Math.min(RETRY_MS, ttl) : ttl);
        if (!tags.length) {
          log.log(`portal: popular tags (${lang || 'any language'}): ${failed ? 'no data could be read' : 'no data yet'}; the configured queries are shown`);
        }
        return tags;
      }).finally(() => {
        entry.pending = null;
      });
      if (entry.value) {
        // answered with the stale list; a bug in the refresh must still reach the log
        entry.pending.catch((error) => log.error('portal: popular tags: refresh failed', error));
      }
    }
    return entry.value ? Promise.resolve(entry.value) : entry.pending;
  };
}
