// Which nodes of a hierarchical browse (browseType "hierarchicalBrowse") are
// used by items: the tree view shows only those and their ancestors, and the
// Browse menu leaves the index out when no node is used. dspace-angular shows
// the whole vocabulary.
//
// The browse's facetType (e.g. "subject") says which discovery facet holds
// the values; a node is used when an item has its value (entry.value, which
// is what DSpace stores: "A::B::C" with vocabulary.plugin.<name>.hierarchy.store
// = true, the default; the node's own value otherwise).
//
// Hierarchical values (a child's value starts with its parent's value and the
// delimiter): a discovery facet of type "hierarchical" (DSpace's
// searchFilterSubject) lists only the top level of every value (the
// <facet>_tax_0_filter field), but a facet prefix query searches the whole
// values (the <facet>_prefix field, lowercase, from any word start). So:
//   1. facets/<facet>?size=1                   anything indexed at all? (empty
//                                              repository: the only call)
//   2. vocabularyEntryDetails/search/top       the top nodes (pages as the tree view)
//   3. children of the first top node with children: are values hierarchical?
//   4. facets/<facet>?prefix=<top value>       for every top node: the used
//                                              values below it, with counts
// A used value "A::B::C" keeps A, A::B and A::B::C.
//
// Plain values (the node's own value): every value is its own top level, so
// the facet's pages (size 100) are the used values; the vocabulary is walked
// (children of every node, the tree view's URLs) to find their ancestors.
//
// Counts: the facet's count of the value, shown for a node with no used node
// below it (for a branch the items below it are not counted by any facet).
//
// The answer is the same for every visitor (the anonymous client: items only
// they can see do not count) and kept for sharedTtlMs, so the menu costs
// nothing on most pages; the REST answers themselves go to the shared cache.
// When REST fails or a limit below is reached the answer is null: then the
// whole tree is shown and the menu entry stays, as before.

import { list } from '../../src/core/api.mjs';

/** Page size of facet requests (DSpace's rest.search.max.results, 100 by default). */
const FACET_SIZE = 100;
/** Most facet pages read for one prefix (or, for plain values, the whole facet). */
export const MAX_FACET_PAGES = 50;
/** Most children requests while walking a vocabulary of plain values. */
export const MAX_WALK = 500;
/** Most extra pages of one list of vocabulary entries. */
const MAX_ENTRY_PAGES = 50;
/** Most remembered answers (one per browse and scope). */
const MAX_MEMO = 500;
/** DSpace's default vocabulary delimiter (vocabulary.plugin.<name>.delimiter). */
const DEFAULT_DELIMITER = '::';

const memo = new Map();

/** Forgets the remembered answers (tests). */
export function forgetUsedNodes() {
  memo.clear();
}

/** A value as DSpace puts it into the facet prefix field (StringUtils.normalizeSpace). */
export const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** The facet prefix that finds a value: from its first word character, lowercase (DSpace lowercases it too). */
function prefixOf(value) {
  const at = value.search(/[\p{L}\p{N}_]/u);
  return at < 0 ? '' : value.slice(at).toLowerCase();
}

const hasChildren = (entry) => entry.otherInformation?.hasChildren === 'true';

/** The REST id of an entry detail (the tree view's form: "<vocabulary>:<id>", colon not encoded). */
function restId(entry, vocabulary) {
  const id = entry.otherInformation?.id ?? entry.id ?? '';
  return encodeURIComponent(id.startsWith(`${vocabulary}:`) ? id : `${vocabulary}:${id}`).replace(/%3A/g, ':');
}

/**
 * A paged list of vocabulary entries with the URLs of the tree view (first
 * page without page/size, then page=k&size=n), all pages. Null on failure or
 * past the limit.
 */
