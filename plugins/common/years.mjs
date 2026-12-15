// The years that have items, for the year links and the "from–to" lists of
// the browse by date (plugins/browse) and the date filter of the search
// (plugins/search).
//
// DSpace's date facet (GET /api/discover/facets/<filter>) never lists single
// years: FacetYearRange rounds its gap up to a multiple of ten, so it answers
// with ranges ("2010 - 2019", the first and last one cut at the oldest and the
// newest year). A range filtered to one year ([2021 TO 2021]) has a gap of one
// and gives that year's count. So: one request for the ranges, then one per
// year of the ranges that have items, as long as there are at most
// MAX_PROBES of them (else the ranges are what there is). Everything through
// the shared cache: the same for every visitor.

import { list } from '../../src/core/api.mjs';

export const MAX_PROBES = 40;
const LABEL = /^(\d{1,4})(?: - (\d{1,4}))?$/;

function facetUrl(filter, scope, range, fixed) {
  const p = new URLSearchParams();
  if (scope) {
    p.set('scope', scope);
  }
  for (const [key, value] of fixed) {
    p.append(key, value);
  }
  if (range) {
    p.set(`f.${filter}`, `[${range[0]} TO ${range[1]}],equals`);
  }
  p.set('size', range ? '1' : '100');
  return `/api/discover/facets/${encodeURIComponent(filter)}?${p}`;
}

/** The facet's ranges with items: [{ from, to, count }], the oldest first. */
async function ranges(ctx, filter, scope, within, fixed) {
  const r = await ctx.api.get(facetUrl(filter, scope, within, fixed), ctx.shared);
  if (!r.ok) {
    return [];
  }
  return list(r.body, 'values').map((v) => {
    const m = LABEL.exec(String(v.label ?? '').trim());
    return m && v.count > 0 ? { from: Number(m[1]), to: Number(m[2] ?? m[1]), count: v.count } : null;
  }).filter(Boolean).sort((a, b) => a.from - b.from);
}

/**
 * Years with items in a scope (optionally only those of [from, to]); fixed:
 * filters that always apply ([[key, value]], an entity's related items).
 * @returns {Promise<{ years: {year: number, count: number}[]|null, ranges: {from, to, count}[], min: number|null, max: number|null }>}
 *   years: every year that has items, the newest first; null when there are
 *   too many to ask for (then ranges, the decades of the facet, the newest first)
 */
export async function yearsWithItems(ctx, { filter = 'dateIssued', scope = '', within = null, fixed = [] } = {}) {
  const found = await ranges(ctx, filter, scope, within, fixed);
  if (!found.length) {
    return { years: [], ranges: [], min: null, max: null };
  }
  const min = Math.max(found[0].from, within?.[0] ?? -Infinity);
  const max = Math.min(found.at(-1).to, within?.[1] ?? Infinity);
  const candidates = [];
  for (const r of found) {
    for (let y = Math.max(r.from, min); y <= Math.min(r.to, max); y++) {
      candidates.push(y);
    }
  }
  const decades = found.map((r) => ({ from: Math.max(r.from, min), to: Math.min(r.to, max), count: r.count })).reverse();
  if (candidates.length > MAX_PROBES) {
    return { years: null, ranges: decades, min, max };
  }
  const counts = await Promise.all(candidates.map(async (year) => {
    const r = await ctx.api.get(facetUrl(filter, scope, [year, year], fixed), ctx.shared);
    const value = r.ok ? list(r.body, 'values')[0] : null;
    return { year, count: value?.count ?? 0 };
  }));
  return { years: counts.filter((c) => c.count > 0).reverse(), ranges: decades, min, max };
}

/** A year from a URL parameter: a whole number of at most four digits, else null. */
export function yearParam(value) {
  return /^\d{1,4}$/.test(String(value ?? '').trim()) ? Number(String(value).trim()) : null;
}

/**
 * The years a "from" or "to" list offers: those with items when they are
 * known, else every year from the oldest to the newest; the oldest first.
 * A year already chosen stays in the list (a link from elsewhere).
 */
export function yearOptions(info, ...chosen) {
  const set = new Set(info.years ? info.years.map((y) => y.year) : []);
  if (!info.years && info.min !== null) {
    for (let y = info.min; y <= info.max; y++) {
      set.add(y);
    }
  }
  for (const c of chosen) {
    if (c !== null && c !== undefined) {
      set.add(c);
    }
  }
  return [...set].sort((a, b) => a - b);
}
