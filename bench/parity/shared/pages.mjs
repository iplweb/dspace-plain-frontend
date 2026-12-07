// Data loading for each page: the same REST requests, in the same order of
// dependencies, as dspace-angular 10.1 makes when it renders the page on the
// server (recorded with a logging proxy between Angular SSR and the backend).

import { granted, meta } from './api.mjs';

/** Features dspace-angular checks on the Site object (menus, footer, header). */
const SITE_FEATURES = [
  'administratorOf', 'canSeeQA', 'coarNotifyEnabled', 'canManageGroups', 'isCommunityAdmin',
  'isCollectionAdmin', 'canEditItem', 'canSubmit', 'canSendFeedback',
  'epersonRegistration', 'epersonForgotPassword',
];

/** Relations shown on the item page of an entity type. */
const RELATION_LABELS = {
  Publication: ['isProjectOfPublication', 'isOrgUnitOfPublication', 'isJournalIssueOfPublication'],
};

const enc = encodeURIComponent;

function authorization(api, objectPath, feature) {
  const uri = `${api.publicBase}/api${objectPath}`;
  return api.get(`/api/authz/authorizations/search/object?uri=${enc(uri)}&feature=${feature}&embed=feature`);
}

/**
 * What every page needs: root, authentication, site, menus.
 * @param statisticsOn  object the "Statistics" menu entry is checked on
 *   (the page's object; the Site on pages without one)
 */
export async function loadApp(api, statisticsOn = null) {
  const [, , , , , , browses, sites] = await Promise.all([
    api.get('/api'),
    api.get('/api/authn/status'),
    api.get('/api/config/properties/audit.enabled'),
    api.get('/api/config/properties/contentreport.enable'),
    api.get('/api/system/scripts/metadata-import'),
    api.get('/api/system/scripts/metadata-export'),
    api.get('/api/discover/browses?size=9999'),
    api.get('/api/core/sites?projection=allLanguages'),
    api.get('/api/config/properties/submit.type-bind.field'),
    api.get('/api/system/systemwidealerts/search/active'),
  ]);
  const site = sites.body?._embedded?.sites?.[0];
  if (!site) {
    return { site, can: {}, browses: [] };
  }
  const sitePath = `/core/sites/${site.uuid}`;
  const checks = await Promise.all([
    ...SITE_FEATURES.map((f) => authorization(api, sitePath, f)),
    authorization(api, statisticsOn ?? sitePath, 'canViewUsageStatistics'),
  ]);
  const can = Object.fromEntries(SITE_FEATURES.map((f, i) => [f, granted(checks[i])]));
  can.canViewUsageStatistics = granted(checks.at(-1));
  return {
    site,
    can,
    browses: browses.body?._embedded?.browses ?? [],
  };
}

export async function loadHome(api) {
  const [app, , communities, , , , recent] = await Promise.all([
    loadApp(api),
    api.get('/api/discover'),
    api.get('/api/core/communities/search/top?page=0&size=5&sort=dc.title,ASC'),
    api.get('/api/discover/search'),
    api.get('/api/config/properties/websvc.opensearch.enable'),
    api.get('/api/config/properties/websvc.opensearch.svccontext'),
    api.get('/api/discover/search/objects?sort=dc.date.accessioned,DESC&page=0&size=5&dsoType=ITEM&embed=thumbnail'),
  ]);
  return {
    app,
    communities: communities.body?._embedded?.communities ?? [],
    recent: (recent.body?._embedded?.searchResult?._embedded?.objects ?? [])
      .map((o) => o._embedded?.indexableObject).filter(Boolean),
  };
}

export async function loadItem(api, uuid) {
  const itemEmbeds = 'embed=owningCollection%2FparentCommunity%2FparentCommunity&embed=relationships'
    + '&embed=version%2Fversionhistory&embed=thumbnail';
  const [app, found] = await Promise.all([
    loadApp(api, `/core/items/${uuid}`),
    api.get(`/api/core/items/search/findByCustomURL?q=${uuid}&${itemEmbeds}`),
  ]);
  if (found.status !== 200 || !found.body) {
    return { app, status: found.status };
  }
  const item = found.body;
  const id = item.uuid;
  const p = `/core/items/${id}`;
  const entityType = meta(item, 'dspace.entity.type');
  const [bundles] = await Promise.all([
    api.get(`/api${p}/bundles?embed=primaryBitstream&embed.size=bitstreams=5&embed=bitstreams%2Fformat`),
    api.get(`/signposting/links/${id}`),
    api.get(`/api/core/edititems/search/findModesById?uuid=${id}`),
    api.get(`/api/config/correctiontypes/search/findByItem?uuid=${id}`),
    api.get(`/api${p}/version?embed=versionhistory`),
    authorization(api, p, 'canCreateVersion'),
    authorization(api, p, 'canEditMetadata'),
    api.get('/api/config/properties/versioning.item.history.include.submitter'),
    api.get(`/api/ldn/notifyrequests/${id}`),
    api.get(`/api/integration/qualityassurancesources/search/byTarget?target=${id}`),
    api.get('/api/config/properties/cc.license.uri'),
    api.get('/api/config/properties/cc.license.name'),
    api.get(`/api${p}/mappedCollections?page=0&size=5`),
    api.get('/api/discover/browses/search/byFields?fields=dc.contributor.author,dc.creator'),
    api.get(`/api${p}/bundles?size=9999`),
    api.get(`/api${p}/bundles?size=9999&embed=primaryBitstream`),
    ...(RELATION_LABELS[entityType] ?? []).map((label) => api.get(
      `/api/core/relationships/search/byLabel?page=0&size=5&label=${label}&dso=${id}`
      + '&embed=leftItem%2Fthumbnail&embed=rightItem%2Fthumbnail&embed=relationshipType')),
  ]);
  const original = (bundles.body?._embedded?.bundles ?? []).find((b) => b.name === 'ORIGINAL');
  let files = [];
  if (original) {
    const [list] = await Promise.all([
      api.get(`/api/core/bundles/${original.uuid}/bitstreams?page=0&size=5&embed=accessStatus`),
      ...(original._embedded?.bitstreams?._embedded?.bitstreams ?? [])
        .slice(0, 1).map((b) => authorization(api, `/core/bitstreams/${b.uuid}`, 'canDownload')),
    ]);
    const formats = new Map((original._embedded?.bitstreams?._embedded?.bitstreams ?? [])
      .map((b) => [b.uuid, b._embedded?.format?.mimetype]));
    files = (list.body?._embedded?.bitstreams ?? []).map((b) => ({ ...b, mimetype: formats.get(b.uuid) }));
  }
  return { app, status: 200, item, files };
}
