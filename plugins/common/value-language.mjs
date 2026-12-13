// The language of a facet value. Discovery facets (subject, …) carry no
// language, while a repository may hold its keywords in several (each value
// tagged, src/core/languages.mjs). A value is looked up once: one search
// filtered by it (size=1, every metadata language), and its tag on the item
// found tells; the answers are remembered for an hour. Used by the "Popular:"
// chips of contrib/plugins/iplweb-portal and the subjects of
// contrib/plugins/iplweb-quick-search.
//
// A visitor in a language sees values tagged with it, untagged ones and
// vocabulary terms ("Field::Discipline", any language: a discipline is the
// same in every one); a value that could not be looked up is shown too.

import { isBackendDown } from '../../src/core/api.mjs';
import { HIERARCHY_DELIMITER, hierarchyLeaf } from '../../src/core/hierarchy.mjs';
import { valueLanguage } from '../../src/core/languages.mjs';

const same = (a, b) => String(a ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()
  === String(b ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/** The language subtag of a UI language ("pl", "en-GB" -> "en"). */
export const primaryLanguage = (lang) => String(lang ?? '').trim().toLowerCase().split(/[-_]/)[0];

/**
 * What one item says about a facet value: { language, whole } of the matching
 * metadata value of `field` or a qualified one ("dc.subject.other"), or null.
 * `language`: its tag ("" untagged); `whole`: the full value when it is a
 * vocabulary term (DSpace may index only its last part in the facet).
 */
export function valueFacts(item, value, field = 'dc.subject') {
  for (const [name, values] of Object.entries(item?.metadata ?? {})) {
    if (name !== field && !name.startsWith(`${field}.`)) {
      continue;
    }
    for (const v of values ?? []) {
      const text = String(v?.value ?? '').trim();
      const vocabulary = text.includes(HIERARCHY_DELIMITER);
      if (same(text, value) || (vocabulary && same(hierarchyLeaf(text), value))) {
        return { language: valueLanguage(v), whole: vocabulary ? text : null };
      }
    }
  }
  return null;
}

/** Is a value with these facts (null: not known) for a visitor in lang? */
export function shownIn(facts, lang) {
  const want = primaryLanguage(lang);
  return !facts || Boolean(facts.whole) || !facts.language || !want || facts.language === want;
}

/**
 * A memo of looked-up values: lookUp(api, facet, value, opts) -> Promise<facts | null>.
 * opts: field (dc.subject), get (the options of api.get, e.g. ctx.shared), log.
 * A failed lookup (REST down, an HTTP error) is logged and not remembered.
 */
export function valueLanguages({ ttlMs = 60 * 60 * 1000, max = 5000 } = {}) {
  const memo = new Map(); // facet|value -> { until, promise }
  return async function lookUp(api, facet, value, { field = 'dc.subject', get, log = console } = {}) {
    const key = `${facet}|${value}`;
    const hit = memo.get(key);
    if (hit && hit.until > Date.now()) {
      return hit.promise;
    }
    const path = `/api/discover/search/objects?f.${encodeURIComponent(facet)}=${encodeURIComponent(value)},equals&size=1&projection=allLanguages`;
    const entry = { until: Date.now() + ttlMs, promise: null };
    entry.promise = (async () => {
      let r;
      try {
        r = await api.get(path, get);
      } catch (error) {
        if (isBackendDown(error)) {
          log.error(`value language: REST ${path}: ${error.name}: ${error.message}`);
          memo.delete(key);
          return null;
        }
        throw error;
      }
      if (!r.ok) {
        log.error(`value language: REST ${path}: HTTP ${r.status}`);
        memo.delete(key);
        return null;
      }
      const item = r.body?._embedded?.searchResult?._embedded?.objects?.[0]?._embedded?.indexableObject;
      return item ? valueFacts(item, value, field) : null;
    })();
    if (memo.size >= max) {
      memo.delete(memo.keys().next().value); // the oldest
    }
    memo.set(key, entry);
    // a bug in the lookup reaches the caller; it is not remembered
    entry.promise.then(null, () => memo.delete(key));
    return entry.promise;
  };
}