async function allEntries(api, shared, path, name, searchParams = '') {
  const sep = path.includes('?') ? '&' : '?';
  const first = await api.get(`${path}${searchParams ? `${sep}${searchParams}` : ''}`, shared);
  if (!first.ok) {
    return null;
  }
  const page = first.body.page ?? { totalPages: 1, size: 20 };
  if (page.totalPages - 1 > MAX_ENTRY_PAGES) {
    return null;
  }
  const rest = [];
  for (let k = 1; k < page.totalPages; k += 1) {
    rest.push(api.get(`${path}${sep}page=${k}&size=${page.size}${searchParams ? `&${searchParams}` : ''}`, shared));
  }
  const answers = await Promise.all(rest);
  if (answers.some((r) => !r.ok)) {
    return null;
  }
  return [first, ...answers].flatMap((r) => list(r.body, name));
}

/** All values of a facet (optionally with a prefix) as [label, count]; null on failure or past the limit. */
async function facetValues(api, shared, facet, scope, prefix = null) {
  const out = [];
  for (let page = 0; page < MAX_FACET_PAGES; page += 1) {
    const params = new URLSearchParams({ page: String(page), size: String(FACET_SIZE) });
    if (prefix) {
      params.set('prefix', prefix);
    }
    if (scope) {
      params.set('scope', scope);
    }
    // eslint-disable-next-line no-await-in-loop
    const r = await api.get(`/api/discover/facets/${encodeURIComponent(facet)}?${params}`, shared);
    if (!r.ok) {
      return null;
    }
    const values = list(r.body, 'values');
    for (const v of values) {
      out.push([v.label, v.count]);
    }
    if (!r.body._links?.next || values.length < FACET_SIZE) {
      return out;
    }
  }
  return null;
}

/**
 * The delimiter of hierarchical values seen in a parent and its children, or
 * null when the children's values do not start with the parent's (plain values).
 */
export function delimiterOf(parent, children) {
  const p = normalize(parent.value);
  for (const child of children) {
    const v = normalize(child.value);
    const label = normalize(child.display);
    if (label === v) {
      // a plain value (the label), or with hierarchy.suggest the display is the whole value too:
      // only the default delimiter tells them apart ("Alpha child 1" below "Alpha" is plain)
      if (v.startsWith(p + DEFAULT_DELIMITER)) {
        return DEFAULT_DELIMITER;
      }
    } else if (label && v.startsWith(p) && v.endsWith(label) && v.length > p.length + label.length) {
      // <parent value><delimiter><label>
      return v.slice(p.length, v.length - label.length);
    }
  }
  return null;
}

/** The used nodes from used values: { any, kept: Map<value, count|null>, branches: Set<value> }. */
function fromValues(used, ancestorsOf) {
  const kept = new Map();
  const branches = new Set();
  for (const [value, count] of used) {
    const chain = ancestorsOf(value);
    if (!chain) {
      continue; // not a node of the vocabulary
    }
    chain.forEach((v, i) => {
      if (i < chain.length - 1) {
        branches.add(v);
      }
      if (!kept.has(v) || kept.get(v) === null) {
        kept.set(v, i === chain.length - 1 ? count : null);
      }
    });
  }
  // a used node with used nodes below it: its own count is not the items below it
  for (const v of branches) {
    kept.set(v, null);
  }
  return { any: kept.size > 0, kept, branches };
}

/** The used values below the top nodes, for hierarchical values joined by `delimiter`. */
async function hierarchicalUse(api, shared, def, scope, tops, delimiter) {
  const answers = await Promise.all(tops.map(async (top) => {
    const value = normalize(top.value);
    const prefix = prefixOf(value);
    if (!prefix) {
      return [];
    }
    const found = await facetValues(api, shared, def.facetType, scope, prefix);
    // the prefix field also has the values from every later word start, lowercase: keep the top's own
    return found && found.filter(([label]) => label === value || label.startsWith(value + delimiter));
  }));
  if (answers.some((a) => a === null)) {
    return null;
  }
  const counts = new Map();
  for (const [label, count] of answers.flat()) {
    counts.set(label, Math.max(count, counts.get(label) ?? 0));
  }
  return fromValues(counts, (value) => {
    const parts = value.split(delimiter);
    return parts.map((_, i) => parts.slice(0, i + 1).join(delimiter));
  });
}

