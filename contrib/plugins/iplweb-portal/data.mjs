// The numbers of contrib/plugins/iplweb-portal: counters, community item
// counts, browse counts, access status of the recent items. Everything is
// read anonymously through the shared REST cache (ctx.shared, SHARED_TTL_MS),
// so a home page costs a few requests at most once per that time; the home
// page itself is cached whole on top of it. The one exception, downloads in
// the current year, comes from DSpace's statistics Solr core (configured
// address, answers kept for an hour).

import { list, meta } from '../../../src/core/api.mjs';

// a list's page (browse entries and items), or a search's: DSpace gives that
// one only inside _embedded.searchResult
const total = (r) => {
  const n = (r?.ok && (r.body?.page ?? r.body?._embedded?.searchResult?.page))?.totalElements;
  return Number.isFinite(n) ? n : null;
};
const DOWNLOADS_TTL_MS = 60 * 60 * 1000;
const SOLR_TIMEOUT_MS = 3000;

/** Items visible to anonymous visitors (the repository, or one community / collection). */
export async function itemCount(ctx, scope = null) {
  const r = await ctx.publicApi.get(`/api/discover/search/objects?dsoType=ITEM&size=1${scope ? `&scope=${scope}` : ''}`, ctx.shared);
  return total(r);
}

/** Entries of a browse index of values (authors, subjects), or null. */
export async function browseEntries(ctx, id) {
  return total(await ctx.publicApi.get(`/api/discover/browses/${encodeURIComponent(id)}/entries?size=1`, ctx.shared));
}

/** Years of the first and the last item of a date browse index ("1979–2026"), or null. */
export async function dateRange(ctx, id) {
  const year = async (order) => {
    const r = await ctx.publicApi.get(`/api/discover/browses/${encodeURIComponent(id)}/items?sort=default,${order}&size=1`, ctx.shared);
    const item = r.ok ? list(r.body, 'items')[0] : null;
    return /^\d{4}/.exec(meta(item, 'dc.date.issued'))?.[0] ?? null;
  };
  const [from, to] = await Promise.all([year('ASC'), year('DESC')]);
  if (!from || !to) {
    return null;
  }
  return from === to ? from : `${from}–${to}`;
}

const downloads = new Map(); // solr URL + year -> { until, promise }

/** File downloads (ORIGINAL bundle, no bots) this year, from the statistics core; null when it cannot be told. */
export function downloadsThisYear(solr, core, now = new Date()) {
  const year = now.getFullYear();
  const key = `${solr}/${core}#${year}`;
  const hit = downloads.get(key);
  if (hit && hit.until > Date.now()) {
    return hit.promise;
  }
  const q = `type:0 AND statistics_type:view AND bundleName:ORIGINAL AND -isBot:true AND time:[${year}-01-01T00:00:00Z TO NOW]`;
  const url = `${solr}/${core}/select?q=${encodeURIComponent(q)}&rows=0&wt=json`;
  const entry = { until: Date.now() + DOWNLOADS_TTL_MS, promise: null };
  const failed = (message) => {
    console.error(`portal: statistics Solr ${solr}/${core}: ${message}; downloads not shown`);
    entry.until = Date.now() + 5 * 60 * 1000; // try again sooner
    return null;
  };
  entry.promise = fetch(url, { signal: AbortSignal.timeout(SOLR_TIMEOUT_MS) })
    .then(async (r) => {
      if (!r.ok) {
        return failed(`HTTP ${r.status}`);
      }
      const n = (await r.json())?.response?.numFound;
      return Number.isFinite(n) ? n : failed('no numFound in the answer');
    })
    .catch((error) => {
      // unreachable or slow Solr, or not JSON: the counter is left out, the page is not affected
      if (error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof TypeError || error instanceof SyntaxError) {
        return failed(error.message);
      }
      throw error;
    });
  downloads.set(key, entry);
  const { promise } = entry;
  return promise;
}

/** The counters of the statistics bar: [{ id, value }] (those below their minimum left out). */
export async function counters(ctx, stats, browses) {
  const has = (id) => browses.some((b) => b.id === id);
  const values = await Promise.all(stats.counters.map((id) => {
    switch (id) {
      case 'items':
        return itemCount(ctx);
      case 'authors':
        return has('author') ? browseEntries(ctx, 'author') : null;
      case 'fulltext':
        return ctx.publicApi.get('/api/discover/search/objects?dsoType=ITEM&size=1&f.has_content_in_original_bundle=true,equals', ctx.shared)
          .then(total);
      case 'downloads':
        return downloadsThisYear(stats.solr, stats.solrCore);
      default:
        return null;
    }
  }));
  return stats.counters.map((id, i) => ({ id, value: values[i] }))
    .filter((c) => c.value !== null && c.value >= stats.minimum[c.id]);
}

/** Items in a community: its archivedItemsCount when DSpace counts them, else a search in its scope. */
export async function communityCount(ctx, community) {
  const n = community.archivedItemsCount;
  return Number.isFinite(n) && n >= 0 ? n : itemCount(ctx, community.uuid);
}

/** Counts of the browse box: { id -> "1 946" | "1979–2026" | null }. */
export async function browseCounts(ctx, indexes, browses) {
  const out = {};
  await Promise.all(indexes.map(async (id) => {
    const b = browses.find((x) => x.id === id);
    if (!b) {
      return;
    }
    if (b.browseType === 'valueList') {
      out[id] = await browseEntries(ctx, id);
    } else if (b.browseType === 'flatBrowse' && b.dataType === 'date') {
      out[id] = await dateRange(ctx, id);
    } else if (b.browseType === 'flatBrowse') {
      out[id] = total(await ctx.publicApi.get(`/api/discover/browses/${encodeURIComponent(id)}/items?size=1`, ctx.shared));
    }
  }));
  return out;
}

/** Access status of an item ("open.access", "embargo", …) or null. */
export async function accessStatus(ctx, item) {
  const r = await ctx.publicApi.get(`/api/core/items/${item.uuid}/accessStatus`, ctx.shared);
  return r.ok ? r.body?.status ?? null : null;
}
