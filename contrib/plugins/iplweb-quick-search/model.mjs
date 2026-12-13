// Quick search logic without HTTP or HTML: a port of dspace-iplweb's
// quick-search.model.ts (images/frontend/overlay/src/app/iplweb-quick-search/,
// docs/quick-search.md) — settings, the REST requests of one query, reading
// their answers into result groups, highlighting the matched text. The
// keyboard and recent-search parts live in the browser script (qs.js).

import { hierarchyLeaf, hierarchySegments } from '../../../src/core/hierarchy.mjs';
import { nameIn } from '../../../src/core/languages.mjs';
import { shownIn } from '../../../plugins/common/value-language.mjs';

export const QUICK_SEARCH_DEFAULTS = { enabled: true, resultsPerGroup: 10 };
/** characters typed before the first search */
export const MIN_QUERY_LENGTH = 2;
export const MAX_RESULTS_PER_GROUP = 50;
/** longest query the endpoint accepts (longer ones are cut) */
export const MAX_QUERY_LENGTH = 200;
/** a DSpace object UUID: the scope (community or collection) a search may be limited to */
export const SCOPE_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** The scope of a request: a UUID, or '' (anything else is ignored). */
export function readScope(value) {
  const scope = String(value ?? '').trim();
  return SCOPE_PATTERN.test(scope) ? scope.toLowerCase() : '';
}

/**
 * Settings from the configuration (`quickSearch` in plain.config.mjs) or the
 * environment (QUICK_SEARCH, QUICK_SEARCH_PER_GROUP); anything invalid → the default.
 */
export function quickSearchSettings(config = {}, env = {}) {
  const own = config.quickSearch ?? {};
  const rawEnabled = own.enabled ?? env.QUICK_SEARCH;
  const enabled = !(rawEnabled === false || rawEnabled === 'false' || rawEnabled === '0' || rawEnabled === 0);
  const n = Number(own.resultsPerGroup ?? env.QUICK_SEARCH_PER_GROUP ?? QUICK_SEARCH_DEFAULTS.resultsPerGroup);
  const resultsPerGroup = Number.isInteger(n) && n >= 1
    ? Math.min(n, MAX_RESULTS_PER_GROUP) : QUICK_SEARCH_DEFAULTS.resultsPerGroup;
  const ttl = Number(own.cacheMs ?? env.QUICK_SEARCH_CACHE_MS ?? 30000);
  const max = Number(own.cacheMax ?? env.QUICK_SEARCH_CACHE_MAX ?? 500);
  return {
    enabled,
    resultsPerGroup,
    cacheMs: Number.isFinite(ttl) && ttl >= 0 ? ttl : 30000,
    cacheMax: Number.isInteger(max) && max >= 0 ? max : 500,
  };
}

// ------------------------------------------------------------------ text

const FOLD_EXTRA = {
  ł: 'l', Ł: 'l', ß: 's', ø: 'o', Ø: 'o', đ: 'd', Đ: 'd', æ: 'a', Æ: 'a', œ: 'o', Œ: 'o',
};

/** One character lower-cased without diacritics (always one character, so indexes stay put). */
function foldChar(ch) {
  if (FOLD_EXTRA[ch]) {
    return FOLD_EXTRA[ch];
  }
  const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return (base.length === 1 ? base : ch).toLowerCase().charAt(0) || ch;
}

/** Lower case without diacritics, same length as the input ("Łódź" → "lodz"). */
export function fold(text) {
  let out = '';
  for (const ch of text) {
    // characters outside the BMP count twice in indexes: keep their length
    out += ch.length === 1 ? foldChar(ch) : ch;
  }
  return out;
}