/** The used values among plain values: the whole facet, ancestors from a walk of the vocabulary. */
async function plainUse(api, shared, def, scope, tops) {
  const used = await facetValues(api, shared, def.facetType, scope);
  if (!used) {
    return null;
  }
  const parentOf = new Map(); // value -> parent value (null at the top)
  let level = tops.map((entry) => ({ entry, parent: null }));
  let budget = MAX_WALK;
  while (level.length) {
    for (const { entry, parent } of level) {
      const v = normalize(entry.value);
      if (!parentOf.has(v)) {
        parentOf.set(v, parent);
      }
    }
    const open = level.filter(({ entry }) => hasChildren(entry));
    if (open.length > budget) {
      return null;
    }
    budget -= open.length;
    // eslint-disable-next-line no-await-in-loop
    const children = await Promise.all(open.map(({ entry }) => allEntries(api, shared,
      `/api/submission/vocabularyEntryDetails/${restId(entry, def.vocabulary)}/children`, 'children')));
    if (children.some((c) => c === null)) {
      return null;
    }
    level = open.flatMap(({ entry }, i) => children[i].map((child) => ({ entry: child, parent: normalize(entry.value) })));
  }
  return fromValues(new Map(used.map(([label, count]) => [normalize(label), count])), (value) => {
    if (!parentOf.has(value)) {
      return null;
    }
    const chain = [value];
    for (let p = parentOf.get(value); p !== null && chain.length < 50; p = parentOf.get(p)) {
      chain.unshift(p);
    }
    return chain;
  });
}

async function compute(api, shared, def, scope) {
  const facet = def.facetType;
  const params = new URLSearchParams({ size: '1' });
  if (scope) {
    params.set('scope', scope);
  }
  const any = await api.get(`/api/discover/facets/${encodeURIComponent(facet)}?${params}`, shared);
  if (!any.ok) {
    return null;
  }
  if (list(any.body, 'values').length === 0) {
    return { any: false, kept: new Map(), branches: new Set() };
  }
  const tops = await allEntries(api, shared, '/api/submission/vocabularyEntryDetails/search/top', 'vocabularyEntryDetails',
    `vocabulary=${encodeURIComponent(def.vocabulary)}`);
  if (!tops) {
    return null;
  }
  const sample = tops.find(hasChildren);
  let delimiter = DEFAULT_DELIMITER;
  if (sample) {
    const first = await api.get(`/api/submission/vocabularyEntryDetails/${restId(sample, def.vocabulary)}/children`, shared);
    if (!first.ok) {
      return null;
    }
    delimiter = delimiterOf(sample, list(first.body, 'children'));
  }
  return delimiter === null ? plainUse(api, shared, def, scope, tops) : hierarchicalUse(api, shared, def, scope, tops, delimiter);
}

/**
 * The used nodes of a hierarchical browse (its definition from
 * /api/discover/browses), in a community or collection when `scope` is given:
 * { any, kept: Map<normalized value, count|null>, branches: Set<normalized value> },
 * or null when that cannot be told (show everything then).
 */
export function usedNodes(ctx, def, scope = null) {
  if (!def?.facetType || !def.vocabulary) {
    return Promise.resolve(null);
  }
  const key = `${ctx.config.rest}|${def.vocabulary}|${def.facetType}|${scope ?? ''}`;
  const hit = memo.get(key);
  if (hit && hit.until > Date.now()) {
    return hit.promise;
  }
  const promise = compute(ctx.publicApi, ctx.shared, def, scope);
  const entry = { promise, until: Date.now() + (ctx.config.sharedTtlMs ?? 0) };
  memo.delete(key);
  memo.set(key, entry);
  while (memo.size > MAX_MEMO) {
    memo.delete(memo.keys().next().value);
  }
  // an unknown answer (REST failed) or an error is not kept
  const forget = () => {
    if (memo.get(key) === entry) {
      memo.delete(key);
    }
  };
  promise.then((r) => {
    if (r === null) {
      forget();
    }
  }, forget);
  return promise;
}
