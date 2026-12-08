// Authorization features (DSpace /api/authz): what the current user may do.
//
// dspace-angular asks one request per feature and object; here every feature
// of one object is asked in a single request:
//   GET /api/authz/authorizations/search/objects?type=core.items&uuid=<id>&feature=a&feature=b…
// For the site (menus: administratorOf, isCommunityAdmin, canSubmit, …) that
// is one request per logged-in page, made by ctx.features().

import { list } from './api.mjs';

/**
 * Granted features of one object, in one request.
 * @param {object} api       a REST client (ctx.api: as the visitor)
 * @param {string} type      'core.sites', 'core.items', 'core.collections', 'core.communities',
 *                           'core.bitstreams', 'eperson.epersons', 'eperson.groups', …
 * @param {string} uuid
 * @param {string[]} features
 * @returns {Promise<Set<string>>}
 */
export async function objectFeatures(api, type, uuid, features) {
  if (!features.length) {
    return new Set();
  }
  const params = features.map((f) => `&feature=${encodeURIComponent(f)}`).join('');
  const r = await api.get(`/api/authz/authorizations/search/objects?type=${type}&uuid=${uuid}${params}`
    + `&embed=feature&size=${features.length}`);
  return grantedFrom(r.body);
}

/**
 * Granted features of an object given by its REST URL (as dspace-angular's
 * isAuthorized(feature, objectUrl)). Without `features` all granted features
 * are returned (one request either way).
 */
export async function uriFeatures(api, uri, features = []) {
  if (features.length === 1) {
    const r = await api.get(`/api/authz/authorizations/search/object?uri=${encodeURIComponent(uri)}`
      + `&feature=${encodeURIComponent(features[0])}&embed=feature`);
    return grantedFrom(r.body);
  }
  const r = await api.get(`/api/authz/authorizations/search/object?uri=${encodeURIComponent(uri)}&embed=feature&size=100`);
  const all = grantedFrom(r.body);
  return features.length ? new Set(features.filter((f) => all.has(f))) : all;
}

function grantedFrom(body) {
  const granted = new Set();
  for (const a of list(body, 'authorizations')) {
    const id = a._embedded?.feature?.id ?? String(a.id).split('_')[1];
    if (id) {
      granted.add(id);
    }
  }
  return granted;
}

/** UUID of the Site object (same for everybody; shared cache). */
export async function siteUuid(publicApi, sharedOpts) {
  // the same URL as the layout's loadChrome, so it is one cache entry
  const r = await publicApi.get('/api/core/sites?projection=allLanguages', sharedOpts);
  return list(r.body, 'sites')[0]?.uuid ?? null;
}

/**
 * Is one feature granted on an object, as dspace-angular's
 * AuthorizationDataService.isAuthorized(feature, objectUrl)? Without an
 * object: on the Site. Asked as the visitor (ctx.api): for anonymous visitors
 * the answer is shared by all of them (ctx.shared), a logged-in user gets
 * their own.
 *   GET /api/authz/authorizations/search/object?uri=<object URL>&feature=<feature>
 * @param {object} ctx
 * @param {string} feature
 * @param {string|null} [objectPath] REST path below /api, e.g. '/core/items/<uuid>'
 * @returns {Promise<boolean>}
 */
export async function isAuthorized(ctx, feature, objectPath = null) {
  let path = objectPath;
  if (!path) {
    const uuid = await siteUuid(ctx.publicApi, ctx.shared);
    if (!uuid) {
      return false;
    }
    path = `/core/sites/${uuid}`;
  }
  const uri = encodeURIComponent(ctx.api.objectUri(path));
  const r = await ctx.api.get(`/api/authz/authorizations/search/object?uri=${uri}&feature=${encodeURIComponent(feature)}`, ctx.shared);
  return (r.body?.page?.totalElements ?? 0) > 0;
}
