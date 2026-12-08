// REST of the submission, the calls dspace-angular's SubmissionRestService,
// SubmissionService and the section components make:
//
//   POST   /api/submission/workspaceitems?embed=item,sections,collection&owningCollection=<c>[&entityType=<t>]   {}
//   GET    /api/submission/workspaceitems/<id>?embed=item,sections,collection
//   PATCH  /api/submission/workspaceitems/<id>?embed=item,sections,collection     JSON Patch
//   POST   /api/submission/workspaceitems/<id>   multipart "file"                  (upload)
//   DELETE /api/submission/workspaceitems/<id>                                     (discard)
//   POST   /api/workflow/workflowitems?embed=item,sections,collection   text/uri-list <workspaceitem>  (deposit)
//
// The configuration (submission definitions, forms, upload and access
// options, vocabularies) is the same for everybody; it needs a logged-in
// user to read, so it is cached here per process, not in the shared cache.

const CONFIG_TTL_MS = 10 * 60 * 1000;
const configCache = new Map();

export const EMBED = 'embed=item,sections,collection';

/** Which REST endpoint a submission object lives at. */
export const KINDS = {
  workspaceitems: { path: '/api/submission/workspaceitems', scope: 'submission' },
  workflowitems: { path: '/api/workflow/workflowitems', scope: 'workflow' },
};

/** Forgets the cached configuration (tests). */
export function clearConfigCache() {
  configCache.clear();
}

/**
 * GET of configuration (same for every user), cached for 10 minutes. Failures are not kept.
 * @returns {Promise<any>} the body, or null when DSpace refused
 */
export function config(api, path) {
  const key = `${api.rest}|${path.replace(/^https?:\/\/[^/]+(\/[^/]+)?\/api/, '/api')}`;
  const hit = configCache.get(key);
  if (hit && hit.until > Date.now()) {
    return hit.promise;
  }
  const promise = api.get(path).then((r) => {
    if (!r.ok) {
      configCache.delete(key);
      return null;
    }
    return r.body;
  }, (error) => {
    configCache.delete(key);
    throw error;
  });
  configCache.set(key, { promise, until: Date.now() + CONFIG_TTL_MS });
  return promise;
}

/** A path below the REST base from an absolute link DSpace gave (it may use its public URL). */
export function relative(href) {
  const m = /\/api\/.*$/.exec(href ?? '');
  return m ? m[0] : href;
}

/** The submission object (workspace or workflow item) with item, sections, collection and definition. */
export async function loadSubmission(api, kind, id) {
  const r = await api.get(`${KINDS[kind].path}/${encodeURIComponent(id)}?${EMBED}`);
  return r;
}

/** The sections of the submission definition, in order (embedded, or fetched). */
export async function definitionSections(api, submission) {
  const definition = submission._embedded?.submissionDefinition;
  let sections = definition?._embedded?.sections?._embedded?.sections;
  if (!sections && definition?._links?.sections?.href) {
    const body = await config(api, `${relative(definition._links.sections.href)}?size=100`);
    sections = body?._embedded?.sections;
  }
  if (!sections && submission._links?.submissionDefinition?.href) {
    const def = await config(api, `${relative(submission._links.submissionDefinition.href)}?embed=sections`);
    sections = def?._embedded?.sections?._embedded?.sections;
  }
  return sections ?? [];
}

/** The configuration of a section (its "config" link), or null. */
export function sectionConfig(api, section) {
  const href = section?._links?.config?.href ?? (typeof section?.config === 'string' ? section.config : null);
  if (!href) {
    return Promise.resolve(null);
  }
  const path = relative(href);
  // the upload configuration embeds the file metadata form (Angular follows "metadata")
  return config(api, path.includes('/submissionuploads/') ? `${path}?embed=metadata` : path);
}

/** A vocabulary (hierarchical, scrollable, preloadLevel), cached. */
export function vocabulary(api, name) {
  return config(api, `/api/submission/vocabularies/${encodeURIComponent(name)}`);
}

/**
 * Entries of a vocabulary (Angular's VocabularyService.getVocabularyEntries…):
 * GET /api/submission/vocabularies/<name>/entries?filter=…&exact=…&page=…&size=…
 * Lists without a filter are cached (dropdowns, checkbox lists).
 */
export async function vocabularyEntries(api, name, { filter = '', exact = false, page = 0, size = 20 } = {}) {
  const params = new URLSearchParams();
  if (filter) {
    params.set('filter', filter);
    params.set('exact', String(exact));
  }
  params.set('page', String(page));
  params.set('size', String(size));
  const path = `/api/submission/vocabularies/${encodeURIComponent(name)}/entries?${params}`;
  if (!filter) {
    return (await config(api, path)) ?? { _embedded: { entries: [] }, page: { totalElements: 0 } };
  }
  const r = await api.get(path);
  return r.ok ? r.body : { _embedded: { entries: [] }, page: { totalElements: 0 } };
}

/** All entries of a small, flat vocabulary (dropdown, list), up to 1000. */
export async function allEntries(api, name) {
  const body = await vocabularyEntries(api, name, { size: 1000 });
  return body?._embedded?.entries ?? [];
}

/** Sends JSON Patch operations to the submission object; returns the send() result. */
export function patchSubmission(api, kind, id, operations) {
  return api.patch(`${KINDS[kind].path}/${encodeURIComponent(id)}?${EMBED}`, operations);
}

/**
 * Uploads one file to the workspace item, as Angular's uploader (field "file"):
 * part.stream (from ctx.readMultipart, streamed) or part.data (a Buffer).
 */
export function uploadFile(api, kind, id, part) {
  const body = part.data ? { data: part.data } : { stream: part.stream };
  return api.upload(`${KINDS[kind].path}/${encodeURIComponent(id)}`, [
    { name: 'file', filename: part.filename, type: part.type || 'application/octet-stream', ...body },
  ]);
}

/** The workspace item URL DSpace knows (for uri-lists). */
export function selfUri(api, kind, id) {
  return api.objectUri(`${KINDS[kind].path.slice('/api'.length)}/${id}`);
}

/** Deposit: POST the workspace item's URL to workflowitems (Angular's depositSubmission). */
export function deposit(api, id) {
  return api.uriList('POST', `/api/workflow/workflowitems?${EMBED}`, selfUri(api, 'workspaceitems', id));
}

/** Discard: DELETE the workspace item (Angular's discardSubmission). */
export function discard(api, id) {
  return api.del(`/api/submission/workspaceitems/${encodeURIComponent(id)}?${EMBED}`);
}

/** Creates a workspace item (Angular's createSubmission). */
export function createWorkspaceItem(api, { collection, entityType } = {}) {
  const params = new URLSearchParams();
  if (entityType) {
    params.set('entityType', entityType);
  }
  let path = `/api/submission/workspaceitems?${EMBED}`;
  if (collection) {
    path += `&owningCollection=${encodeURIComponent(collection)}`;
  }
  if ([...params].length) {
    path += `&${params}`;
  }
  return api.post(path, {});
}

/** Creates a workspace item from an external source entry (uri-list of the entry). */
export function createFromExternal(api, entryUri, collection) {
  let path = `/api/submission/workspaceitems?${EMBED}`;
  if (collection) {
    path += `&owningCollection=${encodeURIComponent(collection)}`;
  }
  return api.uriList('POST', path, entryUri);
}
