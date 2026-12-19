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
// One query per scope, DSpace's filters (views only, no bots), with Solr's
// JSON facets: countries, the cities of each country with their coordinates
// (max(latitude), max(longitude): one city has one location in the GeoIP
// database), and the most viewed cities. A pivot over latitude and longitude
// (until 0.1.34) took 19 s on 8.7 million events: those fields have no
// docValues, and faceting on their values uninverts them; the JSON facet with
// a stat takes 2 s.
//
// Kept for every visitor for STATISTICS_SOLR_TTL_MS; after that the old answer
// is still shown while a new one is fetched. A page waits for a first answer
// at most WAIT_MS: a slower Solr (a large core) still finishes in the
// background, for the pages after it. Without the setting, or when Solr does
// not answer: null, and the pages show what DSpace gives.

import { isUuid } from '../../src/layout/util.mjs';
import { EUROPE } from './projection.mjs';

const WAIT_MS = 3000; // a page's wait for a first answer
const TIMEOUT_MS = 60000; // the query's, finishing in the background
const RETRY_MS = 5 * 60 * 1000;
const CITIES = 100; // DSpace's usage-statistics.topCitiesLimit
const MAX_ENTRIES = 1000; // scopes kept (objects' pages)
// DSpace's reports: views only (search and workflow events have a statistics_type of their own), no bots
const FILTERS = ['-(statistics_type:[* TO *] AND -statistics_type:view)', '-isBot:true'];
const TYPES = { item: 2, collection: 3, community: 4 };
const cache = new Map(); // query URL -> { until, value, pending }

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
  const params = new URLSearchParams({ q: query, rows: '0', wt: 'json' });
  for (const fq of FILTERS) {
    params.append('fq', fq);
  }
  params.set('json.facet', JSON.stringify({
    countries: {
      type: 'terms', field: 'countryCode', limit: -1,
      facet: { cities: { type: 'terms', field: 'city', limit: CITIES, facet: { lat: 'max(latitude)', lon: 'max(longitude)' } } },
    },
    cities: { type: 'terms', field: 'city', limit: CITIES },
  }));
  return `${core}/select?${params}`;
}

const coordinate = (v, max) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : null);

/** A JSON facet's buckets as [{ value, views, bucket }] (non-empty strings, positive counts). */
function buckets(facet) {
  return (Array.isArray(facet?.buckets) ? facet.buckets : [])
    .filter((b) => typeof b?.val === 'string' && b.val && Number.isInteger(b.count) && b.count > 0)
    .map((b) => ({ value: b.val, views: b.count, bucket: b }));
}

/**
 * Solr's answer as { countries: [{ code, views }], cities: [{ label, views }],
 * countryCities: [{ country, label, views }], points: [{ country, label, lat,
 * lon, views }] }; null when it is not one.
 */
