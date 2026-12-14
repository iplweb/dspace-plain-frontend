// The "Popular:" chips of contrib/plugins/iplweb-portal, from the data of the
// repository (popular.source "auto"): the most frequent values of the subject
// facet (the search sidebar's) in the visitor's language (tagged with it or
// untagged; the facet has no language, one search per candidate tells): of a
// hierarchical value ("Dziedzina nauk społecznych::nauki o bezpieczeństwie",
// any language) only the last part is shown, the link filters by the whole
// value; free keywords before vocabulary terms (preferKeywords).
//
// Only metadata of the repository and the configured chips: what visitors
// type into the search box is never shown (anybody could type anything, and
// it would be on the home page). The search queries of the statistics core
// were a source once and were removed for that reason.
//
// The list is computed at most once per `cacheMinutes` and UI language (a page
// asking while it is being recomputed gets the previous list) and shared by
// every visitor of that language. When it gives nothing, or fails (logged),
// the chips of the configuration (popular.queries) are shown instead.

import { primaryLanguage, shownIn, valueLanguages } from '../../../plugins/common/value-language.mjs';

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

/** The link of a chip: a search for a query, the subject filter for a term. */
export function tagHref(tag, facet = 'subject') {
  return tag.kind === 'subject'
    ? `/search?f.${encodeURIComponent(facet)}=${encodeURIComponent(tag.value)},equals`
    : `/search?query=${encodeURIComponent(tag.value)}`;
}

// failures that leave a source out (logged); anything else is a bug and is thrown
const isFetchFailure = (error) => error?.name === 'TimeoutError' || error?.name === 'AbortError'
  || error instanceof TypeError || error instanceof SyntaxError;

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

/**
 * Looks a candidate up (plugins/common/value-language.mjs: one search for the
 * facet value, remembered for an hour): its language and whether it is a
 * vocabulary term (DSpace may index only the last part of such a value,
 * skipFirstNodeLevel). A failed lookup leaves the candidate as it is.
 */
async function lookUpCandidate(ctx, popular, c, log, lookUp) {
  const facts = await lookUp(ctx.publicApi, popular.subjectFacet, c.value, { field: popular.subjectField, get: ctx.shared, log });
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
export async function subjectTags(ctx, popular, need, taken, log = console, lang = ctx.lang, lookUp = valueLanguages()) {
  const facet = encodeURIComponent(popular.subjectFacet);
  const body = await restGet(ctx, `/api/discover/facets/${facet}?size=100`, log);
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
    candidates.push({ kind: 'subject', label, value, key, vocabulary: value.includes(SEPARATOR), language: '' });
  }
  const shown = (c) => !popular.exclude.has(termKey(c.value)) && (c.vocabulary || shownIn({ language: c.language }, lang));
  const kept = [];
  const enough = () => (popular.preferKeywords ? kept.filter((c) => !c.vocabulary).length : kept.length) >= need;
  // in chunks, most frequent first, until there are enough chips (keywords with preferKeywords)
  const chunk = Math.max(4, need * 2);
  for (let i = 0; i < Math.min(candidates.length, LOOKUPS_MAX) && !enough(); i += chunk) {
    const part = candidates.slice(i, Math.min(i + chunk, LOOKUPS_MAX));
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(part.map((c) => lookUpCandidate(ctx, popular, c, log, lookUp)));
    kept.push(...part.filter(shown));
  }
  const ordered = popular.preferKeywords ? [...kept.filter((c) => !c.vocabulary), ...kept.filter((c) => c.vocabulary)] : kept;
  return ordered.slice(0, need);
}

/** Computes the chips of a UI language: { tags: [{ kind, label, value }], failed }. */
export async function computePopular(ctx, popular, log = console, lang = ctx.lang, lookUp = valueLanguages()) {
  let failed = false;
  const tags = [];
  if (popular.subjects) {
    const subjects = await subjectTags(ctx, popular, popular.size, [], log, lang, lookUp);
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
 * depend on it): get(ctx) -> Promise<tags> (an empty
 * list: show the configured ones). A stale list is answered at once while a
 * new one is computed.
 */
export function popularCache(popular, log = console) {
  const ttl = popular.cacheMinutes * 60 * 1000;
  const lists = new Map(); // language -> { value, until, pending }
  const lookUp = valueLanguages({ ttlMs: ttl }); // the languages of subject values, for every list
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
      entry.pending = computePopular(ctx, popular, log, lang, lookUp).then(({ tags, failed }) => {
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
