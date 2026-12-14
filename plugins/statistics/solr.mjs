// Countries and cities of the whole repository, for /statistics.
//
// DSpace's usage reports give the Site object only its most viewed items
// (UsageReportUtils.getUsageReportsOfDSO); TopCountries and TopCities of the
// Site come back empty, and those of a community count only the views of
// the community's own page (StatisticsDataVisits: type:4 AND id:<uuid>), so
// adding communities up would not give the repository either. The REST API
// has no other way to them, so with STATISTICS_SOLR set they are read from
// DSpace's statistics core itself: one facet query (countries and cities of
// the views of items, collections and communities, without bots, as
// DSpace's own reports filter them), kept for STATISTICS_SOLR_TTL_MS for
// every visitor. Without the setting, or when Solr does not answer, the
// page shows what DSpace gives (the most viewed items).

const TIMEOUT_MS = 3000;
const RETRY_MS = 5 * 60 * 1000;
const CITIES = 100; // DSpace's usage-statistics.topCitiesLimit
// DSpace's reports: views only (search and workflow events have a statistics_type of their own), no bots
const QUERY = 'type:(2 OR 3 OR 4)';
const FILTERS = ['-(statistics_type:[* TO *] AND -statistics_type:view)', '-isBot:true'];

const cache = new Map(); // solr core URL -> { until, promise }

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

/** The facet query's URL for a statistics core ("http://solr:8983/solr/statistics"). */
export function siteGeoUrl(core) {
  const params = new URLSearchParams({ q: QUERY, rows: '0', wt: 'json', facet: 'true', 'facet.mincount': '1' });
  for (const fq of FILTERS) {
    params.append('fq', fq);
  }
  params.append('facet.field', 'countryCode');
  params.append('facet.field', 'city');
  params.set('f.countryCode.facet.limit', '-1');
  params.set('f.city.facet.limit', String(CITIES));
  return `${core}/select?${params}`;
}

/** Solr's answer as { countries: [{ code, views }], cities: [{ label, views }] }; null when it is not one. */
export function siteGeoFromSolr(body) {
  const fields = body?.facet_counts?.facet_fields;
  if (!fields || typeof fields !== 'object') {
    return null;
  }
  return {
    countries: pairs(fields.countryCode).filter((p) => /^[A-Z]{2}$/.test(p.value)).map((p) => ({ code: p.value, views: p.views })),
    cities: pairs(fields.city).map((p) => ({ label: p.value, views: p.views })),
  };
}

/**
 * Countries and cities of the repository from the statistics core, or null
 * (no core configured, Solr unreachable or not answering as expected).
 * @param {{solr: string|null, solrCore: string, ttlMs: number}} settings
 */
export function siteGeo(settings) {
  if (!settings?.solr) {
    return Promise.resolve(null);
  }
  const core = `${settings.solr}/${settings.solrCore}`;
  const hit = cache.get(core);
  if (hit && hit.until > Date.now()) {
    return hit.promise;
  }
  const entry = { until: Date.now() + settings.ttlMs, promise: null };
  const failed = (message) => {
    console.error(`statistics: Solr ${core}: ${message}; repository countries and cities not shown`);
    entry.until = Date.now() + Math.min(RETRY_MS, settings.ttlMs);
    return null;
  };
  entry.promise = fetch(siteGeoUrl(core), { signal: AbortSignal.timeout(TIMEOUT_MS) })
    .then(async (r) => {
      if (!r.ok) {
        return failed(`HTTP ${r.status}`);
      }
      return siteGeoFromSolr(await r.json()) ?? failed('no facets in the answer');
    })
    .catch((error) => {
      // unreachable or slow Solr, or not JSON: the page goes without these reports
      if (error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof TypeError || error instanceof SyntaxError) {
        return failed(error.message);
      }
      throw error;
    });
  cache.set(core, entry);
  return entry.promise;
}

/** Forgets the cached answers (tests). */
export function clearSiteGeo() {
  cache.clear();
}
