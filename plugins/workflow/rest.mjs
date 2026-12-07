// The REST calls of dspace-angular 10.1's workflow and MyDSpace services, one
// function per Angular method, with the same endpoints and bodies:
//
//   claimTask          ClaimedTaskDataService.claimTask: POST /api/workflow/claimedtasks,
//                      text/uri-list with the pool task's URL
//   submitTask         ClaimedTaskDataService.submitTask: POST /api/workflow/claimedtasks/<id>,
//                      application/x-www-form-urlencoded (RequestService.uriEncodeBody)
//   returnToPool       ClaimedTaskDataService.returnToPoolTask: DELETE /api/workflow/claimedtasks/<id>
//   deleteWorkflowItem WorkflowItemDataService.delete / sendBack: DELETE
//                      /api/workflow/workflowitems/<id>?expunge=true|false
//   deleteWorkspaceItem WorkspaceitemDataService.delete: DELETE /api/submission/workspaceitems/<id>
//   createSupervisionOrder / deleteSupervisionOrder / supervisionOrdersOf:
//                      SupervisionOrderDataService (create, delete, searchByItem)

import { list } from '../../src/core/api.mjs';

/** Angular's RequestService.uriEncodeBody: {a: 'x', b: ['y', 'z']} -> a=x&b=y&b=z. */
export function uriEncodeBody(body) {
  const parts = [];
  for (const [key, value] of Object.entries(body ?? {})) {
    for (const v of Array.isArray(value) ? value : [value]) {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
    }
  }
  return parts.join('&');
}

const FORM = 'application/x-www-form-urlencoded';

/** Claims a pooled task (the body is the pool task's URL, as DSpace knows itself). */
export function claimTask(api, poolTaskId) {
  return api.send('POST', '/api/workflow/claimedtasks', {
    uriList: [api.objectUri(`/workflow/pooltasks/${encodeURIComponent(poolTaskId)}`)],
  });
}

/**
 * Submits an option of a claimed task: { submit_approve: 'true' },
 * { submit_reject: 'true', reason }, { submit_score: true, score, review },
 * { submit_select_reviewer: true, eperson: [ids] }, …
 */
export function submitTask(api, claimedTaskId, body) {
  return api.send('POST', `/api/workflow/claimedtasks/${encodeURIComponent(claimedTaskId)}`, {
    body: uriEncodeBody(body), contentType: FORM,
  });
}

/** Returns a claimed task to the pool (Angular sends the form content type without a body). */
export function returnToPool(api, claimedTaskId) {
  return api.send('DELETE', `/api/workflow/claimedtasks/${encodeURIComponent(claimedTaskId)}`, {
    headers: { 'Content-Type': FORM },
  });
}

/**
 * Deletes a workflow item: expunge = true removes it with its item (delete),
 * false makes it a workspace item of the submitter again (send back).
 */
export function deleteWorkflowItem(api, id, expunge) {
  return api.del(`/api/workflow/workflowitems/${encodeURIComponent(id)}?expunge=${expunge}`);
}

export function deleteWorkspaceItem(api, id) {
  return api.del(`/api/submission/workspaceitems/${encodeURIComponent(id)}`);
}

/** POST /api/core/supervisionorders?uuid=<item>&group=<group>&type=EDITOR|OBSERVER. */
export function createSupervisionOrder(api, itemUuid, groupUuid, type) {
  const params = new URLSearchParams({ uuid: itemUuid, group: groupUuid, type });
  return api.post(`/api/core/supervisionorders?${params}`, { type: 'supervisionorder', ordertype: type });
}

export function deleteSupervisionOrder(api, id) {
  return api.del(`/api/core/supervisionorders/${encodeURIComponent(id)}`);
}

/** Supervision orders of an item, with their groups (Angular: searchByItem + followLink('group')). */
export async function supervisionOrdersOf(api, itemUuid) {
  const r = await api.get(`/api/core/supervisionorders/search/byItem?uuid=${encodeURIComponent(itemUuid)}&embed=group`);
  return r.ok ? list(r.body, 'supervisionorders') : [];
}

/**
 * A workflow item with what its pages show (Angular's workflowItemPageResolver
 * follows item, collection, submitter and submissionDefinition).
 */
export async function findWorkflowItem(ctx, id, embeds = ['item', 'collection', 'submitter']) {
  if (!/^\d+$/.test(String(id))) {
    ctx.fail(404);
  }
  const r = await ctx.api.get(`/api/workflow/workflowitems/${id}?${embeds.map((e) => `embed=${e}`).join('&')}`);
  if (r.status === 401 || r.status === 403) {
    ctx.fail(403);
  }
  if (!r.ok) {
    ctx.fail(404);
  }
  return r.body;
}

export async function findWorkspaceItem(ctx, id, embeds = ['item', 'collection', 'submitter']) {
  if (!/^\d+$/.test(String(id))) {
    ctx.fail(404);
  }
  const r = await ctx.api.get(`/api/submission/workspaceitems/${id}?${embeds.map((e) => `embed=${e}`).join('&')}`);
  if (r.status === 401 || r.status === 403) {
    ctx.fail(403);
  }
  if (!r.ok) {
    ctx.fail(404);
  }
  return r.body;
}

/**
 * Granted features of several objects of one type, in one request
 * (/api/authz/authorizations/search/objects accepts many uuid parameters).
 * @returns {Promise<Map<string, Set<string>>>} uuid -> granted features
 */
export async function featuresOfMany(api, type, uuids, features) {
  const out = new Map(uuids.map((u) => [u, new Set()]));
  if (!uuids.length || !features.length) {
    return out;
  }
  const params = new URLSearchParams({ type });
  uuids.forEach((u) => params.append('uuid', u));
  features.forEach((f) => params.append('feature', f));
  params.set('size', String(uuids.length * features.length));
  params.set('embed', 'feature');
  const r = await api.get(`/api/authz/authorizations/search/objects?${params}`);
  for (const a of list(r.body, 'authorizations')) {
    // id: <eperson>_<feature>_<type>_<uuid>
    const parts = String(a.id).split('_');
    const uuid = parts[parts.length - 1];
    const feature = a._embedded?.feature?.id ?? parts[1];
    out.get(uuid)?.add(feature);
  }
  return out;
}