/** Characters with a meaning in the Solr query syntax. */
const SOLR_SPECIAL = /[+\-&|!(){}[\]^"~*?:\\/]/g;

/** Words of a query, cleaned of Solr syntax, lower case. */
export function queryTokens(query) {
  return String(query ?? '').replace(SOLR_SPECIAL, ' ').toLowerCase().split(/\s+/).filter(Boolean);
}

/** Whether a query is long enough to search. */
export function isSearchable(query) {
  return String(query ?? '').trim().length >= MIN_QUERY_LENGTH && queryTokens(query).length > 0;
}

/**
 * The discovery query for what was typed: the words, the last one also as a
 * prefix ("symplec" finds "symplectic"), without Solr syntax so that no input
 * makes the search fail. Lower case keeps AND/OR/NOT words from being operators.
 */
export function discoveryQuery(query) {
  const tokens = queryTokens(query);
  if (!tokens.length) {
    return '';
  }
  const last = tokens[tokens.length - 1];
  const head = tokens.slice(0, -1);
  return [...head, last.length >= 2 ? `(${last} OR ${last}*)` : last].join(' ');
}

/** The text cut into matched and unmatched pieces [{ text, match }] (case and diacritics ignored). */
export function highlight(text, query) {
  if (!text) {
    return [];
  }
  const folded = fold(text);
  const words = [...new Set(fold(String(query ?? '')).replace(SOLR_SPECIAL, ' ').split(/\s+/).filter((w) => w.length >= 1))];
  const marks = new Array(text.length).fill(false);
  for (const word of words) {
    // the search finds other forms of a word ("repository" → "Repositories",
    // "ekonomia" → "ekonomii"): with no exact match, a shorter stem of it
    let stem = word;
    while (!folded.includes(stem) && stem.length > Math.max(5, Math.ceil(word.length * 0.7))) {
      stem = stem.slice(0, -1);
    }
    if (!folded.includes(stem)) {
      continue;
    }
    for (let at = folded.indexOf(stem); at >= 0; at = folded.indexOf(stem, at + stem.length)) {
      for (let i = at; i < at + stem.length; i += 1) {
        marks[i] = true;
      }
    }
  }
  const out = [];
  for (let i = 0; i < text.length; i += 1) {
    const last = out[out.length - 1];
    if (last && last.match === marks[i]) {
      last.text += text[i];
    } else {
      out.push({ text: text[i], match: marks[i] });
    }
  }
  return out;
}

// -------------------------------------------------------------- requests

export const GROUP_ORDER = ['items', 'authors', 'containers', 'subjects'];

function restPath(path, params) {
  const qs = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return `/api/${path}?${qs}`;
}

/**
 * The REST requests of one query (run together; each one fills a group):
 * items (without Person entities), Person entities, author names (author
 * facet, by prefix), communities and collections, subjects (subject facet,
 * by prefix). Paths below the REST base, exactly as dspace-iplweb sends them;
 * with a scope (a community or collection UUID) each one also gets the
 * discovery parameter `scope=`, which search/objects and the facets both take.
 * @returns {{ id: string, path: string, fallbackPath?: string }[]}
 */
export function quickSearchRequests(query, size, scope = '') {
  const q = discoveryQuery(query);
  const prefix = String(query ?? '').trim();
  const n = String(size);
  const objects = 'discover/search/objects';
  const path = (p, params) => restPath(p, scope ? [...params, ['scope', scope]] : params);
  return [
    {
      id: 'items',
      path: path(objects, [['query', q], ['dsoType', 'ITEM'], ['f.entityType', 'Person,notequals'], ['size', n]]),
      // the same search without the entity type filter, when the repository has no such filter (HTTP 400/422)
      fallbackPath: path(objects, [['query', q], ['dsoType', 'ITEM'], ['size', n]]),
    },
    { id: 'persons', path: path(objects, [['query', q], ['dsoType', 'ITEM'], ['f.entityType', 'Person,equals'], ['size', n]]) },
    { id: 'authorNames', path: path('discover/facets/author', [['prefix', prefix], ['size', n]]) },
    { id: 'containers', path: path(objects, [['query', q], ['dsoType', 'COMMUNITY'], ['dsoType', 'COLLECTION'], ['size', n]]) },
    { id: 'subjects', path: path('discover/facets/subject', [['prefix', prefix], ['size', n]]) },
  ];
}

// -------------------------------------------------------------- answers

function first(md, ...keys) {
  for (const key of keys) {
    const v = md?.[key]?.find((m) => m?.value)?.value;
    if (v) {
      return v;
    }
  }
  return '';
}

function all(md, ...keys) {
  return keys.flatMap((k) => (md?.[k] ?? []).map((m) => m?.value).filter((v) => typeof v === 'string' && v));
}

/** The objects of a discover/search/objects answer. */
export function searchObjects(json) {
  const objects = json?._embedded?.searchResult?._embedded?.objects ?? [];
  return objects
    .map((o) => o?._embedded?.indexableObject)
    .filter((d) => d && typeof d.uuid === 'string');
}

/** The values of a discover/facets/<name> answer. */
export function facetValues(json) {
  const values = json?._embedded?.values ?? [];
  return values.filter((v) => v && typeof v.label === 'string' && v.label.trim() !== '');
}

/** Item page path, like upstream getItemPageRoute (entity pages). */
export function itemPath(item) {
  const type = first(item.metadata, 'dspace.entity.type');
  return type && type !== 'none' ? `/entities/${encodeURIComponent(type.toLowerCase())}/${item.uuid}` : `/items/${item.uuid}`;
}

function year(date) {
  const m = /^\d{4}/.exec(date);
  return m ? m[0] : '';
}

function personName(p) {
  const family = first(p.metadata, 'person.familyName');
  const given = first(p.metadata, 'person.givenName');
  if (family) {
    return given ? `${family}, ${given}` : family;
  }
  return first(p.metadata, 'dc.title') || p.name || '';
}

function searchHref(filter, value, scope) {
  return `/search?${new URLSearchParams({ [`f.${filter}`]: `${value},equals`, ...(scope ? { scope } : {}) })}`;
}

/**
 * One result row: { id, group, title (segments), label (plain title),
 * detail (segments), badge ({ key } a message key, { text } as is, or null),
 * count?, href }.
 */
export function itemResult(item, query, index) {
  const title = first(item.metadata, 'dc.title') || item.name
    || first(item.metadata, 'organization.legalName', 'dc.identifier.uri') || item.uuid;
  const authors = all(item.metadata, 'dc.contributor.author', 'dc.creator');
  const names = authors.slice(0, 3).join('; ') + (authors.length > 3 ? ' …' : '');
  const y = year(first(item.metadata, 'dc.date.issued'));
  const type = first(item.metadata, 'dspace.entity.type');
  return {
    id: `qs-items-${index}`,
    group: 'items',
    title: highlight(title, query),
    label: title,
    detail: highlight([names, y].filter(Boolean).join(' · '), query),
    badge: type && type !== 'Publication' && type !== 'none' ? { entity: type } : null,
    href: itemPath(item),
  };
}

/** Person entity row (in the authors group). */
export function personResult(p, query, index) {
  const name = personName(p) || p.uuid;
  return {
    id: `qs-authors-${index}`,
    group: 'authors',
    title: highlight(name, query),
    label: name,
    detail: highlight([first(p.metadata, 'person.jobTitle'), first(p.metadata, 'person.affiliation.name')]
      .filter(Boolean).join(' · '), query),
    badge: { key: 'qs.type.person' },
    href: itemPath(p),
  };
}

/** Author name from the author facet: the search filtered to that author. */
export function authorResult(v, query, index, scope = '') {
  return {
    id: `qs-authors-${index}`,
    group: 'authors',
    title: highlight(v.label, query),
    label: v.label,
    detail: [],
    badge: null,
    count: v.count,
    href: searchHref('author', v.label, scope),
  };
}

export function containerResult(d, query, index, lang = '') {
  // named in the visitor's language (dc.title tagged with it, src/core/languages.mjs)
  const name = nameIn(d, lang) || first(d.metadata, 'dc.title') || d.uuid;
  const community = d.type === 'community';
  return {
    id: `qs-containers-${index}`,
    group: 'containers',
    title: highlight(name, query),
    label: name,
    detail: [],
    badge: { key: community ? 'qs.type.community' : 'qs.type.collection' },
    href: `/${community ? 'communities' : 'collections'}/${d.uuid}`,
  };
}

export function subjectResult(v, query, index, scope = '', whole = null) {
  // DSpace may index a vocabulary term by its last part only: its whole value (looked up) for the path and the link
  if (whole) {
    v = { ...v, label: whole };
  }
  return {
    id: `qs-subjects-${index}`,
    group: 'subjects',
    // a hierarchical vocabulary's value ("Field::Discipline"): the discipline, the field under it
    title: highlight(hierarchyLeaf(v.label), query),
    label: hierarchyLeaf(v.label),
    detail: hierarchySegments(v.label) ? highlight(hierarchySegments(v.label).slice(0, -1).join(' › '), query) : [],
    badge: null,
    count: v.count,
    href: searchHref('subject', v.label, scope),
  };
}

/**
 * Facet values in the order a person expects: the whole value typed, then
 * values starting with it, then a word starting with it, then the rest; more
 * items first within each.
 */
export function rankFacetValues(values, query) {
  const q = fold(String(query ?? '').trim());
  const word = new RegExp(`(^|[\\s,.;'’-])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  const rank = (label) => {
    const f = fold(label);
    if (f === q) {
      return 0;
    }
    if (f.startsWith(q)) {
      return 1;
    }
    return word.test(f) ? 2 : 3;
  };
  return values
    .map((v, i) => ({ v, i, r: rank(v.label) }))
    .sort((a, b) => a.r - b.r || (b.v.count ?? 0) - (a.v.count ?? 0) || a.i - b.i)
    .map((x) => x.v);
}

/**
 * The result groups of one query, empty groups left out, in GROUP_ORDER.
 * answers: { items, persons, authorNames, containers, subjects } (REST
 * bodies; undefined = failed or not run), and subjectFacts: { label -> facts }
 * of the subject values looked up (plugins/common/value-language.mjs). With a
 * scope, the author and subject links search within it. lang: the visitor's
 * language: communities and collections named in it, subjects tagged with
 * another language left out (untagged ones and vocabulary terms stay).
 * @returns {{ id: string, results: object[] }[]}
 */
export function buildGroups(answers, query, size, scope = '', lang = '') {
  const items = searchObjects(answers.items)
    .filter((d) => first(d.metadata, 'dspace.entity.type') !== 'Person')
    .slice(0, size)
    .map((d, i) => itemResult(d, query, i));

  const persons = searchObjects(answers.persons).slice(0, size).map((p, i) => personResult(p, query, i));
  const seen = new Set(persons.map((p) => fold(p.label)));
  const names = rankFacetValues(facetValues(answers.authorNames), query)
    .filter((v) => !seen.has(fold(v.label)));
  const authors = [...persons, ...names.map((v, i) => authorResult(v, query, persons.length + i, scope))].slice(0, size);

  const containers = searchObjects(answers.containers).slice(0, size).map((d, i) => containerResult(d, query, i, lang));
  const facts = answers.subjectFacts ?? {};
  const subjects = rankFacetValues(facetValues(answers.subjects), query)
    .filter((v) => shownIn(facts[v.label] ?? null, lang))
    .slice(0, size)
    .map((v, i) => subjectResult(v, query, i, scope, facts[v.label]?.whole ?? null));

  const groups = { items, authors, containers, subjects };
  return GROUP_ORDER.filter((g) => groups[g].length).map((g) => ({ id: g, results: groups[g] }));
}
