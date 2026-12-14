// Countries, cities and city coordinates from DSpace's statistics core
// (STATISTICS_SOLR), for the statistics pages.
//
// The whole repository (/statistics): DSpace's usage reports give the Site
// object only its most viewed items (UsageReportUtils.getUsageReportsOfDSO);
// TopCountries and TopCities of the Site come back empty, and those of a
// community count only the views of the community's own page
// (StatisticsDataVisits: type:4 AND id:<uuid>), so adding communities up
// would not give the repository either. Here: the views of items,
// collections and communities.
//
// One object (item, collection, community): its countries and cities come
// from DSpace's reports, but those have no coordinates, which the city dots
// of the Poland map need. The same query DSpace makes for the object
// (type:<its type> AND id:<uuid>, so the dots add up to its TopCities
// table) gives them.
//
// One query per scope, DSpace's filters (views only, no bots): facets of
// countries and cities, and a pivot country → city → latitude → longitude
// (the most frequent coordinates of each city). Kept for every visitor for
// STATISTICS_SOLR_TTL_MS. Without the setting, or when Solr does not answer:
// null, and the pages show what DSpace gives.

import { isUuid } from '../../src/layout/util.mjs';

const TIMEOUT_MS = 3000;
const RETRY_MS = 5 * 60 * 1000;
const CITIES = 100; // DSpace's usage-statistics.topCitiesLimit
const MAX_ENTRIES = 1000; // scopes kept (objects' pages)
// DSpace's reports: views only (search and workflow events have a statistics_type of their own), no bots
const FILTERS = ['-(statistics_type:[* TO *] AND -statistics_type:view)', '-isBot:true'];
const TYPES = { item: 2, collection: 3, community: 4 };
const PIVOT = 'countryCode,city,latitude,longitude';

const cache = new Map(); // query URL -> { until, promise }

/** The query of a scope: 'site', or { kind: 'item'|'collection'|'community', uuid }; null when it is none. */
export function scopeQuery(scope) {
  if (scope === 'site') {
    return 'type:(2 OR 3 OR 4)';
  }
  return TYPES[scope?.kind] && isUuid(scope.uuid ?? '') ? `type:${TYPES[scope.kind]} AND id:${scope.uuid}` : null;
}

/** Solr's facet list ["PL", 12, "DE", 3] as [{ value, views }]. */
function pairs(list) {
  const out = [];
  for (let i = 0; Array.isArray(list) && i + 1 < list.length; i += 2) {
    if (typeof list[i] === 'string' && list[i] && Number.isInteger(list[i + 1]) && list[i + 1] > 0) {
      out.push({ value: list[i], views: list[i + 1] });
    }
  }
  return out;
}

/** The facet query's URL for a statistics core ("http://solr:8983/solr/statistics") and a scope's query. */
export function geoUrl(core, query) {
  const params = new URLSearchParams({ q: query, rows: '0', wt: 'json', facet: 'true', 'facet.mincount': '1' });
  for (const fq of FILTERS) {
    params.append('fq', fq);
  }
  params.append('facet.field', 'countryCode');
  params.append('facet.field', 'city');
  params.set('facet.pivot', PIVOT);
  params.set('f.countryCode.facet.limit', '-1');
  params.set('f.city.facet.limit', String(CITIES));
  params.set('f.latitude.facet.limit', '1');
  params.set('f.longitude.facet.limit', '1');
  return `${core}/select?${params}`;
}

const coordinate = (v, max) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : null);

/**
 * Solr's answer as { countries: [{ code, views }], cities: [{ label, views }],
 * points: [{ country, label, lat, lon, views }] }; null when it is not one.
 */
export function geoFromSolr(body) {
  const fields = body?.facet_counts?.facet_fields;
  if (!fields || typeof fields !== 'object') {
    return null;
  }
  const points = [];
  const pivot = body.facet_counts.facet_pivot?.[PIVOT];
  for (const country of Array.isArray(pivot) ? pivot : []) {
    if (!/^[A-Z]{2}$/.test(country?.value ?? '')) {
      continue;
    }
    for (const city of Array.isArray(country.pivot) ? country.pivot : []) {
      const lat = city?.pivot?.[0];
      const lat0 = coordinate(lat?.value, 90);
      const lon0 = coordinate(lat?.pivot?.[0]?.value, 180);
      if (typeof city.value === 'string' && city.value && lat0 !== null && lon0 !== null && Number.isInteger(city.count) && city.count > 0) {
        points.push({ country: country.value, label: city.value, lat: lat0, lon: lon0, views: city.count });
      }
    }
  }
  return {
    countries: pairs(fields.countryCode).filter((p) => /^[A-Z]{2}$/.test(p.value)).map((p) => ({ code: p.value, views: p.views })),
    cities: pairs(fields.city).map((p) => ({ label: p.value, views: p.views })),
    points,
  };
}

/**
 * Countries, cities and city points of a scope ('site' or { kind, uuid }),
 * or null (no core configured, Solr unreachable or not answering as expected).
 * @param {{solr: string|null, solrCore: string, ttlMs: number}} settings
 */
export function geo(settings, scope) {
  const query = scopeQuery(scope);
  if (!settings?.solr || !query) {
    return Promise.resolve(null);
  }
  const core = `${settings.solr}/${settings.solrCore}`;
  const url = geoUrl(core, query);
  const hit = cache.get(url);
  if (hit && hit.until > Date.now()) {
    return hit.promise;
  }
  const entry = { until: Date.now() + settings.ttlMs, promise: null };
  const failed = (message) => {
    console.error(`statistics: Solr ${core}: ${message}; countries and cities from the statistics core not shown`);
    entry.until = Date.now() + Math.min(RETRY_MS, settings.ttlMs);
    return null;
  };
  entry.promise = fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    .then(async (r) => {
      if (!r.ok) {
        return failed(`HTTP ${r.status}`);
      }
      return geoFromSolr(await r.json()) ?? failed('no facets in the answer');
    })
    .catch((error) => {
      // unreachable or slow Solr, or not JSON: the page goes without these
      if (error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof TypeError || error instanceof SyntaxError) {
        return failed(error.message);
      }
      throw error;
    });
  cache.delete(url); // re-inserted: the newest
  cache.set(url, entry);
  if (cache.size > MAX_ENTRIES) {
    cache.delete(cache.keys().next().value); // the oldest
  }
  return entry.promise;
}

/** Forgets the cached answers (tests). */
export function clearGeo() {
  cache.clear();
}
