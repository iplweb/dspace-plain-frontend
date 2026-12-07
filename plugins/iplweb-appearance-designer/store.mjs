// Reading and publishing themes through the REST API, exactly as
// dspace-iplweb's appearance-store.service.ts does (administrators only; the
// backend checks the rights on every PATCH):
//
//   published theme   Site field dspace.cms.theme (one value, no language)
//   history           field dspace.cms.theme-history on the "Administrator"
//                     group, newest first, at most HISTORY_SIZE values (the
//                     Site object is public, the group is not)

export const THEME_FIELD = 'dspace.cms.theme';
export const HISTORY_FIELD = 'dspace.cms.theme-history';
export const HISTORY_SIZE = 20;

export class StoreError extends Error {}

function fail(r, what) {
  throw new StoreError(`${what}: ${r.status} ${r.error?.message ?? ''}`.trim());
}

/** The Site object, fresh from the backend (not from the shared cache). */
export async function loadSite(api) {
  const r = await api.get('/api/core/sites');
  if (!r.ok) {
    fail(r, 'reading the site');
  }
  const site = r.body?._embedded?.sites?.[0];
  if (!site) {
    throw new StoreError('the repository has no Site object');
  }
  return site;
}

/** Published theme JSON of a Site object, or ''. */
export const publishedOf = (site) => site?.metadata?.[THEME_FIELD]?.[0]?.value || '';

/** The "Administrator" group, which holds the history. */
export async function adminGroup(api) {
  const r = await api.get('/api/eperson/groups/search/byMetadata?query=Administrator&size=20');
  if (!r.ok) {
    fail(r, 'reading the Administrator group');
  }
  const group = (r.body?._embedded?.groups ?? []).find((g) => g.name === 'Administrator');
  if (!group) {
    throw new StoreError('the "Administrator" group was not found');
  }
  return group;
}

/** One history value as shown in the list. */
export function historyEntry(json) {
  try {
    const data = JSON.parse(json);
    return { json, savedAt: data?.meta?.savedAt, savedBy: data?.meta?.savedBy, note: data?.meta?.note, name: data?.name };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { json };
    }
    throw error;
  }
}

export async function loadHistory(api) {
  const group = await adminGroup(api);
  return (group.metadata?.[HISTORY_FIELD] ?? []).map((v) => historyEntry(v.value));
}

/** Operations replacing all values of a field (whether the field has values or not). */
export function replaceField(dso, field, values) {
  const ops = [];
  if (dso.metadata?.[field]?.length) {
    ops.push({ op: 'remove', path: `/metadata/${field}` });
  }
  for (const value of values) {
    ops.push({ op: 'add', path: `/metadata/${field}/-`, value: { value, language: null } });
  }
  return ops;
}

/**
 * Publishes a theme (JSON text; null or '' removes the theme). The previously
 * published theme goes to the history. Returns null, or a warning when the
 * theme was published but the history could not be updated.
 */
export async function publish(api, json) {
  const site = await loadSite(api);
  const previous = publishedOf(site) || null;
  const ops = replaceField(site, THEME_FIELD, json ? [json] : []);
  if (ops.length) {
    const r = await api.patch(`/api/core/sites/${site.uuid}`, ops);
    if (!r.ok) {
      fail(r, 'publishing');
    }
  }
  if (!previous || previous === json) {
    return null;
  }
  try {
    const group = await adminGroup(api);
    const old = (group.metadata?.[HISTORY_FIELD] ?? []).map((v) => v.value).filter((v) => v !== previous);
    const r = await api.patch(`/api/eperson/groups/${group.id ?? group.uuid}`,
      replaceField(group, HISTORY_FIELD, [previous, ...old].slice(0, HISTORY_SIZE)));
    if (!r.ok) {
      fail(r, 'saving the history');
    }
    return null;
  } catch (error) {
    // the theme is published at this point; report why the history was not kept
    if (error instanceof StoreError) {
      return error.message;
    }
    throw error;
  }
}