export function geoFromSolr(body) {
  const facets = body?.facets;
  if (!facets || typeof facets !== 'object' || !Number.isInteger(facets.count)) {
    return null;
  }
  const countries = buckets(facets.countries).filter((c) => /^[A-Z]{2}$/.test(c.value));
  const points = [];
  const countryCities = []; // every city of each country, also those without coordinates (for a filter by country)
  for (const country of countries) {
    for (const city of buckets(country.bucket.cities)) {
      countryCities.push({ country: country.value, label: city.value, views: city.views });
      const lat = coordinate(city.bucket.lat, 90);
      const lon = coordinate(city.bucket.lon, 180);
      if (lat !== null && lon !== null) {
        points.push({ country: country.value, label: city.value, lat, lon, views: city.views });
      }
    }
  }
  return {
    countries: countries.map((c) => ({ code: c.value, views: c.views })),
    cities: buckets(facets.cities).map((c) => ({ label: c.value, views: c.views })),
    countryCities,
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
  return cached(geoUrl(core, query), core, settings, geoFromSolr);
}

const ITEMS = 60; // most viewed items asked for per view (some may be hidden from anonymous visitors)

/** The domain filter of a map view's items: views of items from that view's countries, with the choices of /statistics. */
export function viewFilter(view, { only = null, without = [] } = {}) {
  const parts = ['type:2'];
  if (only) {
    parts.push(`countryCode:${only}`);
  } else if (view === 'pl') {
    parts.push('countryCode:PL');
  } else if (view === 'eu') {
    parts.push(`countryCode:(${[...EUROPE].sort().join(' OR ')})`);
  }
  const left = without.filter((c) => /^[A-Z]{2}$/.test(c));
  if (!only && left.length) {
    parts.push(`-countryCode:(${left.join(' OR ')})`);
  }
  return parts.join(' AND ');
}

/** The query of the repository's most viewed items in each map view (pl, eu, world), with the choices of /statistics. */
export function itemsUrl(core, choices) {
  const params = new URLSearchParams({ q: scopeQuery('site'), rows: '0', wt: 'json' });
  for (const fq of FILTERS) {
    params.append('fq', fq);
  }
  const facet = {};
  for (const view of ['pl', 'eu', 'world']) {
    facet[view] = { type: 'terms', field: 'id', limit: ITEMS, domain: { filter: viewFilter(view, choices) } };
  }
  params.set('json.facet', JSON.stringify(facet));
  return `${core}/select?${params}`;
}

/** Solr's answer as { pl, eu, world: [{ id, views }] } (item UUIDs only); null when it is not one. */
export function itemsFromSolr(body) {
  const facets = body?.facets;
  if (!facets || typeof facets !== 'object' || !Number.isInteger(facets.count)) {
    return null;
  }
  const out = {};
  for (const view of ['pl', 'eu', 'world']) {
    out[view] = buckets(facets[view]).filter((b) => isUuid(b.value)).map((b) => ({ id: b.value, views: b.views }));
  }
  return out;
}

/**
 * The repository's most viewed items in each map view ({ pl, eu, world }),
 * views from the countries kept by the choices ({ only, without }); null as geo().
 */
export function viewItems(settings, choices) {
  if (!settings?.solr) {
    return Promise.resolve(null);
  }
  const core = `${settings.solr}/${settings.solrCore}`;
  return cached(itemsUrl(core, choices), core, settings, itemsFromSolr);
}

/** One answer per query URL, kept for settings.ttlMs, the old one shown while a new one comes. */
function cached(url, core, settings, parse) {
  let entry = cache.get(url);
  if (entry && entry.until > Date.now()) {
    return entry.pending && entry.value === undefined ? waitFor(entry.pending, settings) : Promise.resolve(entry.value);
  }
  if (!entry) {
    entry = { until: 0, value: undefined, pending: null };
    cache.set(url, entry);
    if (cache.size > MAX_ENTRIES) {
      cache.delete(cache.keys().next().value); // the oldest
    }
  }
  if (!entry.pending) {
    entry.pending = fetchGeo(url, core, settings, parse).then((value) => {
      entry.value = value ?? entry.value ?? null; // a failed refresh keeps the last answer
      entry.until = Date.now() + (value === null ? Math.min(RETRY_MS, settings.ttlMs) : settings.ttlMs);
      entry.pending = null;
      return entry.value;
    }, (error) => {
      entry.pending = null; // a programming error: the next page tries again
      throw error;
    });
  }
  // an old answer is shown while the new one comes
  return entry.value !== undefined ? Promise.resolve(entry.value) : waitFor(entry.pending, settings);
}

/** The answer, or null if it takes longer than the page waits (it is kept when it comes). */
function waitFor(pending, settings) {
  const ms = settings.waitMs ?? WAIT_MS;
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([pending, late]).finally(() => clearTimeout(timer));
}

/** One query; null (logged) when Solr is unreachable, slow or does not answer as expected. */
function fetchGeo(url, core, settings, parse) {
  const failed = (message) => {
    console.error(`statistics: Solr ${core}: ${message}; countries and cities from the statistics core not shown`);
    return null;
  };
  return fetch(url, { signal: AbortSignal.timeout(settings.timeoutMs ?? TIMEOUT_MS) })
    .then(async (r) => {
      if (!r.ok) {
        return failed(`HTTP ${r.status}`);
      }
      return parse(await r.json()) ?? failed('no facets in the answer');
    })
    .catch((error) => {
      // unreachable or slow Solr, or not JSON: the page goes without these
      if (error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof TypeError || error instanceof SyntaxError) {
        return failed(error.message);
      }
      throw error;
    });
}

/** Forgets the cached answers (tests). */
export function clearGeo() {
  cache.clear();
}
